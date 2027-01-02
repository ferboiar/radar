// El historial en la página de Bloqueos: por días, una acción por línea y el detalle al desplegarla.
import { el, plural, time, dayOf, country, flag, durationName, swap } from './common.js';
import { group, rules, again as times, reasonText, titleOf } from './history.js';
import { icon } from './icons.js';

const DAYS = 3;
let shown = DAYS;
const opened = new Set();
const day = (d) => {
  const at = new Date(`${d}T12:00`);
  const name = at.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
  return d === dayOf(new Date()) ? 'Hoy' : d === dayOf(Date.now() - 86400e3) ? 'Ayer' : name[0].toUpperCase() + name.slice(1);
};
const one = { cc: country, asn: (k) => `operador AS${k}`, list: (k) => `la lista ${k}`, ip: (k) => k };
const many = { cc: ['país', 'países'], asn: ['operador', 'operadores'], list: ['lista', 'listas'], ip: ['IP', 'IP'] };
const common = (list) => [...new Set(list)];

function text(e) {
  if (e.action === 'caducar') return ['Ha caducado en «Nunca bloquear»', e.parts[0].reason].filter(Boolean).join(' · ');
  if (e.action === 'proteger') return e.parts[0].reason;
  if (e.auto) {
    const why = common(e.parts.flatMap((p) => rules(p.reason)));
    return [`Automático${e.n === 1 ? times(e.parts[0].reason) : ''}`, e.duration && `durante ${durationName(e.duration).toLowerCase()}`, why.length && why.slice(0, 3).join(', ')].filter(Boolean).join(' · ');
  }
  const why = common(e.parts.map((p) => p.reason).filter((r) => r && !/^Bloqueo manual/.test(r)));
  // De un país suelto el motivo guarda solo su nombre, que ya se ve.
  const said = why.length === 1 && !(e.keys?.length === 1 && ['cc', 'asn'].includes(e.kind) && why[0] === country(e.keys[0])) ? why[0] : null;
  return ['Tú', e.duration && (e.duration === 'siempre' ? 'sin caducidad' : `durante ${durationName(e.duration).toLowerCase()}`), said].filter(Boolean).join(' · ');
}
function inside(e) {
  if (e.auto || e.kind === 'ip') {
    return el('ul', {}, e.parts.flatMap((p) => (p.keys ?? []).map((k) => el('li', {}, k.includes('/') ? k : el('a', { href: `/ip?ip=${k}` }, k), e.auto && el('small', {}, `${time(p.ts)}. ${reasonText(p.reason).replace(/^Automático, /, '')}`)))));
  }
  return el('ul', { class: e.kind === 'cc' && 'flags' }, [...e.keys].map((k) => [k, one[e.kind](k)]).sort((a, b) => a[1].localeCompare(b[1], 'es')).map(([k, name]) => el('li', {}, e.kind === 'cc' && flag(k, 'lazy'), e.kind === 'cc' && ' ', name)));
}
function entry(e, held, again) {
  const id = `${e.parts.at(-1).ts}${e.action}${e.kind}`;
  const what = e.n === 1 && e.keys ? one[e.kind](e.keys[0]) : plural(e.n, ...many[e.kind]);
  const title = titleOf(e.action, what);
  const gone = e.action === 'desbloquear' && e.keys?.filter((k) => !held.has(k));
  const body = e.n > 1 && e.keys && el('div', { class: 'past-in', hidden: !opened.has(id) }, opened.has(id) && inside(e));
  const label = [el('span', { class: 'fold-name' }, el('b', {}, title), el('small', {}, text(e), e.n > 1 && !e.keys && '. Radar aún no apuntaba cuáles eran'))];
  const row = body ? el('button', { type: 'button', class: 'fold-row', 'data-key': `h${id}`, 'aria-expanded': opened.has(id), onclick: () => {
    opened.has(id) ? opened.delete(id) : opened.add(id);
    row.setAttribute('aria-expanded', opened.has(id));
    body.hidden = !opened.has(id);
    if (opened.has(id)) body.replaceChildren(inside(e));
  } }, label, icon('chevron-down')) : el('div', { class: 'fold-row' }, label);
  const range = e.parts.length > 1 && time(e.first) !== time(e.last) ? `${time(e.first)} a ${time(e.last)}` : time(e.last);
  return el('li', {}, el('time', { datetime: e.last }, range), el('div', {}, el('div', { class: 'group' }, row,
    gone?.length > 0 && el('button', { type: 'button', class: 'plain', 'data-key': `a${id}`, 'aria-label': `Volver a bloquear ${what}`, onclick: () => again(e.kind, gone) }, 'Volver a bloquear')), body));
}
// held: lo que sigue bloqueado, para no ofrecer bloquearlo otra vez.
export function drawHistory(box, more, rows, held, again) {
  const days = group(rows, dayOf);
  const paint = () => {
    swap(box, days.length ? days.slice(0, shown).map((d) => el('section', {}, el('h3', {}, day(d.day)), el('ul', {}, d.entries.map((e) => entry(e, held, again)))))
      : el('p', { class: 'empty' }, 'Todavía no has bloqueado ni desbloqueado nada.'));
    more.hidden = days.length <= shown;
    more.onclick = () => { shown += 7; paint(); };
  };
  paint();
}
