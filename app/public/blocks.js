// Página de bloqueos: crear uno nuevo, los que están activos y el historial.
import {
  $, el, api, num, plural, date, ago, shortDate, country, flag, left, durationName, table, blockForm, confirmSheet, swap, tabs, selectTab, toast, undoing, NOT_ENFORCED, consoleUrl,
} from './common.js';
import { search, confirmed, kindOf } from './blocklist.js';
import { picker } from './picker.js';

// --- Nuevo bloqueo. Los filtros del panel llegan en la dirección: /blocks?port=23#varias, /blocks#pais=RU ---
const query = new URLSearchParams([...new URLSearchParams(location.search)].filter(([k]) => ['cc', 'port', 'asn', 'exposed'].includes(k)));
const NAMES = { cc: country, port: (p) => `puerto ${p}`, asn: (a) => `operador AS${a}`, exposed: () => 'puertos abiertos' };
$('#panel-ip').append(blockForm('', () => load()));
const pickers = { varias: picker('ip', () => load(), query.toString()), pais: picker('cc', () => load()), operador: picker('asn', () => load()) };
for (const [id, p] of Object.entries(pickers)) $(`#panel-${id}`).append(p.form);
if (query.size) {
  $('#panel-varias').prepend(el('p', { class: 'only' }, `Solo las de ${[...query].map(([k, v]) => NAMES[k](v)).join(', ')}. `, el('a', { href: '/blocks#varias' }, 'Ver todas')));
}
const list = [...document.querySelectorAll('#new-tabs [role=tab]')];
let current = null;
function open(hash) {
  if (hash === 'listas') hash = ''; // es de otra parte de la página
  const [id, choose] = hash.split('=');
  const tab = list.find((t) => t.id === `tab-${id}`) ?? list[0];
  selectTab(list, tab);
  current = pickers[tab.id.slice(4)] ?? null;
  current?.load(choose);
  return !!id;
}
tabs(list, (t) => {
  history.replaceState(null, '', `#${t.id.slice(4)}`);
  open(t.id.slice(4));
});
window.addEventListener('hashchange', () => open(location.hash.slice(1)));
// En el móvil el formulario queda debajo de la lista: quien llega a bloquear algo concreto va directo a él.
if (open(location.hash.slice(1)) && window.matchMedia('(max-width: 700px)').matches) $('#new').scrollIntoView();

// --- Bloqueos activos: buscar, elegir varios y pasar páginas ---
const PAGE = 20;
const CHUNK = 200; // lo que admite cada petición
let rows = [];
let applied = { ok: true };
let page = 0;
let kind = '';
let busy = false;
const picked = new Set();
const isRange = (r) => !r.zone && r.value.includes('/');
const listRow = (l) => ({ key: `list:${l.id}`, zone: 'list', value: l.id, name: l.name, b: l, text: `${l.name} lista pública` });
const rowOf = (b) => (b.kind
  ? { key: `${b.kind}:${b.key}`, zone: b.kind, value: b.key, name: b.name, b, text: [b.name, b.kind === 'cc' ? 'país' : `operador AS${b.key}`, b.reason].join(' ') }
  : { key: b.value, value: b.value, name: b.value, b, text: `${b.value} ${b.reason ?? ''}` });
const shown = () => search(rows, $('#find').value, kind);

async function release(list) {
  busy = true;
  paint();
  let done = 0;
  let error = null;
  const back = []; // lo que hay que pedir para dejarlo todo como estaba
  const drop = async (path, body) => {
    const r = await api(path, { method: 'DELETE', body });
    done += r.done.length;
    back.push(['POST', '/blocks/undo', r.undo]);
  };
  try {
    for (const k of ['cc', 'asn']) {
      const keys = list.filter((r) => r.zone === k).map((r) => r.value);
      if (keys.length) await drop('/zones', { kind: k, keys });
    }
    for (const r of list.filter((x) => x.zone === 'list')) {
      await api(`/lists/${r.value}`, { method: 'PUT', body: { cut: [] } });
      back.push(['PUT', `/lists/${r.value}`, { cut: r.b.cut }]);
      done++;
    }
    const values = list.filter((r) => !r.zone).map((r) => r.value);
    for (let i = 0; i < values.length; i += CHUNK) {
      if (values.length > CHUNK) $('#chosen').textContent = `Desbloqueando, ${num(i)} de ${num(values.length)}…`;
      await drop('/blocks/bulk', { values: values.slice(i, i + CHUNK) });
    }
  } catch (e) {
    error = e;
  }
  busy = false;
  picked.clear();
  const again = async () => {
    await load();
    current?.load();
    if (list.some((r) => r.zone === 'list')) window.dispatchEvent(new Event('radar-lists'));
  };
  await again();
  const undo = back.length ? undoing(back, again) : {};
  if (error) return toast(error.message, { error: true, ...undo });
  const wait = list.some((r) => r.zone) ? ' El router lo recogerá en un minuto.' : '';
  toast((list.length === 1 ? (list[0].zone === 'list' ? `${list[0].name} ya no bloquea. Sigue en observación.` : `${list[0].name} ya no tiene bloqueo.`) : `${plural(done, 'bloqueo quitado', 'bloqueos quitados')}.`) + wait, undo);
}
// De una lista no se enseñan sus miles de redes: es un solo bloqueo, que se pone y se quita entero.
const about = (r) => (r.zone === 'list' ? [
  el('span', {}, `Lista pública entera, en ${r.b.entries.join(' y ')}`),
  el('small', {}, `${plural(r.b.nets, 'red', 'redes')}, actualizada ${ago(r.b.at)}${r.b.main && !applied.ok ? ', pendiente de aplicar' : ''}.`),
  r.b.main && applied.left?.includes(r.name) && el('small', { class: 'warn-text' }, 'No cabe en el router junto a los demás bloqueos: ahí no está bloqueando.'),
] : [
  el('span', {}, r.zone ? `${r.zone === 'cc' ? 'País entero' : `Operador entero, AS${r.value}`}${r.b.reason ? `. ${r.b.reason}` : ''}` : r.b.reason),
  el('small', {}, `Desde el ${shortDate(r.b.since ?? r.b.created)}, ${left(r.b)}.${r.zone ? ` ${plural(r.b.nets, 'red', 'redes')}${applied.ok ? '' : ', pendiente de aplicar'}` : ''}`),
]);
const hrefOf = (r) => (r.zone === 'list' ? '#listas' : r.zone ? `/?${r.zone}=${r.value}` : `/ip?ip=${r.value}`);
const line = (r) => el('li', {},
  el('label', { class: 'tick' }, el('input', { type: 'checkbox', checked: picked.has(r.key), disabled: busy, 'data-key': `v${r.key}`, 'aria-label': `Elegir ${r.name}`, onchange: (e) => {
    if (e.target.checked) picked.add(r.key);
    else picked.delete(r.key);
    paintBar();
  } })),
  el('div', {},
    el('b', {}, r.zone === 'cc' && flag(r.value), r.zone === 'cc' && ' ', isRange(r) ? r.name : el('a', { href: hrefOf(r), 'data-key': r.key }, r.name)),
    about(r)),
  el('button', { type: 'button', disabled: busy, 'data-key': `u${r.key}`, 'aria-label': `Desbloquear ${r.name}`, onclick: () => release([r]) }, 'Desbloquear'));

function paintBar() {
  const found = shown();
  const all = found.length > 1 && found.every((r) => picked.has(r.key));
  $('#bar').hidden = !picked.size;
  if (!busy) $('#chosen').textContent = plural(picked.size, 'bloqueo elegido', 'bloqueos elegidos');
  $('#clear').disabled = $('#release').disabled = busy;
  $('#every').hidden = busy || found.length < 2 || all;
  $('#every').textContent = `Elegir ${found.length === rows.length ? 'todos' : 'los'} ${found.length === rows.length ? `(${num(found.length)})` : `${num(found.length)} encontrados`}`;
}
function paint() {
  const kinds = new Set(rows.map(kindOf));
  if (!kinds.has(kind)) kind = ''; // ya no queda ninguno de esos
  const found = shown();
  const pages = Math.max(1, Math.ceil(found.length / PAGE));
  page = Math.min(page, pages - 1);
  const from = page * PAGE;
  $('#tools').hidden = rows.length < 2;
  $('#kinds').hidden = kinds.size < 2;
  for (const b of $('#kinds').children) {
    b.hidden = !!b.dataset.v && !kinds.has(b.dataset.v);
    b.setAttribute('aria-pressed', b.dataset.v === kind);
  }
  swap($('#blocks'), found.length ? found.slice(from, from + PAGE).map(line)
    : el('li', { class: 'empty' }, rows.length ? `Ningún bloqueo coincide con lo que buscas.${kinds.has('list') ? ' Para saber si una IP está en una lista, compruébala más abajo, en «Avanzado: listas públicas».' : ''}` : 'Aquí aparecerán las IP, redes, países, operadores y listas que bloquees.'));
  $('#pager').hidden = pages < 2;
  $('#where').textContent = `${num(from + 1)} a ${num(Math.min(from + PAGE, found.length))} de ${num(found.length)}`;
  $('#prev').disabled = !page;
  $('#next').disabled = page >= pages - 1;
  paintBar();
}
const turn = (step) => {
  page += step;
  paint();
  $('#tools').scrollIntoView({ block: 'nearest' });
};
$('#prev').addEventListener('click', () => turn(-1));
$('#next').addEventListener('click', () => turn(1));
// Lo elegido se vacía al cambiar la búsqueda: nunca se quita algo que ya no se ve en la lista.
const refilter = () => {
  page = 0;
  picked.clear();
  paint();
};
$('#find').addEventListener('input', refilter);
$('#kinds').addEventListener('click', (e) => {
  if (e.target.dataset.v === undefined || e.target.dataset.v === kind) return;
  kind = e.target.dataset.v;
  refilter();
});
$('#every').addEventListener('click', () => {
  for (const r of shown()) picked.add(r.key);
  paint();
});
$('#clear').addEventListener('click', () => {
  picked.clear();
  paint();
});
$('#release').addEventListener('click', async () => {
  const list = rows.filter((r) => picked.has(r.key));
  // Con «Deshacer» a mano, preguntar sobra si son pocos.
  if (list.length <= 10 || (await confirmSheet(`¿Quitar ${num(list.length)} bloqueos?`, 'Todo lo elegido podrá volver a entrar. Durante unos segundos podrás deshacerlo.', `Quitar ${num(list.length)} bloqueos`))) release(list);
});

// El historial guarda «país:RU», «operador:3352» o «varios:210 países».
function target(a) {
  const [kind, key] = a.target.split(':');
  return kind === 'país' ? country(key) : kind === 'operador' ? `Operador AS${key}` : kind === 'lista' ? `Lista ${a.target.slice(6)}` : kind === 'varios' ? key : a.target;
}
// Qué se sabe de verdad de cada sitio que corta: el router dice cuántos bloqueos tiene; el filtro, qué lista.
function routerText(d) {
  if (!d.enforced) return null;
  const at = `Último aviso ${ago(d.router.at)}.`;
  const whole = d.zones.length + d.lists.filter((l) => l.main).length;
  if (!d.applied.ok && (whole || d.applied.at)) return 'El router está recogiendo los últimos cambios.';
  if (!d.blocks.length) return `${whole ? 'El router confirma que los aplica.' : 'El router está listo para aplicarlos.'} ${at}`;
  const { missing, fresh } = confirmed(d.blocks, d.router);
  if (missing) return `Al router le faltan ${num(missing)} de los ${num(d.blocks.length)} bloqueos de IP y redes. ${at}`;
  if (fresh) return `El router está en marcha. ${fresh === d.blocks.length ? 'Confirmará los bloqueos' : `Tiene los anteriores y confirmará los ${num(fresh)} más recientes`} en su próximo aviso, en menos de 5 minutos.`;
  return `El router confirma que los tiene todos. ${at}`;
}
function doorText(door) {
  if (!door) return null;
  const name = `El filtro de ${door.names[0] ?? 'tu proxy'}`;
  if (!door.on) return `${name} está en pausa: deja pasar a todos.`;
  if (door.ok) return `${name} tiene la lista al día.`;
  return door.fresh && !door.error && !door.problem ? `${name} está recogiendo la lista.` : `${name} no confirma que aplique los bloqueos.`;
}
let soon = null;
let seq = 0;
async function load() {
  clearTimeout(soon);
  const mine = ++seq;
  try {
    const d = await api('/blocks');
    if (mine !== seq) return;
    const text = d.error ? `CrowdSec no responde, la lista puede no estar al día. ${d.error}` : d.enforced ? '' : NOT_ENFORCED;
    $('#warning').hidden = !text;
    $('#warning').textContent = text;
    applied = d.applied;
    $('#console-link').hidden = !d.console;
    if (d.console) $('#console').href = consoleUrl(d.console);
    rows = [...d.lists.map(listRow), ...[...d.zones, ...d.blocks].map(rowOf)];
    const alive = new Set(rows.map((r) => r.key));
    for (const k of picked) if (!alive.has(k)) picked.delete(k);
    $('#count').textContent = num(rows.length);
    $('#count-label').textContent = rows.length === 1 ? 'bloqueo activo' : 'bloqueos activos';
    const waiting = !d.applied.ok && (d.zones.length > 0 || d.lists.some((l) => l.main) || !!d.applied.at);
    swap($('#router'), [routerText(d), doorText(d.door)].filter(Boolean).map((t) => el('span', {}, t)));
    if (!busy) paint();
    table($('#audit'), ['Fecha', 'Acción', 'Objetivo', 'Duración', 'Quién', 'Motivo'], d.audit.map((a) => [
      date(a.ts), a.action === 'bloquear' ? 'Bloqueo' : 'Desbloqueo', target(a), a.duration ? durationName(a.duration) : '–', a.actor === 'automático' ? 'Automático' : 'Tú', a.reason ?? '–',
    ]), 'Todavía no has bloqueado ni desbloqueado nada.');
    if (waiting) soon = setTimeout(load, 8000);
  } catch (e) {
    if (mine !== seq) return;
    $('#warning').hidden = false;
    $('#warning').textContent = e.message;
  }
}
load();
window.addEventListener('radar-cut', load); // se ha puesto o quitado una lista abajo
setInterval(() => !document.hidden && !busy && load(), 30e3);
