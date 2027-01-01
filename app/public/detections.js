// Detecciones de CrowdSec: quién ha hecho qué, agrupado por IP u operador, para bloquear desde aquí.
import { $, el, icon, api, num, plural, ago, date, flag, country, swap, table, bulkDialog, blockButton, releaseButton, blockText, RULES, ruleName, entryTag } from './common.js';

const SEGMENTS = ['range', 'show', 'by', 'sort'];
const DEFAULTS = { range: '24h', show: 'free', by: 'ip', sort: 'last', type: '', entry: '', q: '' };
function fromUrl() {
  const params = new URLSearchParams(location.search);
  const now = { ...DEFAULTS };
  for (const k of SEGMENTS) if ([...$(`#${k}`).children].some((b) => b.dataset.v === params.get(k))) now[k] = params.get(k);
  for (const k of ['type', 'entry', 'q']) now[k] = (params.get(k) ?? '').slice(0, 120);
  $('#q').value = now.q;
  return now;
}
const state = fromUrl();
const PERIOD = { '24h': 'en las últimas 24 horas', '7d': 'en los últimos 7 días', '30d': 'en los últimos 30 días', all: 'desde que hay registros' };
const PAGE = 50;
let limit = PAGE;
let seq = 0;
const picked = new Set();

function mark(step = false) {
  for (const k of SEGMENTS) for (const b of $(`#${k}`).children) b.setAttribute('aria-pressed', b.dataset.v === state[k]);
  const on = ['by', 'sort', 'type', 'entry'].filter((k) => state[k] !== DEFAULTS[k]).length;
  $('#more-filters').textContent = on ? `Más filtros (${on})` : 'Más filtros';
  $('#more-filters').classList.toggle('on', !!on);
  const q = new URLSearchParams(Object.entries(state).filter(([k, v]) => v !== DEFAULTS[k]));
  const url = `${location.pathname}${q.size ? `?${q}` : ''}`;
  // Cada filtro es un paso del historial, como en el mapa: «atrás» lo deshace.
  if (url !== location.pathname + location.search) history[step ? 'pushState' : 'replaceState'](null, '', url);
}
function choose(change, step = true) {
  Object.assign(state, change);
  limit = PAGE;
  picked.clear();
  mark(step);
  load();
}
window.addEventListener('popstate', () => {
  clearTimeout(typing);
  choose(fromUrl(), false);
});
const unfold = (open) => {
  $('#extra').hidden = !open;
  $('#more-filters').setAttribute('aria-expanded', open);
};
$('#more-filters').addEventListener('click', () => unfold($('#extra').hidden));
for (const k of SEGMENTS) {
  $(`#${k}`).addEventListener('click', (e) => {
    const v = e.target.closest('button')?.dataset.v;
    if (v && v !== state[k]) choose({ [k]: v });
  });
}
let typing = 0;
$('#q').addEventListener('input', () => {
  clearTimeout(typing);
  // Lo que se va escribiendo es un solo paso, no uno por letra.
  typing = setTimeout(() => {
    const q = $('#q').value.trim();
    if (q !== state.q) choose({ q }, !state.q || !q);
  }, 300);
});
$('#more').addEventListener('click', () => {
  limit = Math.min(500, limit + PAGE * 2);
  load();
});

function paintBar() {
  $('#bar').hidden = !picked.size;
  $('#chosen').textContent = plural(picked.size, 'IP elegida', 'IP elegidas');
}
$('#clear').addEventListener('click', () => {
  picked.clear();
  for (const b of document.querySelectorAll('#list input')) b.checked = false;
  paintBar();
});
// Se elige pulsando en cualquier parte de la fila que no haga ya otra cosa, y sin estorbar a quien copia un texto.
$('#list').addEventListener('click', (e) => {
  if (e.target.closest('a, button, input') || !getSelection().isCollapsed) return;
  e.target.closest('tr')?.querySelector('.choose')?.click();
});
$('#block').addEventListener('click', () => {
  bulkDialog([...picked], (ok) => {
    if (ok) picked.clear();
    return load();
  });
});

const what = (r) => el('span', { class: 'kinds' }, r.types.map(([s, n]) => el('span', {}, ruleName(s), n > 1 && el('b', {}, ` ×${num(n)}`))));
// Un escáner de puertos deja números; uno web, las direcciones que pedía.
const doors = (r) => (r.targets.length ? el('span', { class: 'path' }, r.targets.join(', '), r.targetCount > r.targets.length && el('span', { class: 'muted' }, ` y ${num(r.targetCount - r.targets.length)} más`)) : ports(r));
const ports = (r) => (r.ports.length ? el('span', {}, r.ports.join(', '), r.portCount > r.ports.length && el('span', { class: 'muted' }, ` y ${num(r.portCount - r.ports.length)} más`)) : '–');
const when = (r) => el('time', { datetime: r.last, title: date(r.last) }, ago(r.last));
let entries = [];
let mixed = false; // con una sola entrada, decirla en cada fila sobra
// La entrada es una franja de su color al principio de la fila, partida si han sido varias. El nombre, al pasar por encima y para quien no la ve.
const from = (r) => {
  const by = entries.filter((e) => r.entries.includes(e.id));
  const names = by.map((e) => e.name).join(', ');
  return el('span', { class: 'stripe', title: names }, by.map((e) => el('i', { class: 'entry', 'data-color': e.color })), el('span', { class: 'sr' }, `Entrada: ${names}`));
};
const ipRow = (r) => [
  el('span', {}, mixed && from(r), !r.block && [el('input', { type: 'checkbox', class: 'choose', checked: picked.has(r.ip), 'data-key': `v${r.ip}`, 'aria-label': `Elegir ${r.ip}`, onchange: (e) => {
    if (e.target.checked) picked.add(r.ip);
    else picked.delete(r.ip);
    paintBar();
  } }), icon('check')]),
  el('span', { class: 'who' }, el('a', { href: `/ip?ip=${r.ip}`, 'data-key': r.ip }, r.ip), el('small', {}, r.cc && flag(r.cc), r.cc && ` ${country(r.cc)}. `, r.org ?? 'Operador desconocido'), r.block && el('small', { class: 'held' }, blockText(r.block, r.ip))),
  what(r), doors(r), when(r),
  r.block ? releaseButton(r.block, load, undefined, 'plain') : blockButton(r, load, { class: 'plain', 'aria-label': `Bloquear ${r.ip}` }),
];
const orgRow = (r) => [
  el('span', { class: 'who' }, mixed && from(r), el('a', { href: `/detections?${new URLSearchParams({ range: state.range, q: `AS${r.asn}`, ...(state.entry && { entry: state.entry }) })}`, 'data-key': r.asn }, r.org ?? `AS${r.asn}`), el('small', {}, `AS${r.asn}, ${plural(r.ips, 'IP', 'IP')}`)),
  what(r), doors(r), when(r),
  r.block ? el('a', { class: 'button plain', href: '/blocks' }, 'Ver el bloqueo') : el('a', { class: 'button plain', href: `/blocks#operador=${r.asn}` }, 'Bloquear'),
];

async function load() {
  const mine = ++seq;
  try {
    const d = await api(`/detections?${new URLSearchParams({ ...state, limit })}`);
    if (mine !== seq) return;
    const text = d.error ? `CrowdSec no responde, puede faltar lo más reciente. ${d.error}` : '';
    $('#warning').hidden = !text;
    $('#warning').textContent = text;
    const { free, held } = d.split;
    const both = { n: free.n + held.n, ips: free.ips + held.ips };
    for (const [k, v] of Object.entries({ free, held, all: both })) $(`#show [data-v=${k}] span`).textContent = num(v.ips);
    const narrowed = state.q || state.type || state.entry;
    $('#count').textContent = !both.n ? (narrowed ? 'Nada coincide con el filtro' : 'CrowdSec no ha detectado nada')
      : state.show === 'held' ? `${plural(held.ips, 'IP detectada ya está bloqueada', 'IP detectadas ya están bloqueadas')}`
        : state.show === 'all' ? plural(both.n, 'detección', 'detecciones')
          : free.ips ? `${plural(free.ips, 'IP detectada sigue sin bloquear', 'IP detectadas siguen sin bloquear')}` : 'Todo lo detectado está bloqueado';
    entries = d.entries;
    mixed = entries.length > 1;
    $('#lead').textContent = both.n ? `${state.show === 'all' ? 'De' : `${plural(both.n, 'detección', 'detecciones')} de`} ${plural(both.ips, 'IP', 'IP')}, ${PERIOD[state.range]}.` : `Nada ${PERIOD[state.range]}.`;
    swap($('#auto'), d.auto ? 'CrowdSec detecta y Radar bloquea a quien insiste. ' : 'CrowdSec solo avisa: nada de esto se bloquea por sí solo. ', el('a', { href: '/settings#bloqueo' }, d.auto ? 'Ajustar el bloqueo automático' : 'Activar el bloqueo automático'));
    const pick = (id, kids, n) => el('button', { type: 'button', 'data-key': `e${id}`, 'aria-pressed': state.entry === id ? 'true' : 'false', onclick: () => choose({ entry: id, type: '' }) }, kids, el('span', {}, num(n)));
    $('#entries-row').hidden = entries.length < 2;
    swap($('#entries'), pick('', 'Todas las entradas', entries.reduce((s, e) => s + e.n, 0)), entries.map((e) => pick(e.id, entryTag(e), e.n)));
    // Un bloqueo solo corta donde Radar puede aplicarlo.
    const open = entries.filter((e) => !e.guard && d.rows.some((r) => r.entries.includes(e.id)));
    $('#unguarded').hidden = !open.length;
    swap($('#unguarded'), 'Bloquear aquí no corta lo que entra por ', open.flatMap((e, i) => [i > 0 && ', ', entryTag(e)]), '. ', el('a', { href: '/settings#entradas' }, 'Ver entradas'));
    const all = d.types.reduce((s, t) => s + t.n, 0);
    const chip = (type, name, n) => el('button', { type: 'button', 'data-key': `t${type}`, 'aria-pressed': state.type === type ? 'true' : 'false', onclick: () => choose({ type }) }, name, el('span', {}, num(n)));
    swap($('#types'), chip('', 'Todas', all), d.types.map((t) => chip(t.scenario, ruleName(t.scenario), t.n)), state.type && !d.types.some((t) => t.scenario === state.type) && chip(state.type, ruleName(state.type), 0));
    $('#about').hidden = !RULES[state.type];
    $('#about').textContent = RULES[state.type]?.[1] ?? '';
    // Lo elegido que ya no se ve, o que ya está bloqueado, no se bloquea a ciegas.
    const loose = new Set(d.rows.filter((r) => !r.block).map((r) => r.ip));
    for (const ip of picked) if (!loose.has(ip)) picked.delete(ip);
    const org = state.by === 'asn';
    const head = [...(org ? ['Operador'] : ['', 'IP']), 'Qué ha hecho', 'Qué buscaba', 'Última', ''];
    table($('#list'), head, d.rows.map((r) => (org ? orgRow : ipRow)(r)),
      both.n && state.show === 'free' ? 'No queda nada por decidir: todas las IP detectadas están bloqueadas.' : both.n && state.show === 'held' ? 'Ninguna de las IP detectadas está bloqueada.' : narrowed ? 'Nada coincide con el filtro.' : 'CrowdSec no ha detectado nada en este periodo.');
    $('#more').hidden = !d.more || limit >= 500;
    paintBar();
  } catch (e) {
    if (mine !== seq) return;
    $('#warning').hidden = false;
    $('#warning').textContent = e.message;
  }
}
mark();
unfold(['by', 'sort', 'type', 'entry'].some((k) => state[k] !== DEFAULTS[k]));
load();
// Mientras se elige o se escribe no se mueve la lista.
setInterval(() => !document.hidden && !picked.size && !document.querySelector('dialog[open]') && load(), 60e3);
