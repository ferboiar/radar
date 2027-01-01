import { $, el, t, api, num, country, flag, portName, portInfo, rank, swap, table, shortDate } from './common.js';
import { heat, bins } from './heat.js';
import { entrySwitch, wall } from './common.js';
import { changesNodes, versus } from './changes.js';

// Lo elegido va en la dirección, para poder guardarla o compartirla.
const DEFAULTS = { days: '30', measure: 'n', scope: '0', range: '24h' };
function fromUrl() {
  const params = new URLSearchParams(location.search);
  return Object.fromEntries(Object.entries(DEFAULTS).map(([k, v]) => [k, [...$(`#${k}`).children].some((b) => b.dataset.v === params.get(k)) ? params.get(k) : v]));
}
const state = fromUrl();
function mark(step = false) {
  for (const k of Object.keys(DEFAULTS)) for (const b of $(`#${k}`).children) b.setAttribute('aria-pressed', b.dataset.v === state[k]);
  const q = new URLSearchParams(Object.entries(state).filter(([k, v]) => v !== DEFAULTS[k]));
  if (!entry.main) q.set('entry', entry.id);
  const url = `${location.pathname}${q.size ? `?${q}` : ''}`;
  if (url !== location.pathname + location.search) history[step ? 'pushState' : 'replaceState'](null, '', url + location.hash);
}
for (const k of Object.keys(DEFAULTS)) {
  $(`#${k}`).addEventListener('click', (e) => {
    const v = e.target.dataset.v;
    if (!v || v === state[k]) return;
    state[k] = v;
    mark(true);
    if (k === 'range') drawChanges();
    else if (k === 'measure') drawHeat();
    else loadHeat();
  });
}

const entry = await entrySwitch($('#from'), () => {
  mark(true);
  data = null;
  loadHeat();
  if (!entry.other) drawChanges();
});
window.addEventListener('popstate', () => {
  Object.assign(state, fromUrl());
  entry.fromUrl();
  mark();
  loadHeat();
  if (!entry.other) drawChanges();
});

// --- Mapa de calor ---
const DAYS = Array.from({ length: 7 }, (_, d) => t(`day.${d}`));
const rounded = (v) => (v > 0 && v < 10 ? Math.round(v * 10) / 10 : Math.round(v));
const slot = (h) => t('heat.slot', { from: `${h}:00`, to: `${(h + 1) % 24}:00` });
const amount = (v) => t(state.measure !== 'n' ? 'unit.ips' : entry.other ? 'unit.detections' : 'unit.attempts', { n: rounded(v) });

const plot = el('div', { class: 'heat', tabindex: 0, role: 'group', 'aria-label': t('heat.aria.plot') });
const tip = el('div', { class: 'tip', role: 'status', hidden: true });
const legend = el('ul', { class: 'heat-legend', 'aria-label': t('heat.aria.legend') });
const tbl = el('table');
$('#heat').append(el('div', { class: 'heat-box' }, plot, tip), legend, el('details', {}, el('summary', {}, t('list.as_table')), el('div', { class: 'scroll' }, tbl)));
let cells = [];
let at = null;
function show(d, h) {
  plot.querySelector('.on')?.classList.remove('on');
  at = d == null ? null : [d, h];
  const c = at && plot.querySelector(`[data-c="${d}-${h}"]`);
  tip.hidden = !c;
  if (!c) return;
  c.classList.add('on');
  const v = cells[d][h];
  tip.replaceChildren(el('b', {}, v === null ? t('heat.no_data') : amount(v)), el('span', {}, `${DAYS[d]}, ${slot(h)}`));
  const half = tip.offsetWidth / 2;
  tip.style.left = `${Math.min(Math.max(c.offsetLeft + c.offsetWidth / 2, half), plot.offsetWidth - half)}px`;
  tip.style.top = `${c.offsetTop - tip.offsetHeight - 6}px`;
}
const under = (e) => {
  const c = e.target.closest('[data-c]');
  if (c) show(...c.dataset.c.split('-').map(Number));
};
plot.addEventListener('pointermove', under);
plot.addEventListener('pointerdown', under);
plot.addEventListener('pointerleave', () => show(null));
plot.addEventListener('blur', () => show(null));
plot.addEventListener('keydown', (e) => {
  const [d, h] = at ?? [0, 0];
  const to = !at && e.key.startsWith('Arrow') ? [0, 0]
    : { ArrowRight: [d, Math.min(23, h + 1)], ArrowLeft: [d, Math.max(0, h - 1)], ArrowDown: [Math.min(6, d + 1), h], ArrowUp: [Math.max(0, d - 1), h], Home: [d, 0], End: [d, 23], Escape: [null] }[e.key];
  if (!to) return;
  e.preventDefault();
  show(...to);
});

let data = null;
async function loadHeat() {
  const id = entry.id;
  try {
    const d = await api(`/patterns?days=${state.days}${state.scope === '1' ? '&exposed=1' : ''}${entry.other ? `&entry=${id}` : ''}`);
    if (id !== entry.id) return;
    data = d;
    $('#unit').textContent = t(entry.other ? 'analysis.detections' : 'analysis.attempts');
    drawHeat();
  } catch (e) {
    swap($('#heat-text'), el('span', { class: 'error' }, e.message));
  }
}
function drawHeat() {
  if (!data) return;
  const g = heat(data.hours, { since: data.since, measure: state.measure, wall });
  cells = g.cells;
  const steps = bins(g.max);
  // Con pocos tramos se usan los más vivos: el máximo siempre lleva el color pleno.
  const color = (i) => `l${i + 5 - steps.length}`;
  const level = (v) => (v === null ? 'none' : v === 0 ? 'l0' : color(steps.findIndex((s) => v <= s)));
  if (!plot.contains(document.activeElement)) show(null);
  plot.replaceChildren(
    ...DAYS.flatMap((name, d) => [
      el('span', { class: 'day', 'aria-hidden': 'true' }, el('span', { class: 'long' }, name), el('span', { class: 'short' }, t(`day.letter.${d}`))),
      ...cells[d].map((v, h) => el('i', { class: level(v), 'data-c': `${d}-${h}` })),
    ]),
    el('span'), ...Array.from({ length: 24 }, (_, h) => el('span', { class: `hour${h % 3 ? ' rare' : ''}`, 'aria-hidden': 'true' }, String(h))));
  if (at) show(...at);
  const flat = cells.flatMap((r, d) => r.map((v, h) => ({ v, d, h }))).filter((c) => c.v !== null);
  legend.replaceChildren(
    flat.length < 168 ? el('li', {}, el('i', { class: 'none' }), t('heat.no_data')) : '',
    el('li', {}, el('i', { class: 'l0' }), t('heat.none')),
    ...steps.map((s, i) => el('li', {}, el('i', { class: color(i) }), t('heat.up_to', { n: s }))));
  table(tbl, [t('heat.hour'), ...DAYS.map((d) => d[0].toUpperCase() + d.slice(1))], Array.from({ length: 24 }, (_, h) => [slot(h), ...cells.map((r) => (r[h] === null ? '–' : num(rounded(r[h]))))]));

  const top = flat.reduce((a, b) => (b.v > (a?.v ?? 0) ? b : a), null);
  const full = new Date(+new Date(data.since) + 7 * 86400e3 + 3600e3);
  swap($('#heat-text'), entry.other && !data.since ? t('heat.nothing_detected') : !flat.length ? t('heat.too_soon')
    : !top ? t(entry.other ? 'heat.no_detections' : 'heat.no_attempts')
      : t(g.weeks >= 2 ? 'heat.busiest_mean' : 'heat.busiest', { day: DAYS[top.d], slot: slot(top.h), amount: amount(top.v) }));
  $('#heat-note').textContent = flat.length && flat.length < 168 ? t('heat.partial', { n: g.seen, date: shortDate(full) })
    : flat.length && g.weeks < 4 ? t('heat.few_weeks') : '';
}

// --- Cambios ---
let seq = 0;
async function drawChanges() {
  const mine = ++seq;
  try {
    const d = await api(`/changes?range=${state.range}`);
    if (mine !== seq) return;
    const link = (q) => `/?range=${state.range}&${q}`;
    swap($('#findings'), changesNodes(d, link));
    $('#compare').hidden = !d.ready;
    if (!d.ready) return;
    const now = (list) => list.filter((x) => +x.n > 0).sort((a, b) => b.n - a.n).slice(0, 10);
    rank($('#c-ports'), now(d.ports).map((x) => ({ key: `p${x.proto}${x.dport}`, label: portName(x), sub: `${portInfo(x)}, ${versus(x)}`, n: x.n, href: x.dport ? link(`port=${x.dport}`) : null })));
    rank($('#c-countries'), now(d.countries).map((x) => ({ key: `c${x.cc}`, before: flag(x.cc), label: country(x.cc), sub: versus(x), n: x.n, href: x.cc ? link(`cc=${x.cc}`) : null })));
    rank($('#c-orgs'), now(d.orgs).map((x) => ({ key: `o${x.asn}`, label: x.org ?? t('unknown'), sub: versus(x), n: x.n, href: x.asn ? link(`asn=${x.asn}`) : null })));
  } catch (e) {
    if (mine === seq) swap($('#findings'), el('p', { class: 'error' }, e.message));
  }
}

mark();
await Promise.all([loadHeat(), !entry.other && drawChanges()]);
if (location.hash === '#cambios') $('#cambios').scrollIntoView();
setInterval(() => {
  if (document.hidden) return;
  loadHeat();
  if (!entry.other) drawChanges();
}, 300e3);
