// Ajustes, Entradas: la lista y la página de cada una, con sus datos, de dónde salen sus registros y qué corta en ella.
import { $, el, api, num, plural, ago, swap, choices, toast, toastError, confirmSheet, entryTag, entryMark, tabs, selectTab, icon, iconButton } from './common.js';
import { SOFTWARE, KINDS, COLORS, UNKNOWN, ICONS, FORMS, defaultIcon, ipOf } from './entries.js';
import { iconSelect } from './iconselect.js';
import { logsState, routerState, filterState } from './states.js';
import { saved, isDirty } from './dirty.js';
import { logsPanel, mountSteps } from './tune-panel.js';

let D = null; // entradas, registros y estado
let now = null; // la que se está viendo; sin id, una nueva
let onOrigin = () => {};
let onGate = () => {};
let onRouter = () => {};
const form = $('#entry-form');
const guard = $('#guard-form');
const F = form.elements;
const parts = [...document.querySelectorAll('#entry-tabs [role=tab]')];

form.elements.software.append(...Object.entries(KINDS).map(([k, label]) => el('optgroup', { label }, Object.entries(SOFTWARE).filter(([, s]) => s.kind === k).map(([id, s]) => el('option', { value: id }, s.name)))));
$('#entry-color').append(choices('color', 'Color', COLORS.map((c, i) => [String(i + 1), c]), '1'));
// El icono se ve ya con el color elegido.
const iconBox = iconSelect($('#entry-icon'), 'icon', 'Icono', Object.entries(ICONS).map(([id, name]) => ({ id, name, group: id === 'none' ? '' : FORMS.includes(id) ? 'Formas' : 'Dibujos', mark: () => entryMark({ icon: id }) })));
const HOW = { logs: 'La que dicen sus registros', here: 'La de la conexión de este servidor', name: 'La de un dominio que la sigue', no: 'No buscarla' };

const save = async (next, message) => {
  const { list } = await api('/settings/entries', { method: 'PUT', body: { list: next } });
  if (message) toast(message);
  await load();
  window.dispatchEvent(new Event('radar-entries')); // Ubicación y Avisos también las enseñan
  return list;
};
const slug = (name) => {
  const base = name.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'entrada';
  let id = base;
  for (let i = 2; id === 'nueva' || D.entries.some((e) => e.id === id); i++) id = base + i;
  return id;
};
const code = (text) => el('pre', { class: 'log', tabindex: 0 }, text);
// Lo que hay que poner en CrowdSec. Darle la carpeta es cosa de Docker; el resto lo hace Radar si comparte carpeta con él.
function recipe(software, folder) {
  const s = SOFTWARE[software];
  if (D.tune.on && s.collection) return [...mountSteps(folder), el('p', {}, 'Después, abre sus Registros en Radar y elige la carpeta.')];
  if (!s.collection) return [el('p', {}, 'Busca su colección en el ', el('a', { href: 'https://app.crowdsec.net/hub/collections', target: '_blank', rel: 'noreferrer' }, 'catálogo de CrowdSec'), '. Si no la tiene, CrowdSec no sabrá leer sus registros.')];
  return [
    el('p', {}, 'En compose.override.yml, junto a compose.yml, monta la carpeta de sus registros y escribe las colecciones que haya en COLLECTIONS, más la suya:'),
    code(`services:\n  crowdsec:\n    environment:\n      COLLECTIONS: "… ${s.collection}"\n    volumes:\n      - /ruta/de/sus/registros:/entradas/${folder}:ro`),
    el('p', {}, `Crea crowdsec/entradas/${folder}.yaml:`),
    code(`filenames:\n${[s.file, s.also].filter(Boolean).map((f) => `  - /entradas/${folder}/${f}`).join('\n')}\nforce_inotify: true\nlabels:\n  type: ${s.type}`),
    el('p', {}, 'Y recrea CrowdSec:'),
    code('docker compose up -d --no-deps crowdsec'),
  ];
}

// Nginx Proxy Manager escribe dos ficheros por sitio: se enseñan juntos, con el número que tiene el sitio en su panel.
const SITE = /^(.*\/)(?:proxy-host-(\d+)|(?:fallback|default)[\w-]*?)_(access|error)\.log$/;
export function grouped(list) {
  const out = new Map();
  for (const s of list) {
    const [, dir, site, kind] = SITE.exec(s.source ?? '') ?? [];
    const key = kind ? `${dir}${site ?? 'otros'}` : s.source;
    const g = out.get(key) ?? { name: kind ? (site ? `Sitio ${site}` : 'Visitas sin sitio') : s.source || 'Sin registro conocido', plain: !kind, path: kind && site ? `${dir}proxy-host-${site}_*.log` : null, sources: [], n: 0, last: null, read: 0, bad: 0, access: 0, error: 0, live: false };
    g.sources.push(s.source);
    g.n += s.n;
    if (s.last && (!g.last || s.last > g.last)) g.last = s.last;
    g.read += s.read ?? 0;
    g.bad += s.bad ?? 0;
    g.live ||= s.read != null;
    if (kind) g[kind] += s.read ?? 0;
    out.set(key, g);
  }
  return [...out.values()].sort((a, b) => a.plain - b.plain || a.name.localeCompare(b.name, 'es', { numeric: true }));
}
const seen = (g) => (g.n ? `${plural(g.n, 'detección', 'detecciones')}, la última ${ago(g.last)}` : 'Sin detecciones');
const readRow = (g, action) => el('li', {}, el('div', {},
  el(g.plain ? 'span' : 'b', { class: g.plain && 'path' }, g.name),
  g.path && el('small', { class: 'path' }, g.path),
  g.live && el('small', {}, g.plain ? `${plural(g.read, 'línea leída', 'líneas leídas')} desde que arrancó CrowdSec${g.bad ? `, ${num(g.bad)} sin interpretar` : ''}`
    : `Desde que arrancó CrowdSec: ${plural(g.access, 'visita', 'visitas')} y ${plural(g.error, 'línea de error', 'líneas de error')}`),
  el('small', {}, seen(g))), action);

const mine = (id) => D.all.filter((s) => s.entry === id);
const state = ([ok, text, sub]) => ({ mark: el('span', { class: `state${ok ? '' : ok === null ? ' none' : ' bad'}` }, text), sub });
const blocksOf = (e) => (e.id === D.main ? routerState(D.status) : e.id === D.gate ? filterState(D.status.door) : [null, 'Sin nada que corte', 'Aquí todavía no se corta a nadie']);
function logsOf(e) {
  const list = mine(e.id);
  const lines = list.reduce((n, s) => n + (s.read ?? 0), 0);
  if (e.id === D.main) return logsState(D.status);
  if (!D.logs) return [false, 'CrowdSec no responde', ''];
  return lines ? [true, 'CrowdSec los lee', `${plural(lines, 'línea leída', 'líneas leídas')} desde que arrancó`] : [null, 'Sin líneas nuevas', 'Es normal si nadie ha entrado desde que arrancó CrowdSec'];
}

function paintIndex() {
  swap($('#entry-list'), D.entries.map((e) => {
    const list = mine(e.id).filter((s) => s.n);
    const n = list.reduce((t, s) => t + s.n, 0);
    const [logs, blocks] = [logsOf(e), blocksOf(e)].map(state);
    const line = (name, part, s) => el('div', {}, el('dt', {}, el('a', { href: `#entrada=${e.id}/${part}`, 'data-key': `${e.id}${part}` }, name)), el('dd', {}, s.mark, s.sub && el('small', {}, s.sub)));
    return el('li', {},
      el('div', { class: 'entry-top' }, entryTag(e), el('small', {}, [SOFTWARE[e.software].name, e.network].filter(Boolean).join(', '))),
      el('dl', {}, line('Registros', 'registros', logs), line('Bloqueos', 'bloqueos', blocks),
        el('div', {}, el('dt', {}, 'Detecciones'), el('dd', {}, n ? num(n) : 'Ninguna', el('small', {}, n ? `La última ${ago(list[0].last)}` : 'Hasta ahora')))),
      el('div', { class: 'actions' },
        el('a', { class: 'button', href: `#entrada=${e.id}`, 'data-key': `edit${e.id}`, 'aria-label': `Configurar ${e.name}` }, 'Configurar'),
        e !== D.entries[0] && el('button', { type: 'button', class: 'plain', 'aria-label': `Mostrar primero ${e.name}`, onclick: () => save([e, ...D.entries.filter((x) => x !== e)], `${e.name} será lo primero que se vea.`).catch(toastError) }, 'Mostrar primero'),
        D.entries.length > 1 && iconButton('trash-2', `Quitar ${e.name}`, (ev) => drop(e, ev.currentTarget), { class: 'icon-button danger' })));
  }));
  const loose = grouped(mine(UNKNOWN.id));
  $('#entry-loose').hidden = !loose.length;
  swap($('#entry-sources'), loose.map((g) => readRow(g, g.sources[0] && el('button', { type: 'button', onclick: () => { from = g.sources; location.hash = 'entrada=nueva'; } }, 'Crear entrada'))));
}
let from = null; // los registros sueltos con los que empieza una entrada nueva
async function drop(e, button) {
  button.disabled = true;
  const before = D.entries;
  try {
    await save(before.filter((x) => x !== e));
    toast(`${e.name} ya no es una entrada. Sus detecciones se conservan.`, { action: 'Deshacer', run: () => save(before, 'Entrada recuperada.').catch(toastError) });
  } catch (err) {
    toastError(err);
    button.disabled = false;
  }
}

// --- Página de una entrada ---
let suggested = '';
const folder = () => (now.id && /^\/entradas\/([\w.-]+)\//.exec(now.match[0] ?? '')?.[1]) || slug(F.name.value || SOFTWARE[F.software.value].name);
function refresh() {
  const s = SOFTWARE[F.software.value];
  if (!now.id && !from && (F.match.value === suggested || !F.match.value)) F.match.value = suggested = [s.file, s.also].filter(Boolean).map((f) => `/entradas/${folder()}/${f}`).join('\n');
  swap($('#entry-steps'), recipe(F.software.value, folder()));
}
function paintIp() {
  $('#ip-name').hidden = F.how.value !== 'name';
  const o = now.id && D.own.find((x) => x.entry === now.id && x.how === F.how.value);
  $('#ip-now').textContent = F.how.value === 'no' ? 'No se añade ninguna a «Nunca bloquear».'
    : !o ? 'Se busca al guardar, y después cada cinco minutos. No se bloquea nunca.'
      : `${o.ips.length ? `Ahora es ${o.ips.join(', ')}${o.at ? `, comprobada ${ago(o.at)}` : ''}. No se bloquea nunca.` : 'Aún no se conoce.'}${o.error ? ` Último intento: ${o.error}.` : ''}`;
}
function fill() {
  $('#entry-error').textContent = '';
  suggested = '';
  F.name.value = now.name;
  F.software.value = now.software;
  F.network.value = now.network;
  F.color.value = String(now.color);
  iconBox.set(now.icon ?? defaultIcon(now.software), now.color);
  F.notes.value = now.notes ?? '';
  const main = now.id === D.main;
  F.how.replaceChildren(...Object.entries(HOW).filter(([k]) => k !== 'logs' || main).map(([k, text]) => new Option(text, k)));
  const from = ipOf(now, now.id ? D.entries : [...D.entries, now]);
  F.how.value = from.how;
  F.host.value = from.name;
  paintIp();
  F.match.value = now.match.join('\n');
  $('#entry-recipe').hidden = now.id === D.main;
  refresh();
  saved(form);
}
function paintPage() {
  paintIp();
  const isNew = !now.id;
  swap($('#entry-title'), isNew ? 'Nueva entrada' : entryTag(now));
  $('#entry-tabs').hidden = isNew;
  if (isNew) return;
  $('#logs-main').hidden = now.id !== D.main;
  $('#logs-form').hidden = now.id === D.main;
  const list = grouped(mine(now.id));
  swap($('#entry-read'), list.length ? list.map((g) => readRow(g)) : el('li', { class: 'empty' }, 'CrowdSec aún no ha leído ningún registro de esta entrada.'));
  $('#entry-read-note').hidden = now.software !== 'npm';
  $('#entry-read-note').textContent = 'El número es el del sitio en Nginx Proxy Manager. Un sitio borrado deja sus ficheros vacíos y no aparece aquí. Los de errores solo aportan algo si proteges un sitio con contraseña (Access List): ahí quedan las contraseñas falladas. Las copias antiguas, terminadas en .gz, no se leen y las borra el propio proxy.';
  $('#guard-gate').hidden = now.id !== D.gate;
  $('#guard-router').hidden = now.id !== D.main;
  const cut = state(blocksOf(now));
  swap($('#guard-state'), el('li', {}, el('div', {}, el('b', {}, now.id === D.main ? 'Quién corta: el cortafuegos del router' : now.id === D.gate ? 'Quién corta: el filtro del proxy' : 'Quién corta: nada'), el('small', {}, now.id === D.main || now.id === D.gate ? cut.sub : `Radar aún no sabe cortar en ${SOFTWARE[now.software].name}. Si ya hay otra entrada con Nginx Proxy Manager, el filtro es el suyo.`)), cut.mark));
  $('#guard-help').textContent = now.id === D.main ? 'Sus detecciones cuentan para bloquear de forma automática.' : 'Actívalo cuando algo corte aquí de verdad. Hasta entonces, sus detecciones se ven pero no bloquean a nadie de forma automática.';
  if (!isDirty(guard)) {
    guard.elements.guard.checked = now.guard;
    saved(guard);
  }
}
form.addEventListener('input', (e) => e.target !== F.match && refresh());
form.addEventListener('change', (e) => {
  if (e.target === F.how) paintIp();
  if (e.target.name === 'color') iconBox.tint(F.color.value);
});
form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const msg = $('#entry-error');
  const match = F.match.value.split('\n').map((x) => x.trim()).filter(Boolean);
  const name = F.name.value.trim();
  const bad = !name ? [F.name, 'Ponle un nombre.'] : !match.length ? [F.match, 'Escribe de qué registro sale.']
    : F.how.value === 'name' && !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/i.test(F.host.value.trim()) ? [F.host, 'Escribe un dominio, como casa.ejemplo.net.'] : null;
  for (const f of [F.name, F.match, F.host]) f.toggleAttribute('aria-invalid', false);
  msg.textContent = bad?.[1] ?? '';
  if (bad) {
    bad[0].setAttribute('aria-invalid', 'true');
    return bad[0].focus();
  }
  const go = $('button.primary', form);
  go.disabled = true;
  const isNew = !now.id;
  const next = { ...now, id: now.id ?? slug(name), name, software: F.software.value, network: F.network.value.trim(), color: +F.color.value, icon: F.icon.value, notes: F.notes.value.trim(), ip: { how: F.how.value, name: F.how.value === 'name' ? F.host.value.trim() : '' }, match };
  try {
    await save(isNew ? [...D.entries, next] : D.entries.map((x) => (x.id === now.id ? next : x)), 'Entrada guardada.');
    saved(form);
    from = null;
    if (isNew) location.hash = 'entradas';
    else {
      now = D.entries.find((e) => e.id === next.id) ?? now;
      paintPage();
    }
  } catch (err) {
    msg.textContent = err.message;
  } finally {
    go.disabled = false;
  }
});
guard.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const on = guard.elements.guard.checked;
  try {
    if (on && !blocksOf(now)[0] && !(await confirmSheet(`¿Usar ${now.name} en el bloqueo automático?`, 'Ahora mismo no consta que algo corte ahí. Radar bloquearía a quien ataque por esa entrada, pero podría seguir entrando por ella.', 'Usarla igualmente'))) return;
    await save(D.entries.map((x) => (x.id === now.id ? { ...x, guard: on } : x)), on ? `Las detecciones de ${now.name} cuentan para el bloqueo automático.` : `Las detecciones de ${now.name} ya no bloquean a nadie de forma automática.`);
    now = D.entries.find((e) => e.id === now.id) ?? now;
    saved(guard);
    paintPage();
  } catch (err) {
    toastError(err);
  }
});

async function load() {
  const [d, status, tune] = await Promise.all([api('/entries?detail=1'), api('/status'), api('/tune')]);
  const read = new Map((d.logs ?? []).map((l) => [l.source, l]));
  // Los que CrowdSec lee ahora, con o sin detecciones, y los que solo quedan en el historial.
  const all = [...d.sources.map((s) => ({ ...s, ...read.get(s.source) })), ...[...read.values()].filter((l) => !d.sources.some((s) => s.source === l.source)).map((l) => ({ ...l, n: 0, last: null }))];
  D = { ...d, status, all, tune };
  paintIndex();
}
const show = (part) => {
  const tab = parts.find((t) => t.id === `tab-e-${part}`) ?? parts[0];
  selectTab(parts, tab);
  if (now.id && tab.id === 'tab-e-registros' && now.id === D.main) onOrigin();
  if (now.id && tab.id === 'tab-e-registros' && now.id !== D.main) logsPanel(now, reread);
  if (now.id && tab.id === 'tab-e-bloqueos' && now.id === D.gate) onGate();
  if (now.id && tab.id === 'tab-e-bloqueos' && now.id === D.main) onRouter();
};
tabs(parts, (t) => (location.hash = `entrada=${now.id}/${t.id.slice(6)}`));

// Al cambiar lo que lee CrowdSec puede cambiar también qué registros son de la entrada.
async function reread() {
  await load();
  now = D.entries.find((e) => e.id === now.id) ?? now;
  if (!isDirty(form)) fill();
  paintPage();
}
let turn = 0;
// Sin entrada, la lista; con ella, su página. «nueva» es una por crear.
export async function entriesPanel({ entry, part } = {}) {
  const mineTurn = ++turn;
  try {
    await load();
    if (mineTurn !== turn) return;
    const e = entry === 'nueva' ? null : D.entries.find((x) => x.id === entry);
    const page = entry === 'nueva' || !!e;
    if (page && now && (now.id ?? 'nueva') !== entry && isDirty(form) && !(await confirmSheet(`¿Dejar ${now.name || 'la entrada nueva'} sin guardar?`, 'Has cambiado sus datos y no los has guardado.', 'Descartar los cambios'))) {
      location.hash = `entrada=${now.id ?? 'nueva'}`;
      return;
    }
    $('#entry-index').hidden = page;
    $('#entry-page').hidden = !page;
    if (!page) return void (from = null); // lo que se iba a añadir se ha dejado
    const same = now && (now.id ?? 'nueva') === entry;
    const fresh = e ?? { name: '', software: 'npm', network: '', color: [1, 2, 3].find((c) => !D.entries.some((x) => x.color === c)) ?? 1, match: from ?? [], guard: false };
    const keep = same && isDirty(form) && (!from || from === now.match);
    if (!same) saved(guard);
    now = fresh;
    if (!keep) fill();
    paintPage();
    show(part);
    if (!same) $('#entry-title').focus({ preventScroll: true });
  } catch (err) {
    toastError(err);
  }
}
export const wire = (origin, gate, router) => ([onOrigin, onGate, onRouter] = [origin, gate, router]);
