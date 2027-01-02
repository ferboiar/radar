import { KINDS, kindOf, FORMS, defaultIcon } from './entries.js';
import { icon, iconButton } from './icons.js';
import { OWN, ZONE } from './ports.js';
import { LANG, TEXTS } from './texts.js';
import { translator } from './i18n.js';

export { icon, iconButton };
export const $ = (s, root = document) => root.querySelector(s);

// Crea nodos siempre con texto, nunca con HTML: los datos vienen de fuera.
export function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.flat(2).filter((x) => x != null && x !== false));
  return n;
}

// Sustituye el contenido sin que quien navega con teclado pierda el foco en cada refresco.
export function swap(node, ...kids) {
  const key = node.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  node.replaceChildren(...kids.flat().filter((x) => x != null && x !== false));
  if (key) [...node.querySelectorAll('[data-key]')].find((x) => x.dataset.key === key)?.focus({ preventScroll: true });
}

export async function api(path, opts = {}) {
  const r = await fetch('/api' + path, {
    method: opts.method ?? 'GET',
    headers: opts.body ? { 'content-type': 'application/json' } : {},
    body: opts.body && JSON.stringify(opts.body),
  });
  if (r.status === 401 && path !== '/login') {
    location.href = '/login?next=' + encodeURIComponent(location.pathname + location.search + location.hash);
    return new Promise(() => {});
  }
  const j = await r.json().catch(() => ({ error: `Error ${r.status}` }));
  if (!r.ok) throw Object.assign(new Error(j.error ?? `Error ${r.status}`), { field: j.field, undo: j.undo });
  return j;
}

// --- Textos ---
// Todo texto nuevo va en app/i18n y se pide con t(). Los que aún están escritos aquí se irán pasando.
export const t = translator(TEXTS, LANG);
const nf = new Intl.NumberFormat(LANG, { useGrouping: 'always' });
export const num = (n) => nf.format(n ?? 0);
export const listed = new Intl.ListFormat(LANG); // «Francia, Italia y Perú»
export const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
// Las horas se escriben en la zona elegida en Ajustes, la misma con la que se cuentan los días.
let zone = {};
try {
  if (ZONE) new Intl.DateTimeFormat(LANG, (zone = { timeZone: ZONE }));
} catch {
  zone = {}; // un navegador que no la conozca usa la suya
}
const ymd = new Intl.DateTimeFormat('sv-SE', { ...zone, year: 'numeric', month: '2-digit', day: '2-digit' });
export const dayOf = (d) => ymd.format(new Date(d)); // 2026-12-28
const ymdh = new Intl.DateTimeFormat('sv-SE', { ...zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
export function wall(t) {
  const [day, hour] = ymdh.format(t).split(' ');
  return [(new Date(`${day}T12:00Z`).getUTCDay() + 6) % 7, +hour];
}
const df = new Intl.DateTimeFormat(LANG, { ...zone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const short = new Intl.DateTimeFormat(LANG, { ...zone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const date = (d) => (d ? df.format(new Date(d)) : '–');
export const shortDate = (d) => (d ? short.format(new Date(d)) : '–');
export const time = (d) => new Date(d).toLocaleTimeString(LANG, { ...zone, hour: '2-digit', minute: '2-digit' });
export const clock = (d) => new Date(d).toLocaleTimeString(LANG, zone);
const regions = new Intl.DisplayNames([LANG], { type: 'region', style: TEXTS._countries ?? 'long' });
export function country(cc) {
  try {
    return cc ? regions.of(cc) : t('unknown.country');
  } catch {
    return cc;
  }
}
// La bandera acompaña al nombre del país; sola no diría nada a un lector de pantalla.
export function flag(cc, loading) {
  const none = () => el('span', { class: 'nation none', 'aria-hidden': 'true' });
  if (!/^[A-Za-z]{2}$/.test(cc ?? '')) return none();
  const img = el('img', { class: 'nation', src: `/vendor/flags/${cc.toLowerCase()}.svg`, alt: '', width: 20, height: 15, decoding: 'sync', loading });
  img.addEventListener('error', () => img.replaceWith(none()));
  return img;
}
export const nation = (cc) => el('span', { class: 'of' }, flag(cc), country(cc));
export const place = (d) => [d.city, country(d.cc)].filter(Boolean).join(', ');
export function ago(d) {
  if (!d) return t('ago.never');
  const s = Math.max(0, (Date.now() - new Date(d)) / 1000);
  if (s < 60) return t('ago.now');
  if (s < 3600) return t('ago.minutes', { n: Math.floor(s / 60) });
  if (s < 86400) return t('ago.hours', { n: Math.floor(s / 3600) });
  return t('ago.days', { n: Math.floor(s / 86400) });
}
// CrowdSec da lo que queda como "167h59m58s".
export function remaining(s) {
  const m = /^(?:(\d+)h)?(?:(\d+)m)?/.exec(s ?? '');
  const h = +(m?.[1] ?? 0);
  const min = +(m?.[2] ?? 0);
  if (h >= 48) return `${Math.round(h / 24)} días`;
  if (h) return min ? `${h} h ${min} min` : `${h} h`;
  return min ? `${min} min` : 'menos de 1 min';
}

const SERVICES = {
  21: 'FTP', 22: 'SSH', 23: 'Telnet', 25: 'SMTP', 53: 'DNS', 80: 'HTTP', 110: 'POP3', 123: 'NTP', 137: 'NetBIOS', 139: 'NetBIOS',
  143: 'IMAP', 161: 'SNMP', 443: 'HTTPS', 445: 'SMB', 502: 'Modbus', 554: 'RTSP', 587: 'SMTP', 993: 'IMAPS', 1194: 'OpenVPN',
  1433: 'SQL Server', 1521: 'Oracle', 1723: 'PPTP', 1883: 'MQTT', 1900: 'SSDP', 2323: 'Telnet', 2375: 'Docker', 3128: 'Proxy',
  3306: 'MySQL', 3389: t('port.rdp'), 5000: 'Synology', 5001: 'Synology', 5060: 'SIP', 5432: 'PostgreSQL', 5555: 'ADB', 5900: 'VNC',
  6379: 'Redis', 7547: 'TR-069', 8080: t('port.http_alt'), 8123: 'Home Assistant', 8443: t('port.https_alt'), 8728: 'MikroTik', 9200: 'Elasticsearch', 11211: 'Memcached', 27017: 'MongoDB', 32400: 'Plex', 41641: 'Tailscale', 51820: 'WireGuard',
};
export const portName = (p) => (p.dport ? String(p.dport) : p.proto === 'ICMP' ? 'Ping' : p.proto);
export const portInfo = (p) => (p.dport ? [OWN[p.dport] ?? SERVICES[p.dport], p.proto].filter(Boolean).join(', ') : t('port.none'));
// Cómo se llama lo que escucha en un puerto del router, si se sabe.
export const service = (p) => OWN[p.from] ?? SERVICES[p.from] ?? null;
export const portNode = (p) => [el('b', {}, portName(p)), ' ', el('span', { class: 'muted' }, portInfo(p))];

// --- Listas y tablas ---
export function table(node, head, rows, empty = t('list.empty')) {
  if (!rows.length) return swap(node, el('tbody', {}, el('tr', {}, el('td', { class: 'empty' }, empty))));
  // Una cabecera con su botón de ayuda es un nodo: en el móvil, donde cada celda lleva su nombre, vale solo el texto.
  const names = head.map((h) => (h instanceof Node ? h.firstChild.textContent.trim() : h));
  swap(node,
    el('thead', {}, el('tr', {}, head.map((h) => el('th', { scope: 'col' }, h)))),
    el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c, i) => el('td', { 'data-l': names[i] }, c))))));
}

// En el móvil cada lista enseña cinco filas y el resto a petición (.unfold en style.css): las demás pantallas las ven todas.
const FEW_ROWS = 5;
function unfolder(node, more) {
  const b = el('button', { type: 'button', class: 'plain unfold', 'aria-expanded': 'false', onclick: () => {
    const whole = node.classList.toggle('whole');
    b.setAttribute('aria-expanded', whole);
    b.textContent = whole ? t('list.less') : t('list.more', { n: node.children.length - FEW_ROWS });
    if (!whole) node.scrollIntoView({ block: 'nearest' });
  } }, t('list.more', { n: more }));
  node.after(b);
}

// Filas { key, before, label, sub, n, href | onclick, pressed, action }: la barra compara, el número da el valor.
export function rank(node, rows, empty = t('list.empty')) {
  const fold = node.nextElementSibling?.matches('.unfold') ? node.nextElementSibling : null;
  if (rows.length <= FEW_ROWS) fold?.remove();
  else if (!fold) unfolder(node, rows.length - FEW_ROWS);
  else if (!node.classList.contains('whole')) fold.textContent = t('list.more', { n: rows.length - FEW_ROWS });
  if (!rows.length) return swap(node, el('li', { class: 'empty' }, empty));
  const max = Math.max(...rows.map((r) => +r.n));
  // Si todas valen lo mismo, la barra no compara nada.
  const flat = rows.length > 1 && rows.every((r) => +r.n === max);
  swap(node, rows.map((r) => {
    const body = [
      el('span', { class: 'name' }, r.before, el('span', { title: r.label }, r.label), r.sub && el('small', { title: r.sub }, r.sub)),
      el('span', { class: 'n' }, num(r.n)),
      !flat && el('span', { class: 'track' }, el('i', { style: `width:${(r.n / max) * 100}%` })),
    ];
    const main = r.href ? el('a', { class: 'row', href: r.href, 'data-key': r.key }, body)
      : r.onclick ? el('button', { class: 'row', type: 'button', 'data-key': r.key, 'aria-pressed': r.pressed ? 'true' : 'false', onclick: r.onclick }, body)
        : el('div', { class: 'row' }, body);
    return el('li', {}, main, r.action);
  }));
}

// --- Gráfica de columnas: puntero, flechas del teclado y tabla ---
function scale(max) {
  const raw = Math.max(1, max) / 3;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].find((k) => k * p >= raw) * p);
  return Array.from({ length: Math.ceil(Math.max(1, max) / step) + 1 }, (_, i) => i * step);
}
export function columns(node, name) {
  const plot = el('div', { class: 'plot', tabindex: 0, role: 'group', 'aria-label': `${name}. Usa las flechas para recorrer la gráfica.` });
  const tip = el('div', { class: 'tip', role: 'status', hidden: true });
  const grid = el('div', { class: 'ygrid', 'aria-hidden': 'true' });
  const axis = el('div', { class: 'xaxis', 'aria-hidden': 'true' });
  const tbl = el('table');
  node.replaceChildren(el('div', { class: 'cols' }, grid, plot, tip, axis), el('details', {}, el('summary', {}, 'Ver como tabla'), el('div', { class: 'scroll' }, tbl)));
  let data = [];
  let o = {};
  let at = -1;

  function show(i) {
    at = i;
    [...plot.querySelectorAll('.slot')].forEach((s, k) => s.classList.toggle('on', k === i));
    tip.hidden = i < 0 || !data[i];
    if (tip.hidden) return;
    const d = data[i];
    tip.replaceChildren(el('b', {}, d.none ? 'Sin registro' : plural(d.n, 'intento', 'intentos')), el('span', {}, o.label(d.t)));
    const x = plot.offsetLeft + ((i + 0.5) / data.length) * plot.clientWidth;
    const half = tip.offsetWidth / 2;
    tip.style.left = `${Math.min(Math.max(x, half), plot.offsetLeft + plot.clientWidth - half)}px`;
  }
  const at_ = (e) => {
    const r = plot.getBoundingClientRect();
    return Math.min(data.length - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * data.length)));
  };
  plot.addEventListener('pointermove', (e) => show(at_(e)));
  plot.addEventListener('pointerdown', (e) => show(at_(e)));
  plot.addEventListener('pointerleave', () => show(-1));
  plot.addEventListener('blur', () => show(-1));
  plot.addEventListener('keydown', (e) => {
    const to = { ArrowLeft: Math.max(0, (at < 0 ? data.length : at) - 1), ArrowRight: Math.min(data.length - 1, at + 1), Home: 0, End: data.length - 1, Escape: -1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    show(to);
  });

  function paint() {
    const ticks = scale(Math.max(0, ...data.map((d) => +d.n)));
    const top = ticks.at(-1);
    grid.replaceChildren(...ticks.map((t) => el('span', { style: `bottom:${(t / top) * 100}%` }, num(t))));
    const off = data.filter((d) => d.none).length;
    plot.replaceChildren(
      ...data.map((d) => el('div', { class: 'slot' }, d.n > 0 && el('i', { style: `height:max(3px,${(d.n / top) * 100}%)` }))),
      ...(off / data.length > 0.35 && o.since ? [el('p', { class: 'nodata', style: `width:${(off / data.length) * 100}%` }, el('span', {}, `Radar empezó a registrar el ${shortDate(o.since)}`))] : []));
    const every = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(plot.clientWidth / 76))));
    axis.replaceChildren(...data.flatMap((d, i) => ((data.length - 1 - i) % every ? [] : [el('span', { style: `left:${((i + 0.5) / data.length) * 100}%` }, o.tick(d.t))])));
    show(at);
  }
  let width = 0;
  new ResizeObserver(() => {
    if (plot.clientWidth === width) return;
    width = plot.clientWidth;
    if (data.length) paint();
  }).observe(plot);

  return (next, opts) => {
    if (next.length !== data.length) at = -1;
    data = next;
    o = opts;
    paint();
    table(tbl, ['Momento', 'Intentos'], data.filter((d) => !d.none).reverse().map((d) => [o.label(d.t), num(d.n)]));
  };
}

// Añade a cero los tramos sin intentos (si no, se juntarían horas o días no seguidos) y marca los
// anteriores al primer registro: ahí no hubo cero intentos, es que nadie miraba.
export function fillGaps(data, { step, span, days, since }) {
  const now = new Date();
  const keys = [];
  if (step) {
    for (let t = Math.floor((now - span) / step) * step; t <= now; t += step) keys.push(new Date(t).toISOString());
  } else {
    if (!data.length) return data;
    const today = dayOf(now);
    const d = new Date(`${days ? today : data[0].t}T12:00Z`);
    if (days) d.setUTCDate(d.getUTCDate() - days + 1);
    for (let k; (k = d.toISOString().slice(0, 10)) <= today; d.setUTCDate(d.getUTCDate() + 1)) keys.push(k);
  }
  const found = new Map(data.map((x) => [x.t, +x.n]));
  const start = since && (step ? Math.floor(new Date(since) / step) * step : dayOf(since));
  return keys.map((t) => ({ t, n: found.get(t) ?? 0, none: !!start && !found.has(t) && (step ? new Date(t) < start : t < start) }));
}
const dayLabel = new Intl.DateTimeFormat(LANG, { weekday: 'long', day: 'numeric', month: 'long' });
const dayTick = new Intl.DateTimeFormat(LANG, { day: 'numeric', month: 'short' });
export const byDay = { label: (t) => dayLabel.format(new Date(t + 'T12:00')), tick: (t) => dayTick.format(new Date(t + 'T12:00')) };
export const byTime = (step) => ({ label: (t) => `${shortDate(t)} a ${time(+new Date(t) + step)}`, tick: time });

// --- Avisos breves ---
// Las confirmaciones se van solas, salvo mientras se señalan; los errores esperan a que se cierren.
export function toast(text, { action, run, error = false } = {}) {
  let box = $('#toasts');
  if (!box) document.body.append((box = el('div', { id: 'toasts', popover: 'manual' })));
  const t = el('div', { class: 'toast paper', role: error ? 'alert' : 'status' }, el('span', {}, text),
    (action || error) && el('button', { type: 'button', class: 'plain', onclick: () => { t.remove(); run?.(); } }, action ?? 'Cerrar'));
  box.append(t);
  // En la capa superior, para que se vea también por encima de los diálogos.
  if (box.showPopover) {
    if (box.matches(':popover-open')) box.hidePopover();
    box.showPopover();
  }
  if (error) return;
  let timer;
  const start = () => (timer = setTimeout(() => t.remove(), action ? 9000 : 5000));
  for (const e of ['pointerenter', 'focusin']) t.addEventListener(e, () => clearTimeout(timer));
  for (const e of ['pointerleave', 'focusout']) t.addEventListener(e, start);
  start();
}
export const closeButton = (close) => el('button', { type: 'button', class: 'close', 'aria-label': 'Cerrar', onclick: close }, icon('x'));
export const toastError = (e) => toast(e.message, { error: true });
export function sheet(cls, title, ...kids) {
  const d = el('dialog', { class: `paper ${cls}`, 'aria-label': title }, ...kids);
  d.addEventListener('click', (e) => e.target === d && d.close());
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}

// Pregunta antes de algo que afecta a más de lo que se ve.
export const confirmSheet = (title, text, yes = 'Aceptar') => new Promise((done) => {
  const d = sheet('modal', title, el('h2', {}, title), [].concat(text).map((t) => el('p', {}, t)),
    el('div', { class: 'actions', style: 'margin-top:20px' },
      el('button', { type: 'button', class: 'primary', onclick: () => { done(true); d.close(); } }, yes),
      el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, 'Cancelar')));
  d.addEventListener('close', () => done(false));
});

// Lo delicado pide la contraseña en una ventana, al guardar. Primero se manda sin ella: si algo está mal escrito, se dice en el
// formulario y no se llega a pedir. Devuelve lo que conteste run, o null si se cancela.
export async function withPassword(title, why, run, yes = 'Aceptar') {
  try {
    return await run();
  } catch (e) {
    if (e.field !== 'current') throw e;
  }
  return new Promise((done, fail) => {
    let busy = false;
    const msg = el('p', { class: 'error', id: 'ask-error', role: 'alert' });
    const input = el('input', { type: 'password', name: 'current', autocomplete: 'current-password', maxlength: 200, 'aria-describedby': 'ask-error' });
    const accept = el('button', { class: 'primary' }, yes);
    const cancel = el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, 'Cancelar');
    const wrong = (text) => {
      msg.textContent = text;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      input.select();
    };
    const form = el('form', { novalidate: true, onsubmit: async (ev) => {
      ev.preventDefault();
      if (busy) return;
      if (!input.value) return wrong('Escribe tu contraseña.');
      busy = accept.disabled = cancel.disabled = true;
      accept.textContent = 'Un momento…';
      try {
        done((await run(input.value)) ?? true);
        d.close();
      } catch (e) {
        if (e.field === 'current' && d.open) {
          busy = accept.disabled = cancel.disabled = false;
          accept.textContent = yes;
          return wrong(e.message);
        }
        fail(e);
        d.close();
      }
    } }, el('label', { class: 'field' }, 'Tu contraseña de Radar', input), msg, el('div', { class: 'actions', style: 'margin-top:20px' }, accept, cancel));
    const d = sheet('modal', title, el('h2', {}, title), [].concat(why).filter(Boolean).map((t) => el('p', {}, t)), form);
    d.addEventListener('close', () => !busy && done(null));
    cancel.focus();
  });
}

// --- Entradas ---
export function entryMark(e) {
  const name = e.icon ?? defaultIcon(e.software);
  return name === 'none' ? null : FORMS.includes(name) ? el('i', { class: 'form', 'data-form': name, 'aria-hidden': 'true' }) : icon(name);
}
export const entryTag = (e) => el('span', { class: 'entry', 'data-color': e.color, 'data-plain': e.icon === 'none' && '', title: [KINDS[kindOf(e)], e.network].filter(Boolean).join(', ') }, entryMark(e), el('span', {}, e.name));
// Con más de una entrada, el mapa y el análisis enseñan una cada vez. Un solo botón, dentro de la frase que dice cuál es,
// pasa a la siguiente; se empieza por la primera de Ajustes y se recuerda al ir de una página a otra.
export async function entrySwitch(node, changed) {
  const { entries, main } = await api('/entries').catch(() => ({ entries: [], main: null }));
  const KEY = 'radar-entry';
  const known = (id) => entries.find((e) => e.id === id);
  // Una dirección con filtros y sin entrada habla del router del colector, igual que en el servidor. Sin nada, la última usada.
  const asked = () => {
    const q = new URLSearchParams(location.search);
    return known(q.get('entry')) ?? (q.size ? known(main) : null);
  };
  let now = asked() ?? known(sessionStorage.getItem(KEY)) ?? entries[0];
  const is = {
    get id() { return now?.id ?? null; },
    get name() { return entries.length > 1 ? now.name : null; },
    get main() { return !now || now.id === main; },
    get other() { return !!now && now.id !== main; },
    // «Atrás» puede volver a una dirección con otra entrada.
    fromUrl() { now = asked() ?? known(main) ?? entries[0]; draw(); },
  };
  function draw() {
    if (now) sessionStorage.setItem(KEY, now.id);
    document.body.classList.toggle('other-entry', is.other);
    document.body.classList.toggle('unguarded', !!now && !now.guard);
    if (entries.length < 2) return;
    const next = entries[(entries.indexOf(now) + 1) % entries.length];
    swap(node, el('span', { class: 'by' }, t('entry.reaching')), el('button', { type: 'button', class: 'turn', 'data-key': 'turn', title: t('entry.aria.switch', { next: next.name }), 'aria-label': t('entry.aria.now', { name: now.name, next: next.name }), onclick: () => { now = next; draw(); changed(); } }, entryTag(now), icon('arrow-right-left')));
  }
  draw();
  return is;
}

export { RULES, ruleName } from './rules.js';

// --- Bloqueos ---
export const DURATIONS = ['4h', '24h', '7d', '30d', '1y'].map((d) => [d, t(`duration.${d}`)]);
// La escalera de quien repite (STEPS en el servidor). Los tres meses no se eligen: solo se llega repitiendo.
export const STEPS = ['4h', '24h', '7d', '30d', '90d'].map((d) => [d, t(`duration.${d}`)]);
export const FOREVER = ['siempre', 'Hasta que lo quite'];
export const durationName = (d) => [...DURATIONS, ...STEPS, ['siempre', 'Sin caducidad']].find(([v]) => v === d)?.[1] ?? (/^\d+h$/.test(d ?? '') ? (parseInt(d, 10) < 48 ? plural(parseInt(d, 10), 'hora', 'horas') : plural(Math.round(parseInt(d, 10) / 24), 'día', 'días')) : d ?? '–');
// Un bloqueo caduca (duration en CrowdSec, until en países y operadores) o dura hasta que se quite.
export function left(b) {
  if (b.zone === 'list') return `en ${b.entries.map((e) => e.name).join(' y ')}`;
  if (!b.zone && !b.kind) return `quedan ${remaining(b.duration)}`;
  if (!b.until) return 'sin caducidad';
  const min = Math.max(0, Math.floor((new Date(b.until) - Date.now()) / 60e3));
  return `quedan ${remaining(`${Math.floor(min / 60)}h${min % 60}m`)}`;
}
export function blockText(b, ip) {
  const what = b.zone === 'cc' ? `Bloqueada con su país, ${country(b.value)}` : b.zone === 'list' ? `Bloqueada por ${b.many ? 'las listas' : 'la lista'} ${b.name}` : b.zone ? `Bloqueada con su operador, ${b.name}`
    : b.value === ip ? 'Bloqueada' : `Bloqueada con su red ${b.value}`;
  return `${what}, ${left(b)}`;
}
export const choices = (name, legend, options, chosen) => el('fieldset', {}, el('legend', {}, legend),
  el('div', { class: 'choices' }, options.map(([v, t]) => el('label', {}, el('input', { type: 'radio', name, value: v, checked: v === chosen }), el('span', {}, t)))));

// El botón «Deshacer» de un desbloqueo: lo devuelve con el motivo y el tiempo que le quedaban.
export const undoing = (steps, done) => ({ action: 'Deshacer', run: async () => {
  try {
    let lost = 0; // lo que ya no se puede poner: ha caducado, o ahora está protegido
    for (const [method, path, body] of steps) {
      const r = await api(path, { method, body });
      if (path === '/blocks/undo') lost += (body.blocks?.length ?? 0) + (body.zones?.length ?? 0) - r.done;
    }
    toast(lost > 0 ? `Deshecho en parte. ${plural(lost, 'bloqueo no se ha vuelto a poner: ha caducado, está protegido o ya estaba puesto', 'bloqueos no se han vuelto a poner: han caducado, están protegidos o ya estaban puestos')}.` : 'Deshecho. Vuelve a estar como estaba.');
  } catch (err) {
    toastError(err);
  }
  await done();
} });
async function unblock(value, done, zone) {
  try {
    const { undo } = await api(zone ? '/zones' : '/blocks', { method: 'DELETE', body: zone ?? { value } });
    toast(zone ? `${value} ya no está bloqueado.` : `${value} ya no está bloqueada.`, undo.blocks?.length || undo.zones?.length ? undoing([['POST', '/blocks/undo', undo]], done) : {});
    await done();
  } catch (err) {
    toastError(err);
  }
}

// Con una IP se elige entre ella, su red y su operador; sin IP se escribe a mano.
export function blockForm(ip, done, cancel, operator) {
  const range = ip.includes('/'); // ya es una red: no hay nada que elegir
  const asn = operator?.asn && String(operator.asn);
  const whole = `operador ${asn}`;
  // Bloquear un operador afecta a muchas más IP: se dice a cuántas en cuanto se elige.
  const effect = el('p', { class: 'muted', role: 'status', hidden: true });
  let asked = null;
  async function explain(value) {
    effect.hidden = value !== whole;
    if (effect.hidden || asked) return;
    effect.textContent = 'Calculando a cuántas IP afecta…';
    asked = api(`/operator/${asn}`);
    try {
      const o = await asked;
      effect.textContent = `Son ${plural(o.size, 'IP', 'IP')} en ${plural(o.nets, 'red', 'redes')}. Hasta ahora lo han intentado ${num(o.ips)}, con ${plural(o.n, 'intento', 'intentos')}. Solo se cortan las conexiones nuevas que empiecen allí.`;
    } catch (e) {
      asked = null;
      effect.textContent = `No se sabe a cuántas IP afecta: ${e.message}`;
    }
  }
  const msg = el('p', { class: 'error', role: 'alert', id: 'block-error' });
  const net = !range && ip.includes('.') && ip.replace(/\.\d+$/, '.0/24');
  const go = el('button', { class: 'primary' }, 'Bloquear');
  const form = el('form', {
    class: 'block',
    onsubmit: async (e) => {
      e.preventDefault();
      go.disabled = true;
      msg.textContent = '';
      form.querySelector('#block-value')?.removeAttribute('aria-invalid');
      const f = new FormData(form);
      try {
        if (asn && f.get('value') === whole) {
          const r = await api('/zones', { method: 'POST', body: { kind: 'asn', keys: [asn], duration: f.get('duration'), reason: f.get('reason') } });
          const { name } = r.done[0];
          toast(`${name}, bloqueado. El router lo recogerá en un minuto.`, { action: 'Deshacer', run: () => unblock(name, done, { kind: 'asn', keys: [asn] }) });
          cancel?.();
          return await done();
        }
        const r = await api('/blocks', { method: 'POST', body: { value: f.get('value'), duration: f.get('duration'), reason: f.get('reason') } });
        toast(r.enforced ? `${r.value} bloqueada. El router la recogerá en unos segundos.` : `${r.value} guardada, pero el router no confirma que aplique los bloqueos.`, { action: 'Deshacer', run: () => unblock(r.value, done) });
        cancel?.();
        if (!ip) form.reset();
        await done();
      } catch (err) {
        msg.textContent = err.message;
        const field = form.querySelector('#block-value');
        field?.setAttribute('aria-invalid', 'true');
        field?.focus();
      } finally {
        go.disabled = false;
      }
    },
  },
  range ? el('input', { type: 'hidden', name: 'value', value: ip }) : ip
    ? choices('value', 'Qué bloquear', [[ip, 'Solo esta IP'], ...(net ? [[net, `Toda su red, ${net}`]] : []), ...(asn ? [[whole, `Todo su operador, ${operator.org ?? `AS${asn}`}`]] : [])], ip)
    : el('label', { class: 'field' }, 'IP o rango', el('input', { name: 'value', id: 'block-value', required: true, 'aria-describedby': 'block-help block-error', autocomplete: 'off', autocapitalize: 'off' }), el('small', { id: 'block-help' }, 'Por ejemplo, 203.0.113.9, o 203.0.113.0/24 para una red entera')),
  effect,
  choices('duration', 'Durante', DURATIONS, '24h'),
  el('label', { class: 'field' }, 'Motivo (opcional)', el('input', { name: 'reason', id: 'block-reason', maxlength: 200, autocomplete: 'off' })),
  msg,
  el('div', { class: 'actions' }, go, cancel && el('button', { type: 'button', class: 'plain', onclick: cancel }, 'Cancelar')));
  if (asn) form.addEventListener('change', (e) => e.target.name === 'value' && explain(e.target.value));
  return form;
}
// Varias IP de una vez. done recibe si se han bloqueado.
export function bulkDialog(values, done) {
  const title = `Bloquear ${plural(values.length, 'IP', 'IP')}`;
  const msg = el('p', { class: 'error', role: 'alert' });
  const go = el('button', { class: 'primary' }, 'Bloquear');
  const d = sheet('modal', title, el('h2', {}, title), el('form', { class: 'block', onsubmit: async (e) => {
    e.preventDefault();
    go.disabled = true;
    msg.textContent = '';
    const f = new FormData(e.target);
    try {
      const r = await api('/blocks/bulk', { method: 'POST', body: { values, duration: f.get('duration'), reason: f.get('reason') } });
      d.close();
      const kept = r.skipped.length ? ` ${plural(r.skipped.length, 'está protegida y sigue igual', 'están protegidas y siguen igual')}.` : '';
      toast(`${plural(r.done.length, 'IP bloqueada', 'IP bloqueadas')}. ${r.enforced ? 'El router las recogerá en unos segundos.' : 'El router no confirma que aplique los bloqueos.'}${kept}`, { action: 'Deshacer', run: async () => {
        try {
          await api('/blocks/bulk', { method: 'DELETE', body: { values: r.done } });
          if (r.undo.blocks.length) await api('/blocks/undo', { method: 'POST', body: r.undo });
          toast('Bloqueo deshecho.');
        } catch (err) {
          toastError(err);
        }
        done(false);
      } });
      await done(true);
    } catch (err) {
      msg.textContent = err.message;
      go.disabled = false;
    }
  } },
  choices('duration', 'Durante', DURATIONS, '24h'),
  el('label', { class: 'field' }, 'Motivo (opcional)', el('input', { name: 'reason', maxlength: 200, autocomplete: 'off' })),
  msg,
  el('div', { class: 'actions' }, go, el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, 'Cancelar'))));
}
export function blockDialog(ip, done, operator) {
  const d = sheet('modal', `Bloquear ${ip}`, el('h2', {}, `Bloquear ${ip}`));
  d.append(blockForm(ip, done, () => d.close(), operator));
}
// d: la IP con su operador (ip, asn, org).
export const blockButton = (d, done, props = {}) => el('button', { type: 'button', class: 'primary', ...props, onclick: () => blockDialog(d.ip, done, d) }, 'Bloquear');
export const unblockButton = (value, done, props = {}) => el('button', {
  type: 'button',
  ...props,
  onclick: async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    await unblock(value, done);
    b.disabled = false;
  },
}, 'Desbloquear');
// La IP que cae por su país u operador no se desbloquea sola: se quita el bloqueo entero, en Bloqueos.
// Si cae por su red, se avisa de que se libera la red entera.
export function releaseButton(b, done, shown, look = 'primary') {
  if (b.zone) return el('a', { class: `button ${look === 'plain' ? look : ''}`, href: b.zone === 'list' ? '/blocks#listas' : '/blocks' }, b.zone === 'list' ? 'Ver las listas' : 'Ver el bloqueo');
  if (!b.value.includes('/') || b.value === shown) return unblockButton(b.value, done, { class: look });
  return el('button', { type: 'button', class: look, onclick: async () => {
    const many = 2 ** (32 - b.value.split('/')[1]);
    if (await confirmSheet(`¿Desbloquear la red ${b.value}?`, `${shown ? 'Esta red no tiene un bloqueo propio: está dentro de otra mayor' : 'Esta IP no tiene un bloqueo propio: está bloqueada con toda su red'}. Volverán a poder entrar sus ${num(many)} direcciones.`, 'Desbloquear la red')) await unblock(b.value, done);
  } }, 'Desbloquear su red');
}

// --- Pestañas: flechas para moverse y una sola parada del tabulador ---
export function tabs(list, open) {
  list.forEach((t, i) => {
    t.addEventListener('click', () => open(t));
    t.addEventListener('keydown', (e) => {
      const to = { ArrowRight: (i + 1) % list.length, ArrowLeft: (i + list.length - 1) % list.length, Home: 0, End: list.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      open(list[to]);
      list[to].focus();
    });
  });
}
export function selectTab(list, current) {
  for (const t of list) {
    const on = t === current;
    t.setAttribute('aria-selected', on);
    t.tabIndex = on ? 0 : -1;
    $('#' + t.getAttribute('aria-controls')).hidden = !on;
  }
}

// La consola de CrowdSec: un puerto de esta máquina o una dirección completa.
export const consoleUrl = (v) => (/^\d+$/.test(v ?? '') ? `http://${location.hostname}:${v}/` : v);
export const NOT_ENFORCED = 'El router no confirma que esté aplicando los bloqueos. Quedan guardados y se aplicarán cuando vuelva a conectar.';

export const pending = (b) => (b?.zone === 'list' ? `Aún no hay confirmación de que se corte en ${b.entries.map((e) => e.name).join(' y ')}. Suele tardar un minuto.` : b?.zone ? `El router aún no ha confirmado el bloqueo de ${b.name}. Suele tardar un minuto.` : NOT_ENFORCED);

// La barra del navegador en el móvil acompaña al tema.
$('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--sea').trim() || '#0b2239');

// --- Menú de usuario de la cabecera ---
function userMenu(node) {
  const items = el('div', { class: 'menu paper', id: 'user-menu', hidden: true },
    el('a', { href: '/settings', 'aria-current': location.pathname === '/settings' && 'page' }, icon('settings'), t('menu.settings')),
    el('a', { href: '/manual', target: '_blank', rel: 'noopener' }, icon('book-open'), t('menu.manual'), el('span', { class: 'sr' }, t('menu.aria.new_tab'))),
    el('button', {
      type: 'button',
      onclick: async () => {
        try {
          await api('/logout', { method: 'POST', body: {} });
          location.href = '/login';
        } catch (e) {
          toastError(e);
        }
      },
    }, icon('log-out'), t('menu.logout')));
  const toggle = el('button', {
    type: 'button', class: 'gear', 'aria-label': t('menu.aria.toggle'), 'aria-expanded': 'false', 'aria-controls': 'user-menu', onclick: () => show(items.hidden),
  }, icon('settings'));
  const show = (on) => {
    items.hidden = !on;
    toggle.setAttribute('aria-expanded', on);
  };
  node.append(toggle, items);
  node.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !items.hidden) {
      show(false);
      toggle.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      show(true);
      const list = [...items.children];
      const at = list.indexOf(document.activeElement);
      list[(at + (e.key === 'ArrowDown' ? 1 : at < 0 ? 0 : -1) + list.length) % list.length].focus();
    }
  });
  node.addEventListener('focusout', (e) => e.relatedTarget && !node.contains(e.relatedTarget) && show(false));
  document.addEventListener('pointerdown', (e) => !node.contains(e.target) && show(false));
}
if ($('.user')) {
  userMenu($('.user'));
  import('./update.js').then((m) => m.begin()).catch(() => {}); // versiones nuevas
}
