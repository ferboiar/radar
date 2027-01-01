import {
  $, el, ruleName, entryTag, swap, api, num, plural, date, shortDate, ago, country, flag, left, place, durationName, portName, portInfo, portNode,
  table, rank, columns, fillGaps, byDay, byTime, blockButton, releaseButton, blockText, toast, toastError, pending,
} from './common.js';
import { worldMap, dotIcon } from './map.js';
import { advice } from './verdict.js';
import { intel } from './intel.js';
import { reasonText } from './history.js';
import { helpButton } from './help.js';

const ip = (new URLSearchParams(location.search).get('ip') ?? '').trim();
const page = $('#page');
$('#search-ip').value = ip;
const PORTS = 12;
const tbl = (...a) => {
  const t = el('table', { class: 'stack' });
  table(t, ...a);
  return el('div', { class: 'scroll' }, t);
};
const block = (title, ...kids) => el('div', {}, el('h2', {}, title), ...kids);
const more = (text, run) => {
  const b = el('button', { type: 'button', onclick: () => { b.remove(); run(); } }, text);
  return b;
};

// --- Una red entera ---
async function network() {
  try {
    const d = await api(`/net?value=${encodeURIComponent(ip)}`);
    document.title = `${d.value} · Radar`;
    $('#warning').hidden = d.enforced;
    $('#warning').textContent = d.enforced ? '' : pending(d.block);
    const rows = d.list.map((x) => ({ before: flag(x.cc), label: x.ip, sub: `${x.org ?? country(x.cc)}, ${ago(x.last_seen)}`, n: x.total, href: `/ip?ip=${x.ip}` }));
    const list = el('ol', { class: 'rank wide' });
    rank(list, rows.slice(0, 20));
    swap(page,
      el('section', { class: 'band never' },
        el('h1', {}, el('strong', {}, d.value)),
        el('p', { class: 'lead' }, `Red de ${num(d.size)} direcciones. `, d.ips ? `Han llamado a tu router ${plural(d.ips, 'IP', 'IP')}, con ${plural(d.n, 'intento', 'intentos')}. La última, ${ago(d.last)}.` : 'Ninguna ha llamado a tu router.'),
        d.block && el('p', { class: 'tag' }, `${d.block.value === d.value ? 'Bloqueada' : `Bloqueada con la red ${d.block.value}`}, ${left(d.block)}.${d.block.reason ? ` Motivo: ${reasonText(d.block.reason)}` : ''}`),
        !d.block && d.refused ? el('p', { class: 'muted' }, d.refused) : el('div', { class: 'actions' }, d.block ? releaseButton(d.block, network, d.value) : blockButton({ ip: d.value }, network))),
      d.ips ? el('section', { class: 'band shelf' }, block('Quién ha llamado desde ella', list, rows.length > 20 && more(d.ips > rows.length ? `Ver las ${num(rows.length)} con más intentos` : `Ver las ${num(rows.length)}`, () => rank(list, rows)))) : '');
  } catch (e) {
    problem(e);
  }
}
function problem(e) {
  page.replaceChildren(el('section', { class: 'band' }, el('h1', {}, el('strong', {}, ip || 'Falta la IP')), el('p', { class: 'lead' }, e.message), el('a', { class: 'button', href: '/' }, 'Volver al mapa')));
}

function facts(d) {
  return el('dl', { class: 'facts' }, [
    ['Intentos', num(d.total)], ['Puertos distintos', num(d.portCount)], ['Primer intento', shortDate(d.first_seen)], ['Último intento', shortDate(d.last_seen)],
  ].map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v))));
}
function portList(d) {
  const list = el('ol', { class: 'rank wide' });
  const rows = d.ports.map((p) => ({ label: portName(p), sub: `${portInfo(p)}, ${ago(p.last_seen)}`, n: p.total }));
  rank(list, rows.slice(0, PORTS));
  const sweep = d.portCount >= 20 && d.total / d.portCount < 1.2;
  return block('Puertos que ha probado', sweep && el('p', { class: 'note' }, 'Casi no repite puerto: está barriendo tu IP en busca de algo abierto.'), list, rows.length > PORTS && more(d.portCount > rows.length ? `Ver los ${num(rows.length)} con más intentos` : `Ver los ${num(rows.length)} puertos`, () => rank(list, rows)));
}
function eventList(d) {
  const rows = d.events.map((e) => [date(e.ts), portNode(e), e.sport || '–']);
  const box = el('div', {}, tbl(['Fecha', 'Puerto', 'Puerto de origen'], rows.slice(0, 10)));
  return block('Últimos intentos', box, rows.length > 10 && more(`Ver los últimos ${num(rows.length)}`, () => box.replaceChildren(tbl(['Fecha', 'Puerto', 'Puerto de origen'], rows))));
}
let saidNote = null; // la nota guardada
let draft = null; // lo escrito y aún sin guardar: la página se vuelve a pintar al bloquear o desbloquear
function notes(d) {
  saidNote = d.note;
  const text = el('textarea', { rows: 4, id: 'note', 'aria-label': 'Notas sobre esta IP', maxlength: 2000, placeholder: 'Lo que quieras recordar de esta IP', oninput: () => (draft = text.value) }, draft ?? d.note ?? '');
  const save = async () => {
    const note = text.value;
    try {
      await api(`/ip/${d.ip}/note`, { method: 'POST', body: { note } });
      d.note = saidNote = note;
      if (draft === note) draft = null;
      toast('Nota guardada.');
    } catch (e) {
      toastError(e);
    }
  };
  return block('Notas', text, el('button', { type: 'button', onclick: save }, 'Guardar nota'));
}

// Si llegó por otra entrada, sus intentos se ven en el mapa de esa entrada.
const elsewhere = (d) => (d.elsewhere && Array.isArray(d.alerts) && d.alerts.find((a) => a.entry)?.entry.id ? `&entry=${d.alerts.find((a) => a.entry).entry.id}` : '');
let known = null;
let judged = null; // lo último que dicen los registros públicos
let state = {};
function advise() {
  const node = $('#advice');
  if (!judged || !node) return;
  node.hidden = !judged[0]; // sin respuesta no hay nada que aconsejar
  const text = judged[0] ? advice(...judged, state) : '';
  if (node.textContent !== text) node.textContent = text;
}
let painted = false;
async function load() {
  try {
    const d = await api(`/ip/${encodeURIComponent(ip)}/full`);
    document.title = `${d.ip} · Radar`;
    const six = d.ip.includes(':'); // el router y CrowdSec solo cortan IPv4
    const subnet = six ? 'su misma red' : d.ip.replace(/\.\d+$/, '.0/24');
    const mapBox = el('div', { id: 'map', 'aria-hidden': 'true' });
    const chart = el('div');
    // Se conserva entre refrescos: bloquear o desbloquear no repite la consulta.
    if (!known) {
      known = el('section', { class: 'band known-band', 'aria-live': 'polite' }, el('h2', {}, 'Qué se sabe de ella'), el('p', { class: 'muted' }, 'Consultando los registros públicos…'));
      if (d.own) swap(known, el('h2', {}, 'Qué se sabe de ella'), el('p', { class: 'muted' }, 'Es una dirección de red privada: no se pregunta por ella fuera ni se puede bloquear.'));
      else intel(d.ip, known, (...x) => { judged = x; advise(); });
    }
    $('#warning').hidden = d.enforced;
    $('#warning').textContent = d.enforced ? '' : pending(d.block);
    state = { blocked: !!d.block && d.enforced, tries: +(d.total ?? 0) };
    swap(page,
      el('section', { class: d.never ? 'band never' : 'hero ip' },
        el('div', { class: 'finding' },
          el('h1', {}, el('strong', {}, d.ip)),
          el('p', { class: 'lead' }, d.never ? 'Nunca ha llamado a ninguna de tus entradas.' : [place(d), el('br'), d.org ? `${d.org} (AS${d.asn})` : 'Operador desconocido']),
          !d.own && !six && el('p', { class: 'advice', id: 'advice', role: 'status' }, 'Mirando qué se sabe de ella…'),
          d.block && el('p', { class: 'tag' }, `${blockText(d.block, d.ip)}.${d.block.reason ? ` Motivo: ${reasonText(d.block.reason)}` : ''}`),
          el('div', { class: 'actions' }, d.block && releaseButton(d.block, load),
            // Una lista puede soltarla mañana, o cortar solo en una entrada: se puede bloquear también a mano.
            (!d.block || d.block.zone === 'list') && !d.own && !six && blockButton(d, load), d.asn && el('a', { class: 'button', href: `/?asn=${d.asn}${elsewhere(d)}` }, 'Ver su operador en el mapa'),
            // Con la IP ya bloqueada no hay menú Bloquear donde elegirlo.
            d.asn && d.block && !d.block.zone && el('a', { class: 'button plain', href: `/blocks#operador=${d.asn}` }, 'Bloquear su operador')),
          six && el('p', { class: 'muted' }, 'Radar solo bloquea direcciones IPv4.'),
          d.never ? '' : d.elsewhere ? el('p', { class: 'muted' }, 'No ha llamado a tu router: ha llegado por otra entrada.') : facts(d)),
        d.lat != null && mapBox),
      known,
      !d.elsewhere && el('section', { class: 'band shelf' }, block('Cuándo ha llegado', chart)),
      el('section', { class: 'band shelf split' },
        !d.elsewhere && portList(d),
        el('div', { class: 'column' },
          block('Qué ha detectado CrowdSec', d.alerts.error
            ? el('p', { class: 'error' }, d.alerts.error)
            : tbl(['Fecha', 'Entrada', 'Detección', 'Eventos', el('span', {}, 'Modo ', helpButton('simulacion'))], d.alerts.map((a) => [shortDate(a.created), a.entry ? entryTag(a.entry) : '–', el('span', {}, ruleName(a.scenario), a.targets?.length > 0 && el('small', { class: 'path' }, a.targets.slice(0, 3).join(', '))), num(a.events), a.simulated ? 'Simulación' : 'Real']), 'Nada por ahora')),
          block(`Vecinas en ${subnet}`, d.neighbours.length ? (() => {
            const l = el('ol', { class: 'rank' });
            rank(l, d.neighbours.map((n) => ({ label: n.ip, sub: ago(n.last_seen), n: n.total, href: `/ip?ip=${n.ip}` })));
            return l;
          })() : el('p', { class: 'muted' }, 'Ninguna otra IP de su red lo ha intentado.')),
          !d.elsewhere && notes(d))),
      !d.elsewhere && el('section', { class: 'band' }, eventList(d)),
      d.audit.length ? el('section', { class: 'band' }, block('Historial de bloqueos', tbl(['Fecha', 'Acción', 'Objetivo', 'Duración', 'Motivo'],
        d.audit.map((a) => [date(a.ts), a.action === 'bloquear' ? 'Bloqueo' : 'Desbloqueo', a.target, a.duration ? durationName(a.duration) : '–', reasonText(a.reason) || '–'])))) : '',
    );
    painted = true;
    advise();
    // Con menos de un día de historia, un gráfico por días sería una sola columna.
    // Por horas solo si todo lo suyo cabe en la gráfica: si empezó antes, parecería que no ha venido.
    const recent = Date.now() - new Date(d.first_seen) < 24 * 3600e3;
    const step = 3600e3;
    if (d.elsewhere) return;
    if (recent) columns(chart, 'Intentos por hora')(fillGaps(d.hours, { step, span: 24 * step, since: d.since }), { ...byTime(step), since: d.since });
    else columns(chart, 'Intentos por día')(fillGaps(d.days, {}), byDay);
    if (d.lat != null) {
      const map = worldMap(mapBox, { still: true, at: [d.lat, d.lon] });
      L.marker([d.lat, d.lon], { icon: dotIcon(d.total, { blocked: !!d.block }), interactive: false, keyboard: false }).addTo(map);
    }
  } catch (e) {
    if (painted) return toastError(e); // lo que ya se ve sigue valiendo
    problem(e);
  }
}
window.addEventListener('beforeunload', (e) => draft !== null && draft !== (saidNote ?? '') && e.preventDefault());
if (ip.includes('/')) network();
else if (/^[\d.]+$|:/.test(ip)) load();
else problem(new Error(ip ? 'Solo se pueden buscar direcciones: una IP, como 203.0.113.9, o una red, como 203.0.113.0/24.' : 'Escribe una IP o una red en el buscador.'));
