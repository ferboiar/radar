// «Avanzado: listas» de Bloqueos: qué listas públicas se observan, cuánto habría bloqueado cada una y dónde bloquean de verdad.
import { $, el, api, num, plural, ago, swap, icon, flag, country, toast, toastError, confirmSheet } from './common.js';

const box = $('#lists');
const button = $('#lists-open');
$('b', button).append(icon('chevron-down'));
let V = null;
let timer = null;
let asking = false;
const unfolded = new Map(); // lista desplegada → a quién habría cortado

const pct = (n, total) => (!total || !n ? '0 %' : n / total < 0.001 ? 'menos del 0,1 %' : `${(100 * n / total).toLocaleString('es-ES', { maximumFractionDigits: n / total < 0.1 ? 1 : 0 })} %`);
const what = (s, n) => (s.main ? plural(n, 'intento', 'intentos') : plural(n, 'detección', 'detecciones'));
const bar = (n, total) => {
  const i = el('i', {});
  i.style.width = `${total ? Math.max(n ? 1 : 0, 100 * n / total) : 0}%`;
  return el('div', { class: 'share', 'aria-hidden': 'true' }, i);
};
const measure = (s, more) => el('div', { class: 'measure' },
  el('p', {}, el('strong', {}, pct(s.hits, s.total)), ` de ${s.main ? 'los intentos' : 'las detecciones'} de ${s.name}`), bar(s.hits, s.total),
  el('small', {}, `${num(s.hits)} de ${what(s, s.total)}, de ${num(s.ips)} IP.`, s.open > 0 && ` ${num(s.open)} iban a tus puertos abiertos.`, more));

function people(rows) {
  if (!rows) return el('p', { class: 'muted' }, 'Buscando…');
  if (!rows.length) return el('p', { class: 'muted' }, 'De momento, a nadie.');
  return el('ul', { class: 'who-list' }, rows.map((r) => el('li', {}, el('a', { href: `/ip?ip=${r.ip}`, 'data-key': `ip-${r.ip}` }, r.ip), el('span', { class: 'muted' }, r.cc && [flag(r.cc), ' '], r.org ?? country(r.cc)), el('span', {}, num(r.hits)))));
}
async function unfold(id) {
  if (unfolded.has(id)) unfolded.delete(id);
  else {
    unfolded.set(id, null);
    paint();
    unfolded.set(id, await api(`/lists/${id}`).catch((e) => (toastError(e), [])));
  }
  paint();
}
function data(l) {
  if (l.busy && !l.at) return el('div', { class: 'feed-data' }, el('p', { class: 'muted' }, 'Descargando…'));
  if (!l.at) return el('div', { class: 'feed-data' }, el('p', { class: l.error ? 'warn-text' : 'muted' }, l.error ? [`${l.error} Se vuelve a probar cada hora. `, el('a', { href: '/settings#listas', 'data-key': `fix-${l.id}` }, 'Cambiar su dirección')] : 'Se descargará en unos segundos.'));
  const several = V.lists.filter((x) => x.on && x.at).length > 1;
  const seen = l.seen.filter((s) => s.total);
  return el('div', { class: 'feed-data' },
    seen.length ? seen.map((s) => measure(s, several && s.hits > 0 && (s.only ? ` ${num(s.only)} solo están en esta lista.` : ' Todos están también en otra.'))) : el('p', { class: 'muted' }, 'Acaba de empezar a contar.'),
    // Mientras no haya un día entero de medida propia, una idea de lo que cabe esperar.
    V.fresh && l.guess?.total > 0 && el('small', {}, `Aún es pronto para fiarse. En los 7 días de antes habría sido un ${pct(l.guess.hits, l.guess.total)}.`),
    (l.error || l.stale) && el('p', { class: 'warn-text' }, l.error, l.stale && ` Lleva sin actualizarse desde ${ago(l.at)}${l.cut.length ? ', y sigue bloqueando con lo que había' : ''}.`, ' ', el('a', { href: '/settings#listas', 'data-key': `fix-${l.id}` }, 'Cambiar su dirección')),
    el('small', {}, `${plural(l.nets, 'red', 'redes')}. ${l.busy ? 'Actualizándose…' : `Actualizada ${ago(l.at)}.`}`),
    seen.some((s) => s.hits) && el('button', { type: 'button', class: 'plain fold', 'data-key': `who-${l.id}`, 'aria-expanded': String(unfolded.has(l.id)), onclick: () => unfold(l.id) }, 'A quién', icon('chevron-down')),
    unfolded.has(l.id) && people(unfolded.get(l.id)),
    cutter(l));
}
const names = (ids) => V.places.filter((p) => ids.includes(p.id)).map((p) => p.name).join(' y ');
// Dónde bloquea. Encender pide confirmarlo; apagar, no.
function cutter(l) {
  const places = V.places.filter((p) => p.able || l.cut.includes(p.id));
  if (!l.at || !places.length) return null;
  const waiting = V.places.filter((p) => l.cut.includes(p.id) && !p.ok);
  const door = V.places.find((p) => !p.main && l.cut.includes(p.id));
  return [el('fieldset', { class: 'cut-at' }, el('legend', {}, 'Bloquear en'),
    el('div', { class: 'choices' }, places.map((p) => el('label', {}, el('input', { type: 'checkbox', checked: l.cut.includes(p.id), 'data-key': `cut-${l.id}-${p.id}`, onchange: (e) => cut(l, p, e.target) }), el('span', {}, p.name))))),
  waiting.length > 0 && el('small', { role: 'status' }, `Esperando a que ${waiting.map((p) => p.name).join(' y ')} lo confirme. Suele tardar un minuto.`),
  V.left?.includes(l.name) && l.cut.includes(V.places.find((p) => p.main)?.id) && el('p', { class: 'warn-text' }, 'No cabe en el router junto a los demás bloqueos: ahí no está bloqueando.'),
  door && el('small', {}, `Lo que bloquea en ${door.name} ya no llega a CrowdSec, así que ahí su porcentaje irá bajando.`)];
}
async function cut(l, p, input) {
  const want = input.checked;
  const s = l.seen.find((x) => x.entry === p.id);
  if (want && !(await confirmSheet(`¿Bloquear con ${l.name} en ${p.name}?`, [
    `Ninguna de sus ${plural(l.nets, 'red', 'redes')} podrá empezar una conexión. Lo que abras tú desde dentro sigue funcionando.`,
    s?.total > 0 && `En los últimos 7 días habría bloqueado ${what(s, s.hits)}, de ${num(s.ips)} IP.`,
    'Lo que esté en «Nunca bloquear» no se bloquea. Comprueba antes la IP de tu móvil y la de tu trabajo.',
  ].filter(Boolean), 'Bloquear'))) {
    input.checked = false;
    return input.focus();
  }
  input.disabled = true;
  try {
    V = await api(`/lists/${l.id}`, { method: 'PUT', body: { cut: want ? [...l.cut, p.id] : l.cut.filter((x) => x !== p.id) } });
    toast(want ? `${l.name} bloquea en ${p.name}.` : `${l.name} ya no bloquea en ${p.name}.`);
  } catch (e) {
    toastError(e);
  }
  paint();
  again();
  window.dispatchEvent(new Event('radar-cut'));
}
const row = (l) => el('li', { class: 'feed' },
  el('label', { class: 'switch' },
    el('input', { type: 'checkbox', role: 'switch', checked: l.on, 'data-key': `list-${l.id}`, onchange: (e) => choose(l, e.target) }),
    el('span', {}, l.name), el('small', {}, l.what)),
  el('div', { class: 'feed-info' }, l.on && data(l),
    el('small', {}, !l.site ? `${l.own ? 'Añadida por ti' : 'Cambiada por ti'}. Se descarga de ${l.host}.` : [l.terms, ' '], l.site && el('a', { href: l.site, target: '_blank', rel: 'noreferrer', 'data-key': `site-${l.id}`, 'aria-label': `Quién hace ${l.name}` }, 'Quién la hace'))));

function paint() {
  const on = V.lists.filter((l) => l.on);
  const sums = V.together.filter((s) => s.total);
  V.fresh = !sums.length || Date.now() - new Date(`${sums.map((s) => s.since).sort()[0]}T00:00`) < 48 * 3600e3;
  swap($('#lists-sum'), on.length > 1 && sums.length > 0 && [el('h3', {}, `Las ${on.length} juntas, en los últimos 7 días`), ...sums.map((s) => measure(s))]);
  swap($('#lists-all'), V.lists.length ? V.lists.map(row) : el('li', { class: 'muted' }, 'Has quitado todas las listas. Puedes recuperarlas o añadir otras en ', el('a', { href: '/settings#listas' }, 'Ajustes'), '.'));
  $('#lists-check').hidden = !on.some((l) => l.at);
  const cutting = on.filter((l) => l.cut.length);
  const watching = on.length - cutting.length;
  $('#lists-state').textContent = [cutting.length && `${plural(cutting.length, 'lista bloquea', 'listas bloquean')} en ${names(cutting.flatMap((l) => l.cut))}`, watching && `${plural(watching, 'lista', 'listas')} en observación`].filter(Boolean).join(', ') || 'Ninguna en observación';
  $('#lists-mode').hidden = false;
  $('#lists-mode').textContent = cutting.length ? 'Bloqueando' : 'Solo observa';
  $('#lists-mode').classList.toggle('none', !cutting.length);
}
async function choose(l, input) {
  input.disabled = true;
  try {
    if (!input.checked && l.cut.length) toast(`${l.name} ya no bloquea en ${names(l.cut)}.`);
    V = await api(`/lists/${l.id}`, { method: 'PUT', body: { on: input.checked } });
    unfolded.delete(l.id);
  } catch (e) {
    toastError(e);
  }
  paint();
  again();
  window.dispatchEvent(new Event('radar-cut'));
}
function again() {
  clearTimeout(timer);
  const waiting = V?.lists.some((l) => l.on && (l.busy || (!l.at && !l.error)));
  const soon = V?.lists.some((l) => l.cut.some((id) => !V.places.find((p) => p.id === id)?.ok));
  timer = setTimeout(load, box.hidden ? 60e3 : waiting ? 1500 : soon ? 10e3 : 60e3);
}
// También con el apartado cerrado: su título dice si alguna está bloqueando.
async function load() {
  if (asking) return;
  asking = true;
  try {
    if (!document.hidden || !V) V = await api('/lists');
    $('#lists-error').textContent = '';
    paint();
  } catch (e) {
    $('#lists-error').textContent = e.message;
  }
  asking = false;
  again();
}
function open(yes) {
  box.hidden = !yes;
  button.setAttribute('aria-expanded', yes);
  if (yes) load();
}
button.addEventListener('click', () => {
  open(box.hidden);
  history.replaceState(null, '', box.hidden ? location.pathname + location.search : '#listas');
});
const byHash = async () => {
  if (location.hash !== '#listas') return;
  open(true);
  button.scrollIntoView({ block: 'start' });
  // Al llenarse lo de arriba, este apartado baja: se vuelve a él una vez, salvo que ya se esté usando la página.
  let used = false;
  for (const e of ['wheel', 'touchstart', 'pointerdown', 'keydown']) window.addEventListener(e, () => (used = true), { once: true, passive: true });
  await new Promise((r) => setTimeout(r, 900));
  if (!used) button.scrollIntoView({ block: 'start' });
};
window.addEventListener('hashchange', byHash);
window.addEventListener('radar-lists', load); // se ha quitado una desde la lista de bloqueos
byHash();
load();

$('#lists-check').addEventListener('submit', async (e) => {
  e.preventDefault();
  const out = $('#lists-answer');
  out.className = '';
  try {
    const r = await api('/lists/check', { method: 'POST', body: { ip: e.target.elements.ip.value } });
    out.textContent = !r.lists.length ? `${r.ip} no está en ninguna de las ${num(r.checked)} que tienes activas.`
      : `${r.ip} está en ${r.lists.join(', ')}.${r.safe ? ' Aun así no se bloquearía nunca: está en «Nunca bloquear».' : ' Si es tuya, añádela a «Nunca bloquear».'}`;
  } catch (err) {
    out.className = 'error';
    out.textContent = err.message;
  }
});
