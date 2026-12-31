// Sistema, Backup: a dónde van las copias, qué llevan, cuándo se hacen y cómo se vuelve a una de ellas.
import { $, el, api, ago, num, plural, date, shortDate, time, swap, choices, toast, toastError, sheet, confirmSheet, withPassword, icon, iconButton } from './common.js';
import { saved, isDirty, review } from './dirty.js';

const form = $('#backup-form');
const PLACES = {
  local: ['hard-drive', 'Carpeta de Radar', 'En este servidor, sin configurar nada'],
  smb: ['network', 'Carpeta compartida', 'SMB: un NAS, Windows o un Mac'],
  webdav: ['globe', 'WebDAV', 'Nextcloud, ownCloud y otros'],
  onedrive: ['cloud', 'OneDrive', 'Con tu cuenta de Microsoft'],
  drive: ['cloud', 'Google Drive', 'Con tu cuenta de Google'],
  box: ['cloud', 'Box', 'Con tu cuenta de Box'],
};
const PARTS = { config: 'Configuración', blocks: 'Bloqueos', history: 'Historial' };
const DAYS = [['1', 'lunes'], ['2', 'martes'], ['3', 'miércoles'], ['4', 'jueves'], ['5', 'viernes'], ['6', 'sábado'], ['7', 'domingo']];
const STEPS = {
  leer: 'Leyendo los datos', comprobar: 'Comprobando que está bien', ordenar: 'Quitando las antiguas', traer: 'Trayendo la copia',
  historial: 'Recuperando el historial', config: 'Recuperando la configuración', bloqueos: 'Recuperando los bloqueos',
};
export const size = (b) => (b >= 1e9 ? `${num(Math.round(b / 1e8) / 10)} GB` : b >= 1e6 ? `${num(Math.round(b / 1e5) / 10)} MB` : `${num(Math.max(1, Math.round(b / 1e3)))} KB`);
const cap = (t) => t[0].toUpperCase() + t.slice(1);
const list = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} y ${a.at(-1)}` : a[0] ?? '');
let V = null;
let C = null; // las copias que hay
let timer = null;
let waiting = null; // lo que se ha pedido desde esta página: { id, done }
let away = false; // Radar se está reiniciando tras recuperar una copia

// --- Cómo está ---
const whereOf = (p) => (p.kind === 'local' ? V.folder ?? 'La carpeta «backup» de Radar' : p.kind === 'smb' ? `\\\\${[p.host, p.share, ...p.folder.split('/')].filter(Boolean).join('\\')}` : p.kind === 'webdav' ? `${p.url}/${p.folder}` : [p.account, `carpeta ${p.folder}`].filter(Boolean).join(', '));
const dayTime = (d) => { // hoy a las 4:30, mañana a las 4:30, el domingo 3 ene, 4:30
  const [a, b] = [new Date(d), new Date()];
  const days = Math.round((new Date(a.toDateString()) - new Date(b.toDateString())) / 864e5);
  return days === 0 ? `hoy a las ${time(d)}` : days === 1 ? `mañana a las ${time(d)}` : `el ${a.toLocaleDateString('es-ES', { weekday: 'long' })} ${shortDate(d)}`;
};
function status() {
  const { place, last, plan, next, writable } = V;
  if (!writable) return ['bad', 'Radar no puede escribir en su carpeta «backup»', ['La necesita para preparar las copias, vayan donde vayan. ', el('a', { href: '/manual/copias#si-algo-falla' }, 'Cómo arreglarlo')]];
  if (!place) return ['none', 'Sin copias de seguridad', 'Si se pierde este servidor, se pierde todo lo que sabe Radar.'];
  const soon = !plan.on ? 'No hay ninguna programada.' : next ? `La próxima, ${dayTime(next)}.` : '';
  if (!last) return ['none', 'Todavía no hay ninguna copia', soon];
  if (!last.ok) return ['bad', 'La última copia ha fallado', [`${last.error} `, last.good ? `La última buena es de ${ago(last.good)}. ` : '', soon]];
  return [last.warn ? 'bad' : 'ok', last.warn ? 'La última copia tiene un problema' : `Última copia, ${ago(last.at)}`, [last.warn ? `${last.warn} ` : `${size(last.size)}. `, soon]];
}
function paintNow() {
  const { job } = V;
  if (away || job) {
    const text = away ? 'Reiniciando Radar para terminar' : (job.step === 'guardar' ? (job.kind === 'restore' ? 'Guardando antes lo que hay ahora' : 'Llevándola a su sitio') : STEPS[job.step]) ?? 'Empezando';
    const pc = !away && job.total ? Math.min(100, Math.round((job.done / job.total) * 100)) : null;
    const title = away || job.kind === 'restore' ? 'Recuperando la copia' : job.kind === 'open' ? 'Abriendo la copia' : 'Haciendo una copia';
    // Solo se cambia lo que cambia: así no se anuncia otra vez en cada vuelta.
    if (!$('#bk-bar')) swap($('#bk-now'), el('div', { class: 'job' }, el('h2', {}), el('progress', { id: 'bk-bar', max: 100, 'aria-labelledby': 'bk-step' }), el('p', { class: 'muted' }, el('span', { id: 'bk-step', role: 'status' }), ' ', el('span', { id: 'bk-count' }))));
    $('#bk-now h2').textContent = title;
    if ($('#bk-step').textContent !== text) $('#bk-step').textContent = text;
    $('#bk-count').textContent = pc === null ? '' : `${pc} %`;
    if (pc === null) $('#bk-bar').removeAttribute('value');
    else $('#bk-bar').value = pc;
    return;
  }
  const [cls, title, text] = status();
  swap($('#bk-now'), el('div', {}, el('h2', { class: `state${cls === 'ok' ? '' : ` ${cls}`}` }, title), el('p', { class: 'muted' }, text)),
    V.place && V.writable && el('button', { type: 'button', 'data-key': 'run', onclick: run }, 'Hacer copia ahora'));
}

// --- Lo que se elige ---
$('#bk-every').append(choices('every', 'Se repite', [['week', 'Cada semana'], ['month', 'Cada mes']], 'week'));
$('#bk-days').append(el('fieldset', {}, el('legend', {}, 'Días'), el('div', { class: 'choices' }, DAYS.map(([v, t]) => el('label', {}, el('input', { type: 'checkbox', name: 'days', value: v }), el('span', {}, el('span', { class: 'sr' }, t), el('span', { 'aria-hidden': 'true', class: 'bare' }, cap(t.slice(0, 3)))))))));
form.elements.day.append(...Array.from({ length: 28 }, (_, i) => el('option', { value: i + 1 }, i + 1)), el('option', { value: 31 }, 'El último'));
$('#bk-keep').append(choices('keep', 'Cuántas copias se conservan', [1, 2, 3, 4, 5].map((n) => [String(n), String(n)]), '3'));
function fold() {
  const f = form.elements;
  $('#bk-plan').hidden = !f.on.checked;
  $('#bk-days').hidden = f.every.value !== 'week';
  $('#bk-month').hidden = f.every.value !== 'month';
  $('#bk-config-help').textContent = `Lo elegido en Ajustes, con las entradas, las listas y «Nunca bloquear». ${V?.locked ? 'También las claves de Telegram, del router y de reputación.' : 'Sin claves, porque las copias no tienen contraseña.'}`;
}
form.addEventListener('change', fold);
function paintForm() {
  const f = form.elements;
  const p = V.plan;
  for (const x of Object.keys(PARTS)) f[x].checked = p.parts.includes(x);
  f.on.checked = p.on;
  f.every.value = p.every;
  for (const i of form.querySelectorAll('[name=days]')) i.checked = p.days.includes(+i.value);
  f.day.value = p.day > 28 ? 31 : p.day;
  f.time.value = p.time;
  f.gzip.checked = p.gzip;
  f.keep.value = p.keep;
  saved(form);
}
const say = (id, text) => ($(id).textContent = text);
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  for (const x of ['#bk-error', '#bk-parts-error', '#bk-days-error']) say(x, '');
  const f = new FormData(form);
  const b = $('button.primary', form);
  b.disabled = true;
  try {
    V = await api('/backup/plan', { method: 'PUT', body: { on: f.has('on'), every: f.get('every'), days: f.getAll('days').map(Number), day: +f.get('day'), time: f.get('time'), parts: Object.keys(PARTS).filter((x) => f.has(x)), gzip: f.has('gzip'), keep: +f.get('keep') } });
    paintForm();
    paint();
    toast(V.plan.on ? `Guardado. La próxima copia, ${dayTime(V.next)}.` : 'Guardado. Las copias se hacen solo a mano.');
  } catch (err) {
    say({ parts: '#bk-parts-error', days: '#bk-days-error' }[err.field] ?? '#bk-error', err.message);
  }
  b.disabled = false;
});
function paintPlace() {
  const p = V.place;
  $('#bk-first').hidden = !!p;
  form.hidden = !p;
  if (!p) return;
  const [ico, name] = PLACES[p.kind];
  swap($('#bk-place'), el('li', {}, el('div', { class: 'bk-at' }, icon(ico), el('b', {}, name), el('small', { class: 'path' }, whereOf(p)), p.kind === 'local' && el('small', {}, V.free ? `Quedan ${size(V.free)} libres. ` : '', 'Está en el mismo disco que Radar: guarda también una copia fuera.')),
    el('button', { type: 'button', 'data-key': 'place', onclick: change }, 'Cambiar')));
  swap($('#bk-lock'), el('li', {}, el('div', {}, el('b', {}, 'Contraseña de las copias'), el('small', {}, V.locked ? 'Van cifradas y llevan las claves. Sin esta contraseña no se podrán abrir: guárdala fuera de Radar.' : 'Sin ella no van cifradas ni llevan ninguna clave.')),
    el('button', { type: 'button', 'data-key': 'lock', onclick: lock }, V.locked ? 'Cambiar' : 'Poner')));
}

// --- Destino ---
const card = (kind, go) => el('button', { type: 'button', class: 'bk-card', 'data-key': `to-${kind}`, onclick: () => go(kind) }, icon(PLACES[kind][0]), el('b', {}, PLACES[kind][1]), el('small', {}, PLACES[kind][2]));
swap($('#bk-places'), Object.keys(PLACES).map((k) => card(k, configure)));
function change() {
  const d = sheet('modal wide', 'Cambiar el destino', el('h2', {}, 'Cambiar el destino'), el('p', {}, 'Las copias que ya hay se quedan donde están.'),
    el('div', { class: 'bk-places' }, Object.keys(PLACES).map((k) => card(k, (kind) => { d.close(); configure(kind); }))),
    el('div', { class: 'actions' }, el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, 'Cancelar')));
}
const field = (name, label, value, help, more = {}) => el('label', { class: 'field' }, label, el('input', { name, value: value ?? '', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: 300, 'aria-describedby': 'bk-place-error', ...more }), help && el('small', {}, help));
const manual = (part, text) => el('a', { href: `/manual/copias#${part}`, target: '_blank', rel: 'noopener' }, text);
function configure(kind) {
  const now = V.place?.kind === kind ? V.place : {};
  const name = PLACES[kind][1];
  // En una cuenta: pedir el permiso (ask), pegar la dirección de vuelta (paste) o, si ya está conectada, elegir otra carpeta (folder).
  let step = !['onedrive', 'drive', 'box'].includes(kind) ? 'form' : now.kind ? 'folder' : 'ask';
  let link = null;
  const msg = el('p', { class: 'error', id: 'bk-place-error', role: 'alert' });
  const body = el('div', { class: 'block' });
  const accept = el('button', { class: 'primary' });
  const folder = () => field('folder', 'Carpeta', now.folder ?? 'Radar', 'Si no existe, se crea.');
  const forms = {
    local: () => [el('p', {}, 'Las copias se guardarán en esta carpeta del servidor:'), el('p', { class: 'log' }, V.folder ?? 'La carpeta «backup», dentro de la de Radar'),
      el('p', { class: 'muted' }, 'Está en el mismo disco que Radar. Inclúyela en la copia de tu NAS, o lleva de vez en cuando su contenido a otro sitio. ', manual('otra-carpeta-del-servidor', 'Usar otra carpeta'))],
    smb: () => [field('host', 'Equipo', now.host, 'Su IP o su nombre. También puedes pegar la dirección entera, como \\\\nas\\copias\\radar.', { placeholder: '192.168.1.10' }),
      field('share', 'Carpeta compartida', now.share, null, { placeholder: 'copias' }), field('folder', 'Subcarpeta (opcional)', now.folder, 'Si no existe, se crea.', { placeholder: 'radar' }),
      field('user', 'Usuario', now.domain ? `${now.domain}\\${now.user}` : now.user, 'Mejor uno que solo pueda escribir en esa carpeta.'), field('password', 'Contraseña', '', now.kind && 'Si la dejas vacía, sigue valiendo la de ahora.', { type: 'password' })],
    webdav: () => [field('url', 'Dirección', now.url, 'En Nextcloud está en Archivos, Configuración de archivos.', { type: 'url', placeholder: 'https://nube.ejemplo.net/remote.php/dav/files/ana' }), folder(), field('user', 'Usuario', now.user),
      field('password', 'Contraseña', '', now.kind ? 'Si la dejas vacía, sigue valiendo la de ahora.' : 'Mejor una contraseña de aplicación que la de tu cuenta.', { type: 'password' })],
  };
  const steps = {
    form: () => forms[kind](),
    folder: () => [el('p', {}, now.account ? `Conectado con ${now.account}. ` : 'La cuenta está conectada. ', el('button', { type: 'button', class: 'as-link', onclick: () => draw('ask') }, 'Conectar otra')), folder()],
    ask: () => (kind === 'drive'
      ? [el('p', {}, 'Google pide que cada instalación use su propio acceso. Se crea una vez y es gratis. ', manual('google-drive', 'Cómo crearlo, paso a paso')), field('id', 'ID de cliente', '', null, { placeholder: '….apps.googleusercontent.com' }), field('secret', 'Secreto de cliente', '', null, { type: 'password' })]
      : [el('p', {}, `Vas a entrar en ${name} y dar permiso a rclone, el programa libre con el que Radar lleva las copias. Tu contraseña no pasa por Radar.`)]),
    paste: () => [el('ol', { class: 'steps' }, el('li', {}, el('a', { href: link, target: '_blank', rel: 'noopener noreferrer' }, `Abre ${name}`), ' y acepta el permiso.'), el('li', {}, 'Al acabar sale una página que no se puede abrir. Es lo normal.'), el('li', {}, 'Copia la dirección de esa página, entera, y pégala aquí.')),
      field('address', 'Dirección de la página', '', null, { maxlength: 6000, placeholder: 'http://localhost:53682/?code=…' }), folder()],
  };
  function draw(next) {
    step = next;
    swap(body, steps[step]());
    msg.textContent = '';
    accept.textContent = kind === 'local' ? 'Usar esta carpeta' : step === 'ask' ? 'Continuar' : 'Comprobar y guardar';
    $('a[target], input', body)?.focus();
  }
  const f = el('form', { novalidate: true, class: 'block', onsubmit: async (e) => {
    e.preventDefault();
    const v = { kind, ...Object.fromEntries(new FormData(f)) };
    const was = accept.textContent;
    msg.textContent = '';
    for (const i of f.querySelectorAll('[aria-invalid]')) i.removeAttribute('aria-invalid');
    accept.disabled = true;
    accept.textContent = 'Un momento…';
    try {
      if (step === 'ask') {
        link = (await api('/backup/account', { method: 'POST', body: v })).url;
        return draw('paste');
      }
      const r = await withPassword(`Guardar las copias en ${name}`, 'En ellas va lo que Radar sabe de tu red.', (current) => api(step === 'paste' ? '/backup/account/finish' : '/backup/place', { method: 'POST', body: { ...v, current } }), 'Guardar');
      if (!r) return void (accept.textContent = was);
      const first = !V.place;
      V = r;
      d.close();
      if (first) paintForm();
      paint();
      look();
      toast(first ? 'Funciona. Ahora elige qué guardar y cuándo.' : 'Funciona. Las próximas copias irán ahí.');
    } catch (err) {
      msg.textContent = err.message;
      accept.textContent = was;
      const input = f.elements.namedItem(err.field ?? '');
      input?.setAttribute('aria-invalid', 'true');
      input?.focus();
    } finally {
      accept.disabled = false;
    }
  } }, body, msg, el('div', { class: 'actions' }, accept, el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, 'Cancelar')));
  const d = sheet('modal', name, el('h2', {}, name), f);
  draw(step);
}

// --- Contraseña de las copias ---
function lock() {
  const msg = el('p', { class: 'error', id: 'bk-lock-error', role: 'alert' });
  const input = (name, more) => el('input', { type: 'password', name, autocomplete: 'new-password', maxlength: 200, 'aria-describedby': 'bk-lock-error', ...more });
  const send = async (next) => {
    msg.textContent = '';
    try {
      const r = await withPassword(next ? 'Contraseña de las copias' : '¿Quitar la contraseña?', next ? 'Vale para las copias que se hagan desde ahora.' : 'Las próximas copias no irán cifradas ni llevarán claves. Las que ya hay siguen con la suya.', (current) => api('/backup/password', { method: 'PUT', body: { next, current } }), next ? 'Guardar' : 'Quitar');
      if (!r) return;
      V = r;
      d.close();
      paint();
      toast(next ? 'Guardada. Las próximas copias irán cifradas.' : 'Las próximas copias irán sin contraseña.');
    } catch (e) {
      msg.textContent = e.message;
    }
  };
  const f = el('form', { class: 'block', novalidate: true, onsubmit: (e) => {
    e.preventDefault();
    if (f.elements.next.value !== f.elements.again.value) return void (msg.textContent = 'Las dos no coinciden.');
    if (!f.elements.next.value) return void (msg.textContent = 'Escribe una contraseña.');
    send(f.elements.next.value);
  } }, el('label', { class: 'field' }, 'Contraseña nueva', input('next')), el('label', { class: 'field' }, 'Repítela', input('again')), msg,
  el('div', { class: 'actions' }, el('button', { class: 'primary' }, 'Guardar'), V.locked && el('button', { type: 'button', onclick: () => send('') }, 'Quitarla'), el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, 'Cancelar')));
  const d = sheet('modal', 'Contraseña de las copias', el('h2', {}, 'Contraseña de las copias'),
    el('p', {}, 'Con ella las copias van cifradas y pueden llevar tus claves. Apúntala fuera de Radar: si se pierde, esas copias no se pueden abrir.'), f);
}

// --- Las copias que hay ---
function row(c) {
  const what = c.parts ? cap(list(c.parts.map((x) => PARTS[x].toLowerCase()))) : 'No se puede leer qué lleva';
  const when = date(c.at).replace(/:\d\d$/, '');
  return el('li', {}, el('div', {}, el('b', {}, c.before ? 'Antes de la última recuperación' : when), el('small', {}, c.before ? `${when}. ${what}` : what),
    el('small', {}, [size(c.size), c.locked && 'con contraseña', c.version && `Radar ${c.version}`, c.own === false && 'de otra instalación'].filter(Boolean).join(', '))),
  el('div', { class: 'actions' },
    iconButton('history', `Recuperar la copia del ${when}`, () => open(c), { 'data-key': `open-${c.name}` }),
    !c.before && el('a', { class: 'icon-button', href: `/api/backup/copies/${encodeURIComponent(c.name)}`, download: c.name, title: `Descargar la copia del ${when}`, 'aria-label': `Descargar la copia del ${when}` }, icon('download')),
    iconButton('trash-2', `Borrar la copia del ${when}`, () => drop(c, when), { class: 'icon-button danger', 'data-key': `drop-${c.name}` })));
}
async function look() {
  try {
    C = await api('/backup/copies');
    say('#bk-copies-error', '');
  } catch (e) {
    say('#bk-copies-error', `No se pueden ver las copias: ${e.message}`);
  }
  $('#bk-saved').hidden = !V.place && !C?.before;
  if (!C) return;
  const all = [...C.list, C.before].filter(Boolean);
  swap($('#bk-copies'), all.length ? all.map(row) : el('li', {}, el('span', { class: 'muted' }, 'Aún no hay ninguna.')));
}
async function drop(c, when) {
  if (!(await confirmSheet('¿Borrar esta copia?', `Es la del ${when}. No se puede recuperar.`, 'Borrar'))) return;
  try {
    V = await api('/backup/copies', { method: 'DELETE', body: { name: c.name } });
    toast('Copia borrada.');
  } catch (e) {
    toastError(e);
  }
  look();
}

// --- Hacer y recuperar ---
// Espera a que acabe lo que se ha pedido y devuelve cómo ha ido.
const after = (id) => new Promise((done) => { waiting = { id, done }; follow(); });
async function run() {
  if (isDirty(form)) return void ($('button.primary', form).focus(), toast('Guarda antes los cambios: la copia se hace con lo guardado.'));
  try {
    const { id } = await api('/backup/run', { method: 'POST', body: {} });
    const r = await after(id);
    if (!r.ok) return toast(r.error, { error: true });
    toast(r.warn ?? 'Copia hecha y comprobada.', { error: !!r.warn });
    look();
  } catch (e) {
    toastError(e);
  }
}
async function open(c, password) {
  try {
    const { id } = await api('/backup/open', { method: 'POST', body: { name: c.name, password } });
    const r = await after(id);
    if (r.ok) return choose(c, r.open);
    if (r.field === 'password') return ask(c, r.error, password !== undefined);
    toast(r.error, { error: true });
  } catch (e) {
    toastError(e);
  }
}
function ask(c, text, again) {
  const input = el('input', { type: 'password', name: 'key', autocomplete: 'off', maxlength: 200, 'aria-describedby': 'bk-key-error', 'aria-invalid': again && 'true' });
  const d = sheet('modal', 'Contraseña de la copia', el('h2', {}, 'Contraseña de la copia'), el('form', { class: 'block', novalidate: true, onsubmit: (e) => { e.preventDefault(); d.close(); open(c, input.value); } },
    el('p', {}, 'Es la que tenían las copias cuando se hizo esta, no la de entrar en Radar.'), el('label', { class: 'field' }, 'Contraseña', input), el('p', { class: 'error', id: 'bk-key-error', role: 'alert' }, again && text),
    el('div', { class: 'actions' }, el('button', { class: 'primary' }, 'Abrir'), el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, 'Cancelar'))));
  input.focus();
}
const KEYS = { telegram: 'Telegram', router: 'router', reputation: 'reputación' };
function choose(c, o) {
  const { config, blocks, history } = o.has;
  const when = date(o.at).replace(/:\d\d$/, '');
  const text = {
    config: config && [`Sustituye a la de ahora. ${config.secrets.length ? `También ${config.secrets.length > 1 ? 'las claves' : 'la clave'} de ${list(config.secrets.map((k) => KEYS[k]))}.` : 'No lleva claves: siguen las de ahora.'}`],
    blocks: blocks && [!(blocks.ips + blocks.zones) ? 'No había ninguno.' : `${plural(blocks.ips, 'IP o red', 'IP y redes')} y ${plural(blocks.zones, 'país u operador', 'países y operadores')}. Se añaden los que falten y sigan vigentes. No se quita ninguno.`],
    history: history && [`${plural(history.events ?? 0, 'intento', 'intentos')} de ${plural(history.ips ?? 0, 'IP', 'IP')}. Sustituye al de ahora: lo que ha llegado después de esa fecha se pierde.`],
  };
  const parts = Object.keys(PARTS).filter((x) => text[x]);
  const msg = el('p', { class: 'error', role: 'alert' });
  const accept = el('button', { class: 'primary' }, 'Recuperar');
  const f = el('form', { class: 'block', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const chosen = new FormData(f).getAll('part');
    msg.textContent = '';
    if (!chosen.length) return void (msg.textContent = 'Elige qué recuperar.');
    accept.disabled = true;
    try {
      const was = V.restored?.at;
      const r = await withPassword('¿Recuperar esta copia?', `${cap(list(chosen.map((x) => PARTS[x].toLowerCase())))}, como el ${when}.${chosen.some((x) => x !== 'blocks') ? ' Al terminar, Radar se reinicia.' : ''}`, (current) => api('/backup/restore', { method: 'POST', body: { id: o.id, parts: chosen, current } }), 'Recuperar');
      if (!r) return;
      d.close();
      done(await after(r.id), was);
    } catch (err) {
      msg.textContent = err.message;
    } finally {
      accept.disabled = false;
    }
  } }, el('fieldset', { class: 'bk-pick' }, el('legend', { class: 'sr' }, 'Qué recuperar'), parts.map((x) => el('label', { class: 'pick-entry' }, el('input', { type: 'checkbox', name: 'part', value: x, checked: true }), el('b', {}, PARTS[x]), el('small', {}, text[x])))),
  el('p', { class: 'muted' }, 'Antes se guarda aparte lo que hay ahora en esas partes, por si quieres volver. Tu contraseña de Radar y las conexiones con CrowdSec y la base de datos no cambian.'), msg,
  el('div', { class: 'actions' }, accept, el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, 'Cancelar')));
  const d = sheet('modal wide', 'Recuperar una copia', el('h2', {}, `Copia del ${when}`), el('p', { class: 'muted' }, `Hecha con Radar ${o.version}. Está entera y se puede recuperar.`), f);
}
async function done(r, was) {
  if (!r.ok) return toast(r.error, { error: true });
  if (r.restart) {
    away = true;
    paintNow();
    // El proceso nuevo contesta sin el resultado del anterior: así se sabe que ya es otro.
    for (let i = 0; i < 60; i++) {
      await new Promise((ok) => setTimeout(ok, 1500));
      const v = await fetch('/api/backup').then((x) => (x.ok ? x.json() : null), () => null);
      if (v && !v.result && v.restored?.at !== was) break;
    }
    // Pueden haber cambiado el tema, la zona horaria o las entradas: la página se carga otra vez.
    sessionStorage.setItem('recuperada', '1');
    return location.reload();
  }
  const { blocks } = r.restored;
  toast(blocks.ips + blocks.zones ? `Recuperado: ${plural(blocks.ips, 'IP o red bloqueada', 'IP y redes bloqueadas')} y ${plural(blocks.zones, 'país u operador', 'países y operadores')}.` : 'No faltaba ninguno: ya estaban todos bloqueados o han caducado.');
  look();
}

function paint() {
  paintNow();
  paintPlace();
  fold();
}
async function follow() {
  clearTimeout(timer);
  if (away) return;
  try {
    const was = V?.job;
    const r = await fetch('/api/backup');
    if (r.status === 401) return void (location.href = '/login');
    V = await r.json();
    if (V.error) throw new Error(V.error);
    paintNow();
    if (waiting && V.result?.id === waiting.id) {
      const { done: tell } = waiting;
      waiting = null;
      tell(V.result);
    } else if (was && !V.job && !waiting) look(); // una programada que acaba de terminar
  } catch { /* se vuelve a preguntar */ }
  if (form.closest('[role=tabpanel]').offsetParent || waiting) timer = setTimeout(follow, V?.job || waiting ? 1000 : 30e3);
}
export async function backupPanel() {
  if (away) return;
  try {
    V = await api('/backup');
    if (!isDirty(form)) paintForm();
    paint();
    review(form);
    if (sessionStorage.getItem('recuperada')) {
      sessionStorage.removeItem('recuperada');
      const wrong = V.restored?.wrong?.length;
      toast(wrong ? 'Copia recuperada, salvo alguna conexión que ya no valía y se queda como estaba.' : 'Copia recuperada.');
    }
    clearTimeout(timer);
    timer = setTimeout(follow, V.job ? 1000 : 30e3);
    await look();
  } catch (e) {
    toastError(e);
  }
}
