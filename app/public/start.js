// La puesta en marcha: pregunta qué hay, dice qué montar con las órdenes ya escritas y marca cada paso cuando funciona.
import { $, el, api, swap, icon, num, plural, toast, toastError } from './common.js';
import { SOFTWARE, kindOf, newId } from './entries.js';
import { logsState, routerState, filterState } from './states.js';
import { copyButton } from './copy.js';

const ROUTERS = [
  ['openwrt', 'router', 'OpenWrt', 'También los GL.iNet. Radar enseña quién llama y el router corta a los bloqueados.'],
  ['other', 'brick-wall-fire', 'Otro que envíe sus registros', 'Radar solo enseña quién llama. Con él no puede cortar a nadie.'],
  ['none', 'x', 'Ninguno que pueda conectar', 'El de tu operador, por ejemplo.'],
];
const EXTRAS = [
  ['proxy', 'waypoints', 'Un proxy inverso', 'Si publicas webs con Nginx Proxy Manager, Traefik, Caddy u otro.'],
  ['honeypot', 'bug', 'Un honeypot', 'Un señuelo para ver qué hacen los atacantes, como Cowrie.'],
];
const NAMES = { openwrt: 'un router OpenWrt', other: 'un router que envía sus registros', none: null, proxy: 'un proxy inverso', honeypot: 'un honeypot' };

let D = null; // lo último que se sabe
const form = $('#have');
const save = async (patch) => Object.assign(D.start, await api('/settings/start', { method: 'PUT', body: { ...D.start, ...patch } }));
async function load() {
  const [start, status, entries, tune, setup, geo] = await Promise.all(['/start', '/status', '/entries?detail=1', '/tune', '/setup', '/geo'].map((p) => api(p)));
  D = { start, status, tune, setup, geo, ...entries };
}

// --- Piezas de cada paso ---
const p = (...kids) => el('p', {}, ...kids);
const link = (href, text) => el('a', { href }, text);
const manual = (href, text) => el('a', { href: `/manual/${href}`, target: '_blank' }, text);
// Una orden que cambia con lo que se escribe encima.
function command(where, text) {
  const pre = el('pre', { class: 'log', tabindex: 0 });
  const paint = () => (pre.textContent = text());
  paint();
  return Object.assign(el('div', { class: 'order' }, el('div', { class: 'order-head' }, where, copyButton(() => pre.textContent)), pre), { paint });
}
const SERVER = 'En tu servidor, en la carpeta de Radar';
// Un dato que hace falta para escribir las órdenes. Se guarda solo.
function field(label, name, value, placeholder, keep, commands) {
  const input = el('input', { name, value, placeholder, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-describedby': `${name}-error` });
  const error = el('p', { id: `${name}-error`, class: 'error', role: 'alert' });
  input.addEventListener('input', () => commands().forEach((c) => c.paint()));
  input.addEventListener('change', async () => {
    error.textContent = '';
    input.removeAttribute('aria-invalid');
    try {
      await keep(input.value.trim());
    } catch (e) {
      error.textContent = e.message;
      input.setAttribute('aria-invalid', 'true');
    }
  });
  return { input, node: el('div', {}, el('label', { class: 'field' }, label, input), error) };
}
// Mientras se hace, el botón no se puede pulsar otra vez.
const button = (text, run, cls = 'primary') => el('button', { type: 'button', class: cls, onclick: async (e) => {
  const b = e.currentTarget;
  b.disabled = true;
  try {
    await run();
    await refresh();
  } catch (err) {
    toastError(err);
  } finally {
    b.disabled = false;
  }
} }, text);

// --- Los pasos. check: [bien | no | null si es opcional y falta, qué pasa]. body: qué hacer. ---
const common = () => [
  { id: 'crowdsec', title: 'CrowdSec, que detecta los ataques', check: (d) => [d.status.crowdsec.ok, d.status.crowdsec.ok ? 'Conectado' : d.status.crowdsec.error],
    body: () => [p('El instalador lo deja conectado. Si no responde, mira qué dice:'), command(SERVER, () => 'docker compose logs --tail 20 crowdsec'), p('Su dirección y su contraseña están en ', link('/settings#crowdsec', 'Ajustes, Sistema, CrowdSec'), '.')] },
  { id: 'geo', title: 'De dónde es cada IP', check: ({ geo: g }) => [!!g.now, g.job ? (g.job.step === 'descargar' && g.job.total ? `Descargando: ${Math.round((g.job.done / g.job.total) * 100)} %` : 'Preparando la descarga') : g.now ? 'La base está puesta' : g.last?.error ?? 'Falta la base de geolocalización'],
    body: () => {
      const auto = el('input', { type: 'checkbox', checked: true });
      return [p('Radar busca el país, la ciudad y el operador en una base que se descarga aquí. Es gratuita, de DB-IP, y ninguna IP sale de tu servidor.'),
        el('label', { class: 'show' }, auto, 'Actualizarla sola cada mes'),
        el('div', { class: 'actions' }, button('Descargarla', async () => {
          await api('/settings/geo', { method: 'PUT', body: { auto: auto.checked } });
          await api('/geo/update', { method: 'POST', body: {} });
        }))];
    } },
];
const logsPage = () => `/settings#entrada=${D.main}/registros`;
const arriving = { id: 'logs', title: 'Llegan sus registros', check: (d) => { const [ok, text, sub] = logsState(d.status); return [ok, ok ? sub : text]; } };
const openwrt = () => {
  const at = field('Dirección de tu router', 'address', D.start.address, '192.168.1.1', (address) => save({ address }), () => orders);
  const to = () => (/^[a-zA-Z0-9]([\w.-]*[a-zA-Z0-9])?$/.test(at.input.value.trim()) ? at.input.value.trim() : 'IP_DEL_ROUTER');
  const orders = [command(SERVER, () => `sh router/enviar.sh root@${to()} --comprobar`), command(SERVER, () => `sh router/enviar.sh root@${to()}`)];
  return [
    { id: 'connect', title: 'Conecta tu router', check: (d) => { const ok = !!d.setup.router.picked || d.status.enforced || logsState(d.status)[0]; return [ok, ok ? 'Conectado' : 'Aún no ha dado señales']; },
      body: () => [p('Sirve OpenWrt con iptables, hasta la versión 21.02, y los GL.iNet basados en ella.'), at.node, p('Esta orden solo mira si tu router sirve. No cambia nada:'), orders[0], p('Si sirve, esta lo conecta. Te cuenta lo que va a poner y pregunta antes de tocar nada:'), orders[1], p(manual('router', 'Qué pone en el router'))] },
    { ...arriving, body: () => [p('Puede tardar cinco minutos: el router da señales aunque nadie llame. Si no llega nada, ', manual('router#3-comprobarlo', 'mira qué comprobar'), ' o ', link(logsPage(), 'quién está enviando'), '.')] },
    { id: 'cut', title: 'El router corta a los bloqueados', check: (d) => { const [ok, text, sub] = routerState(d.status); return [ok && d.status.zones.ok, !ok ? text : d.status.zones.ok ? sub : 'Falta que recoja la lista de países y operadores']; },
      body: () => [p('El router lo confirma cada cinco minutos. Si no lo hace, repite la orden que lo conecta: repone lo que falte. ', manual('problemas#los-bloqueos', 'Más comprobaciones'))] },
  ];
};
const other = () => [
  { ...arriving, title: 'Envía sus registros a Radar', body: () => {
    const s = D.setup.source;
    const row = (k, v) => el('li', {}, el('b', {}, k), el('span', {}, v));
    return [...(s.mode === 'file' ? [p(`Radar está leyendo el fichero ${s.file}, de su carpeta «entrada».`)]
      : [p('En tu router, busca el envío de registros a un servidor remoto (syslog) y pon esto:'),
        el('ul', { class: 'items' }, row('Servidor', /^[\d.]+$/.test(location.hostname) ? location.hostname : 'La IP de este servidor'), row('Puerto', String(s.port)), row('Protocolo', s.proto.toUpperCase()))]),
    p('Se puede cambiar el protocolo, o leer un fichero, en ', link(logsPage(), 'los registros de esta entrada'), '.')];
  } },
  { id: 'hits', title: 'Radar reconoce los intentos', check: ({ setup: { reading: r } }) => [r.hits > 0, r.hits > 0 ? plural(r.hits, 'intento reconocido', 'intentos reconocidos') : r.lines ? 'Llegan líneas, pero ninguna es un intento' : 'Aún no ha llegado nada'],
    body: () => [p('Radar entiende las líneas que escribe iptables, y busca en ellas la marca ', el('code', {}, D.setup.source.prefix), '. Si tu cortafuegos escribe otra, cámbiala en ', link(logsPage(), 'los registros de esta entrada'), '.')] },
];
const KIND = { proxy: { one: 'tu proxy', which: 'Qué proxy tienes' }, honeypot: { one: 'tu honeypot', which: 'Qué honeypot tienes' } };
function extra(kind) {
  const K = KIND[kind];
  const e = D.entries.find((x) => kindOf(x) === kind);
  const select = el('select', { name: `${kind}-software` }, Object.entries(SOFTWARE).filter(([, s]) => s.kind === kind).map(([id, s]) => el('option', { value: id }, s.name)));
  const steps = [{ id: `${kind}-which`, title: K.which, check: () => [!!e, e ? (e.name === SOFTWARE[e.software].name ? e.name : `${e.name}, con ${SOFTWARE[e.software].name}`) : 'Falta elegirlo'],
    body: () => (e ? [p('Su nombre, su color y su icono se cambian en ', link(`/settings#entrada=${e.id}`, 'su entrada'), '.')] : [el('label', { class: 'field' }, 'Programa', select), el('div', { class: 'actions' }, button('Añadirlo', async () => {
      const s = SOFTWARE[select.value];
      const id = newId(select.value, D.entries);
      const color = [1, 2, 3].find((c) => !D.entries.some((x) => x.color === c)) ?? 1;
      await api('/settings/entries', { method: 'PUT', body: { list: [...D.entries, { id, name: s.name, software: select.value, network: '', color, match: [s.file, s.also].filter(Boolean).map((f) => `/entradas/${id}/${f}`), guard: false }] } });
    }))]) }];
  if (!e) return steps;
  const s = SOFTWARE[e.software];
  const seen = (d) => d.tune.folders?.find((f) => f.name === e.id) ?? d.tune.folders?.find((f) => e.match.some((m) => m.startsWith(`/entradas/${f.name}/`)));
  const lines = (d) => (d.logs ?? []).filter((l) => l.entry === e.id).reduce((n, l) => n + l.read, 0);
  const reads = (d) => !!d.tune.logs?.[e.id]?.files.length || lines(d) > 0;
  const at = field('Carpeta de sus registros en tu servidor', kind, D.start.folders[kind], '/ruta/de/sus/registros', (v) => save({ folders: { ...D.start.folders, [kind]: v } }), () => [mount]);
  const mount = command('compose.override.yml, junto a compose.yml', () => `services:\n  crowdsec:\n    volumes:\n      - ${at.input.value.trim() || '/ruta/de/sus/registros'}:/entradas/${e.id}:ro`);
  steps.push(
    { id: `${kind}-folder`, title: `Dale a CrowdSec los registros de ${K.one}`, check: (d) => [reads(d) || !!seen(d), reads(d) || seen(d) ? 'CrowdSec ve la carpeta' : 'CrowdSec aún no ve la carpeta'],
      body: () => [at.node, p('Escribe esto en compose.override.yml. Si ya tienes ese fichero, añade solo la última línea:'), mount, p('Y recrea CrowdSec. Tarda cerca de un minuto en verla:'), command(SERVER, () => 'docker compose up -d --no-deps crowdsec')] },
    { id: `${kind}-read`, title: `CrowdSec lee los registros de ${K.one}`, check: (d) => [reads(d), reads(d) ? (lines(d) ? `${plural(lines(d), 'línea leída', 'líneas leídas')} desde que arrancó` : 'Los lee. Aún no hay líneas nuevas') : 'Todavía no'],
      body: () => (!D.tune.on || !s.collection ? [p('Se hace a mano. ', manual('otras-entradas', 'Cómo'))]
        : [p(`Radar instala en CrowdSec lo que hace falta para entender ${s.name} y le dice qué ficheros leer.`), el('div', { class: 'actions' }, button('Empezar a leer', async () => {
          const f = seen(D);
          if (!f) throw new Error('CrowdSec aún no ve la carpeta. Haz antes el paso anterior.');
          await api(`/tune/logs/${e.id}`, { method: 'PUT', body: { logs: { on: true, folder: f.name, files: [s.file, s.also].filter(Boolean).join('\n') } } });
          toast(`CrowdSec ya lee los registros de ${e.name}.`);
        }))]) });
  if (e.id === D.gate) steps.push({ id: 'gate', optional: true, title: 'El proxy corta a los bloqueados', check: (d) => { const [ok, text] = d.status.door ? filterState(d.status.door) : [null, 'Sin instalar']; return [ok, text]; },
    body: () => [p('Un filtro dentro de Nginx Proxy Manager cierra la puerta a quien esté bloqueado. Radar te escribe las órdenes en ', link(`/settings#entrada=${e.id}/bloqueos`, 'los bloqueos de tu proxy'), '.')] });
  return steps;
}
// Sin router que conectar, su entrada saldría siempre en rojo.
const unused = () => (D.start.router === 'none' && D.main && D.entries.length > 1 ? [{ id: 'unused', title: 'Quita la entrada del router', check: (d) => [!d.main, 'No la vas a usar y saldría siempre como si fallara'],
  body: () => [el('div', { class: 'actions' }, button('Quitarla', () => api('/settings/entries', { method: 'PUT', body: { list: D.entries.filter((e) => e.id !== D.main) } })))] }] : []);
const extras = () => [
  { id: 'place', optional: true, title: 'Dónde estás en el mapa', check: (d) => [d.start.placed || null, d.start.placed ? 'Situado' : 'Sin situar'], body: () => [p('Hacia ahí van los trazos de cada intento. Radar lo calcula por tu IP pública, y puedes afinarlo en ', link('/settings#ubicacion', 'Ajustes, Aspecto, Ubicación'), '.')] },
  { id: 'auto', optional: true, title: 'Bloquear solo a quien ataca', check: (d) => [d.start.auto || null, d.start.auto ? 'Activado' : 'Desactivado: solo se bloquea a mano'], body: () => [p('Radar puede bloquear a quien CrowdSec detecte. Tú eliges desde cuándo y cuánto tiempo, en ', link('/settings#bloqueo', 'Ajustes, Protección, Bloqueo automático'), '.')] },
  { id: 'telegram', optional: true, title: 'Avisos en el móvil', check: ({ setup: { telegram: t } }) => [t.hasToken || null, t.hasToken ? 'Telegram conectado' : 'Sin configurar'], body: () => [p('Por Telegram, si dejan de llegar registros, hay un pico o se abre un puerto. Se conecta en ', link('/settings#avisos', 'Ajustes, Protección, Avisos'), '.')] },
];

// --- La lista ---
let steps = [];
let shape = ''; // qué pasos hay: si no cambian, solo se ponen al día las marcas y lo que se escribe no se pierde
const byHand = new Map(); // los que ha abierto o cerrado quien mira
const shapeOf = () => JSON.stringify([D.start.router, D.start.extra, D.entries.map((e) => [e.id, e.name, e.software]), D.main, D.gate, D.tune.on, D.setup.source]);
function build() {
  shape = shapeOf();
  const { router } = D.start;
  steps = [...common(), ...(router === 'openwrt' ? openwrt() : router === 'other' ? other() : []), ...D.start.extra.flatMap(extra), ...unused(), ...extras()];
  for (const [i, s] of steps.entries()) {
    s.mark = el('span', { class: 'todo-mark', 'aria-hidden': 'true' });
    s.say = el('small', {});
    s.text = el('div', { class: 'todo-body', id: `step-${s.id}` }, ...s.body());
    s.fold = el('button', { type: 'button', class: 'fold-row', 'aria-controls': `step-${s.id}`, onclick: () => { byHand.set(s.id, s.text.hidden); paint(); } },
      el('span', { class: 'fold-name' }, el('b', {}, s.title, icon('chevron-down')), s.say));
    s.n = i + 1;
    s.node = el('li', {}, s.mark, el('div', {}, s.fold, s.text));
  }
  $('#steps').replaceChildren(...steps.map((s) => s.node));
}
function paint() {
  for (const s of steps) {
    const [ok, text] = s.check(D);
    if (s.done !== !!ok) {
      s.done = !!ok;
      swap(s.mark, ok ? icon('check') : String(s.n));
      s.node.classList.toggle('done', s.done);
    }
    s.say.replaceChildren(el('span', { class: 'sr' }, ok ? 'Hecho. ' : 'Pendiente. '), s.optional && !ok ? 'Opcional. ' : '', text ?? '');
  }
  const must = steps.filter((s) => !s.optional);
  const left = must.filter((s) => !s.done);
  for (const s of steps) {
    const open = byHand.get(s.id) ?? s === left[0];
    s.text.hidden = !open;
    s.fold.setAttribute('aria-expanded', open);
  }
  const lead = !left.length ? 'Todo funciona. Lo que queda es opcional.' : `${must.length - left.length} de ${num(must.length)} pasos hechos. Cada uno se marca solo cuando funciona.`;
  if ($('#lead').textContent !== lead) $('#lead').textContent = lead;
  if ($('#end').dataset.ready !== String(!left.length)) {
    $('#end').dataset.ready = String(!left.length);
    swap($('#end'), left.length ? el('a', { class: 'button', href: '/' }, 'Seguir más tarde')
      : button('Ir al mapa', async () => { await save({ open: false }); location.href = '/'; }));
  }
}
const both = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} y ${list.at(-1)}` : list[0]);
function showPlan() {
  form.hidden = true;
  $('#plan').hidden = false;
  swap($('#chosen'), `Tienes ${both([D.start.router, ...D.start.extra].map((x) => NAMES[x]).filter(Boolean))}. `, el('button', { type: 'button', class: 'as-link', onclick: () => ask(true) }, 'Cambiarlo'));
  build();
  paint();
}

// --- Qué hay ---
const card = (type, name, [value, mark, title, text], checked) => el('label', { class: 'pick have' }, el('input', { type, name, value, checked }), icon(mark), el('b', {}, title), el('small', {}, text));
function ask(again) {
  // Sin haberlo dicho, lo que se deduce de sus entradas.
  const { router, extra: had } = D.start.router ? D.start : { router: D.main ? (D.entries.find((e) => e.id === D.main).software === 'iptables' ? 'openwrt' : 'other') : 'none', extra: ['proxy', 'honeypot'].filter((k) => D.entries.some((e) => kindOf(e) === k)) };
  swap($('#routers'), ROUTERS.map((r) => card('radio', 'router', r, r[0] === router)));
  swap($('#extras'), EXTRAS.map((x) => card('checkbox', 'extra', x, had.includes(x[0]))));
  $('#lead').textContent = 'Di qué tienes y Radar te enseña qué montar, con las órdenes ya escritas.';
  $('#have-cancel').hidden = !again;
  $('#have-error').textContent = '';
  $('#plan').hidden = true;
  form.hidden = false;
  if (again) $('input:checked', form).focus();
}
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = new FormData(form);
  const [router, list] = [f.get('router'), f.getAll('extra')];
  $('#have-error').textContent = '';
  if (router === 'none' && !list.length) return void ($('#have-error').textContent = 'Radar necesita al menos una cosa de la que leer registros.');
  try {
    await save({ router, extra: list });
    byHand.clear();
    showPlan();
    $('#main').focus({ preventScroll: true });
    scrollTo(0, 0);
  } catch (err) {
    $('#have-error').textContent = err.message;
  }
});
$('#have-cancel').addEventListener('click', showPlan);
form.addEventListener('change', () => ($('#have-error').textContent = ''));

async function refresh() {
  await load();
  if ($('#plan').hidden) return;
  if (shape !== shapeOf()) build();
  paint();
}
let failed = false;
async function follow() {
  try {
    if (!document.hidden) await refresh();
    failed = false;
  } catch (e) {
    if (!failed) toastError(e);
    failed = true;
  }
  setTimeout(follow, D?.geo.job ? 1000 : 4000);
}
load().then(() => (D.start.router ? showPlan() : ask()), (e) => ($('#lead').textContent = e.message)).then(() => setTimeout(follow, 4000));
