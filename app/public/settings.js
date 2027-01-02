import { $, el, t, api, num, durationName, STEPS, plural, ago, shortDate, swap, choices, toast, toastError, sheet, confirmSheet, withPassword, tabs, selectTab, entryTag, DURATIONS, consoleUrl, icon, iconButton } from './common.js';
import { COMPONENTS, SOURCE } from './components.js';
import { worldMap, dotIcon } from './map.js';
import { COLORS, THEMES, DERIVED, ownColors, variables } from './themes.js';
import { parseCoords } from './coords.js';
import { CHANGELOG } from './changelog.js';
import { entriesPanel, wire } from './entries-panel.js';
import { gatePanel } from './gate-panel.js';
import { watch, instant, saved, review, isDirty } from './dirty.js';
import { logsState, routerState, filterState, copiesState } from './states.js';
import { helpButton } from './help.js';
import { detectionPanel, keepPanel } from './tune-panel.js';
import { geoPanel } from './geo-panel.js';
import { versionPanel } from './version-panel.js';
import { backupPanel } from './backup-panel.js';
import { feedsPanel } from './feeds-panel.js';
import { containersRow, takeContainers, rescue } from './containers.js';

const root = document.documentElement;
const S = await api('/settings').catch(async (e) => {
  await rescue(e);
  return new Promise(() => {}); // de aquí no se pasa
});

// Envía un formulario sin dobles envíos y devuelve el foco al botón.
const onSubmit = (form, fn) => $(form).addEventListener('submit', async (e) => {
  e.preventDefault();
  const b = $('button.primary, button:not([type])', e.target);
  b.disabled = true;
  try {
    // Quien no llega a guardar devuelve false.
    if ((await fn(new FormData(e.target), e.target)) !== false) saved(e.target);
  } catch (err) {
    toastError(err);
  } finally {
    b.disabled = false;
  }
});
const put = (section, body) => api('/settings/' + section, { method: 'PUT', body });

// --- Pestañas: flechas para moverse y dirección propia (#tema) ---
const groups = [...document.querySelectorAll('#tabs [role=tab]')];
const inside = new Map(groups.map((g) => [g, [...document.querySelectorAll(`#${g.getAttribute('aria-controls')} > .sub [role=tab]`)]]));
const BEFORE = { perfil: 'cuenta', datos: 'retencion', guardado: 'retencion' }; // direcciones de versiones anteriores
const onOpen = {};
let shownTab = null;
// Cada grupo recuerda su último apartado. Abrir un apartado abre también su grupo.
function open(id) {
  // Una entrada tiene su propia página: #entrada=nas/bloqueos. Puerta y Origen eran apartados sueltos.
  const [, entry, part] = /^entrada=([a-z0-9]{1,16})(?:\/([a-z]+))?$/.exec(id) ?? { puerta: [0, S.gate, 'bloqueos'], origen: [0, S.main, 'registros'] }[id] ?? [];
  const chosen = document.getElementById(`tab-${entry !== undefined ? 'entradas' : BEFORE[id] ?? id}`) ?? groups[0];
  const group = groups.find((g) => g === chosen || inside.get(g).includes(chosen)) ?? groups[0];
  const list = inside.get(group);
  selectTab(groups, group);
  const leaf = list.includes(chosen) ? chosen : list.find((t) => t.getAttribute('aria-selected') === 'true') ?? list[0] ?? group;
  if (list.length) selectTab(list, leaf);
  for (const t of [group, leaf]) t.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  shownTab = leaf.id.slice(4);
  onOpen[shownTab]?.({ entry, part });
}
const go = (t) => {
  const id = t.id.slice(4); // distinto del id del panel: así el navegador no baja la página
  if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
  open(id);
};
for (const list of [groups, ...inside.values()]) tabs(list, go);
window.addEventListener('hashchange', () => open(location.hash.slice(1)));

onOpen.entradas = entriesPanel;
onOpen.listas = feedsPanel;

// --- Perfil ---
const pw = $('#password-form');
const pwFail = (text, field) => {
  $('#pw-error').textContent = text;
  pw.elements[field]?.setAttribute('aria-invalid', 'true');
  pw.elements[field]?.focus();
};
onSubmit('#password-form', async (f) => {
  $('#pw-error').textContent = '';
  for (const i of pw.querySelectorAll('[aria-invalid]')) i.removeAttribute('aria-invalid');
  if (f.get('next') !== f.get('again')) return pwFail('Las dos contraseñas nuevas no coinciden.', 'again');
  const j = await api('/password', { method: 'POST', body: { current: f.get('current'), next: f.get('next') } }).catch((e) => pwFail(e.message, e.field));
  if (!j) return;
  pw.reset();
  $('#pw-show').dispatchEvent(new Event('change'));
  toast(j.closed ? 'Contraseña cambiada. Las demás sesiones se han cerrado.' : 'Contraseña cambiada.');
  $('#pw-changed').textContent = 'Cambiada hace unos segundos.';
  S.sessions = S.sessions.filter((s) => s.current);
  paintSessions();
});
$('#pw-show').addEventListener('change', () => {
  for (const n of ['current', 'next', 'again']) pw.elements[n].type = $('#pw-show').checked ? 'text' : 'password';
});
$('#pw-changed').textContent = S.passwordChanged ? `Cambiada por última vez el ${shortDate(S.passwordChanged)}.` : 'Sigues con la contraseña inicial.';

function device(ua = '') {
  const find = (list) => list.find(([re]) => re.test(ua))?.[1];
  const browser = find([[/Edg\//, 'Edge'], [/OPR\//, 'Opera'], [/Firefox\//, 'Firefox'], [/Chrome\//, 'Chrome'], [/Safari\//, 'Safari']]);
  const os = find([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS/, 'Mac'], [/Linux/, 'Linux']]);
  return browser ? `${browser}${os ? ` en ${os}` : ''}` : 'Otro programa';
}
async function closeSessions(body, keep) {
  try {
    await api('/sessions', { method: 'DELETE', body });
    S.sessions = S.sessions.filter(keep);
    paintSessions();
    toast(body.others ? 'Las demás sesiones se han cerrado.' : 'Sesión cerrada.');
  } catch (e) {
    toastError(e);
  }
}
function paintSessions() {
  swap($('#sessions'), S.sessions.map((s) => el('li', {},
    el('div', {}, el('b', {}, device(s.agent)), el('small', {}, s.current ? `Esta sesión, desde el ${shortDate(s.created)}` : `Usada ${ago(s.seen)}, abierta el ${shortDate(s.created)}`)),
    !s.current && el('button', { type: 'button', 'aria-label': `Cerrar la sesión de ${device(s.agent)}`, onclick: () => closeSessions({ id: s.id }, (x) => x !== s) }, 'Cerrar'))));
  $('#close-others').hidden = S.sessions.length < 2;
}
$('#close-others').addEventListener('click', () => closeSessions({ others: true }, (s) => s.current));
paintSessions();

// --- Tema: la vista previa cambia toda la página, pero no se aplica al resto hasta guardar ---
let id = S.theme.id;
const own = structuredClone(S.theme.colors); // cada tema recuerda sus colores propios
let map = null;
const thumb = (c) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 64 44');
  s.setAttribute('width', 64);
  s.setAttribute('height', 44);
  s.setAttribute('aria-hidden', 'true');
  const add = (tag, a) => {
    const n = document.createElementNS(s.namespaceURI, tag);
    for (const [k, v] of Object.entries(a)) n.setAttribute(k, v);
    s.append(n);
  };
  add('rect', { width: 64, height: 44, fill: c['--sea'] });
  add('rect', { y: 32, width: 64, height: 12, fill: c['--land'] });
  add('rect', { x: 6, y: 8, width: 22, height: 5, rx: 2, fill: c['--ink'] });
  add('rect', { x: 6, y: 18, width: 14, height: 4, rx: 2, fill: c['--link'] });
  add('circle', { cx: 47, cy: 18, r: 7, fill: c['--signal'] });
  return s;
};
$('#themes').append(...Object.entries(THEMES).map(([key, t]) => el('label', { class: 'pick' },
  el('input', { type: 'radio', name: 'theme', value: key, checked: key === id, onchange: () => { id = key; paintTheme(true); } }),
  thumb(t.colors), el('span', { class: 'mark' }, icon('check')), el('b', {}, t.name), el('small', {}, t.note))));
const inputs = COLORS.map(([v, name]) => {
  const code = el('code', {});
  const input = el('input', { type: 'color', id: 'color' + v, oninput: () => { own[id] = ownColors(id, { ...own[id], [v]: input.value }); paintTheme(); } });
  $('#colors').append(el('label', { class: 'swatch' }, input, el('span', {}, name), code));
  return { v, input, code };
});
const light = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a, b) => {
  const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
function paintTheme(changed = false) {
  if (changed) {
    const link = $('#theme');
    link.addEventListener('load', () => map?.recolor(), { once: true });
    link.href = `/theme.css?id=${id}`;
  }
  const now = variables(id, own[id]);
  for (const k of [...COLORS.map(([v]) => v), ...Object.keys(DERIVED)]) now[k] ? root.style.setProperty(k, now[k]) : root.style.removeProperty(k);
  for (const { v, input, code } of inputs) code.textContent = input.value = now[v];
  $('#reset').disabled = !Object.keys(own[id]).length;
  const worst = (v) => Math.min(contrast(now[v], now['--sea']), contrast(now[v], now['--shelf']));
  $('#contrast').textContent = [
    worst('--ink') < 4.5 && 'El texto se leerá mal sobre ese fondo.',
    worst('--link') < 4.5 && 'Los enlaces se leerán mal sobre ese fondo.',
    Math.min(worst('--signal'), contrast(now['--signal'], now['--land'])) < 2.8 && 'Los intentos casi no se distinguirán en el mapa.',
  ].filter(Boolean).join(' ');
  map?.recolor();
}
$('#reset').addEventListener('click', () => {
  own[id] = {};
  paintTheme();
  review($('#theme-form'));
  $('#themes :checked').focus();
});
onSubmit('#theme-form', async () => {
  await put('theme', { id, colors: own });
  toast('Tema guardado. Se aplica en todos tus dispositivos.');
});
onOpen.tema = () => {
  if (map) return;
  map = worldMap($('#map'), { still: true });
  for (const [lat, lon, n, blocked] of [[52, 5, 900], [39, -98, 60], [23, 113, 30], [-23, -46, 6, true]]) {
    L.marker([lat, lon], { icon: dotIcon(n, { blocked }), interactive: false, keyboard: false }).addTo(map);
  }
};
paintTheme();

// --- Ubicación: una para todas las entradas o una por entrada ---
let street = null;
let pin = null;
const placeForm = $('#place-form');
const { coords, draft } = placeForm.elements;
const shown = (p) => `${p.lat}, ${p.lon}`;
const fail = (field, box, text) => {
  $(box).textContent = text;
  field.toggleAttribute('aria-invalid', !!text);
  if (text) {
    field.setAttribute('aria-invalid', 'true');
    field.focus();
  }
};
let P = structuredClone(S.place); // lo que se está cambiando: se guarda todo junto
let spot = S.main ?? S.entries.list[0]?.id;
const several = () => S.entries.list.length > 1;
const one = () => P.mode === 'one';
const fixedAt = () => (one() ? (P.lat != null ? P : null) : P.own[spot] ?? null);
// La IP pública solo se conoce por el router: vale para su entrada, o para todas si comparten sitio.
const guess = () => (one() || spot === S.main ? S.detected : null);
const spotName = () => S.entries.list.find((e) => e.id === spot)?.name ?? 'tu red';
function setSpot(p) {
  const v = p && { lat: p.lat, lon: p.lon };
  if (one()) Object.assign(P, v ?? { lat: null, lon: null });
  else if (v) P.own[spot] = v;
  else delete P.own[spot];
}
function paintPlace() {
  const [at, near] = [fixedAt(), guess()];
  const who = several() ? (one() ? 'Todas las entradas' : spotName()) : 'Tu red';
  $('#place-entry').hidden = !several() || one();
  $('#place-now').textContent = at ? `${who}: en el punto que has elegido. Ahí llegan sus trayectorias.`
    : near ? `${who}: cerca de ${near.city ?? 'tu población'}, según tu IP pública. Suele desviarse varios kilómetros.`
      : one() || spot === S.main ? 'Aún no se conoce: aparecerá con el próximo intento de acceso.' : `${who} no tiene ubicación: su mapa enseña los ataques, pero no las trayectorias.`;
  $('#place-auto').hidden = !at;
  $('#place-auto').textContent = one() || spot === S.main ? 'Usar la automática' : 'Quitar la ubicación';
  draft.value = JSON.stringify(P);
  review(placeForm);
}
// Al cambiar de entrada o de modo, el campo y el mapa pasan a enseñar lo suyo.
function showSpot() {
  const [at, near] = [fixedAt(), guess()];
  coords.value = at ? shown(at) : '';
  fail(coords, '#coords-error', '');
  if (at ?? near) point(at ?? near, { zoom: at ? 17 : 12, write: false });
  else if (street?.hasLayer(pin)) pin.remove();
  paintPlace();
}
function buildPlace() {
  if (!S.entries.list.some((e) => e.id === spot)) spot = S.main ?? S.entries.list[0]?.id;
  $('#place-mode').replaceChildren(several() ? choices('mode', 'Ubicación', [['one', 'La misma para todas'], ['each', 'Una por entrada']], P.mode) : '');
  $('#place-entry').replaceChildren(several() ? choices('spot', 'Entrada', S.entries.list.map((e) => [e.id, e.name]), spot) : '');
}
buildPlace();
$('#place-mode').addEventListener('change', (e) => {
  // Se parte de lo que ya había, para no dejar ninguna entrada sin sitio al cambiar.
  if (e.target.value === 'each' && P.lat != null) for (const x of S.entries.list) P.own[x.id] ??= { lat: P.lat, lon: P.lon };
  if (e.target.value === 'one' && P.lat == null && P.own[S.main]) Object.assign(P, P.own[S.main]);
  P.mode = e.target.value;
  showSpot();
});
$('#place-entry').addEventListener('change', (e) => {
  spot = e.target.value;
  showSpot();
});
// Mueve la marca; con zoom o encuadre, también la vista.
function point(p, { box, zoom, write = true } = {}) {
  if (write) {
    coords.value = shown(p);
    fail(coords, '#coords-error', '');
    setSpot(p);
    paintPlace();
  }
  if (!street) return;
  pin.setLatLng([p.lat, p.lon]);
  if (!street.hasLayer(pin)) pin.addTo(street);
  if (box?.length === 4 && box.every(Number.isFinite)) street.fitBounds([[box[0], box[2]], [box[1], box[3]]], { maxZoom: 18, animate: false });
  else if (zoom) street.setView([p.lat, p.lon], zoom, { animate: false });
}
onOpen.ubicacion = () => {
  if (street) return street.invalidateSize();
  street = L.map('street', { zoomControl: false, maxZoom: 19, minZoom: 2, worldCopyJump: true }).setView([40, -3.7], 5);
  L.control.zoom({ zoomInTitle: 'Acercar', zoomOutTitle: 'Alejar' }).addTo(street);
  street.attributionControl.setPrefix(false);
  // OpenStreetMap exige saber qué web pide las imágenes; solo recibe la dirección de Radar, no la página.
  const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, referrerPolicy: 'origin', attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">Colaboradores de OpenStreetMap</a>',
  }).addTo(street);
  tiles.once('tileerror', () => toastError(new Error('No se ha podido cargar el mapa de calles. Puedes escribir las coordenadas a mano.')));
  pin = L.marker([0, 0], { icon: L.divIcon({ className: 'pin', html: el('i'), iconSize: [44, 44], iconAnchor: [22, 40] }), draggable: true, autoPan: true, keyboard: false, alt: 'Ubicación de la entrada' });
  const take = (ll) => point(parseCoords(`${ll.lat.toFixed(6)}, ${L.Util.wrapNum(ll.lng, [-180, 180], true).toFixed(6)}`));
  pin.on('dragend', () => take(pin.getLatLng()));
  street.on('click', (e) => take(e.latlng));
  // Lo automático es una zona, no un sitio: se enseña de lejos.
  showSpot();
};
onSubmit('#find-form', async (f) => {
  const field = $('#find-form').elements.q;
  fail(field, '#find-error', '');
  $('#found').replaceChildren();
  try {
    const list = await api('/geocode', { method: 'POST', body: { q: f.get('q') } });
    if (!list.length) return fail(field, '#find-error', 'No aparece ese sitio. Prueba sin el piso ni el código postal.');
    const choose = (r) => point(r, { box: r.box });
    if (list.length > 1) $('#found').append(...list.map((r) => el('li', {}, el('span', {}, r.name), el('button', { type: 'button', 'aria-label': `Ver ${r.name}`, onclick: () => choose(r) }, 'Ver'))));
    choose(list[0]);
    toast(list.length > 1 ? 'Hay varios resultados. El mapa enseña el primero.' : 'Encontrado. Ajusta la marca y guarda.');
  } catch (e) {
    fail(field, '#find-error', e.message);
  }
});
// Quién busca las direcciones. El servicio de OpenStreetMap es de voluntarios, y hay quien prefiere el suyo o ninguno.
const finder = $('#finder-form');
$('#finder-mode').append(choices('mode', 'Quién las busca', [['osm', 'OpenStreetMap'], ['own', 'Otro servidor'], ['off', 'Nadie']], S.finder.mode));
finder.elements.at.value = S.finder.at;
const finderOwn = () => ($('#finder-own').hidden = new FormData(finder).get('mode') !== 'own');
function paintFinder() {
  const { mode } = S.finder;
  $('#find-box').hidden = mode === 'off';
  $('#find-off').hidden = mode !== 'off';
  $('#find-who').textContent = `La busca ${mode === 'own' ? new URL(S.finder.at).host : 'OpenStreetMap'}, que recibe lo que escribas.`;
  finderOwn();
}
paintFinder();
finder.addEventListener('change', finderOwn);
onSubmit('#finder-form', async (f) => {
  const { at } = finder.elements;
  const body = { mode: f.get('mode'), at: f.get('at').trim() };
  fail(at, '#finder-error', '');
  try {
    const next = await withPassword('Cambiar el buscador de direcciones', 'Radar enviará a ese servidor las direcciones que busques.', (current) => put('finder', { ...body, current }));
    if (!next) return false;
    S.finder = next;
  } catch (e) {
    if (e.field !== 'at') throw e;
    fail(at, '#finder-error', e.message);
    return false;
  }
  paintFinder();
  toast('Guardado.');
});
coords.addEventListener('change', () => {
  const p = parseCoords(coords.value);
  if (!p && coords.value.trim()) return;
  fail(coords, '#coords-error', '');
  setSpot(p);
  paintPlace();
  if (p) point(p, { zoom: Math.max(street?.getZoom() ?? 0, 16), write: false });
});
onSubmit('#place-form', async () => {
  const p = parseCoords(coords.value);
  if (!p && coords.value.trim()) {
    fail(coords, '#coords-error', 'No son unas coordenadas válidas. Escribe latitud y longitud separadas por una coma.');
    return false;
  }
  setSpot(p);
  S.place = await put('place', P);
  P = structuredClone(S.place);
  showSpot();
  toast('Ubicación guardada.');
});
$('#place-auto').addEventListener('click', () => {
  setSpot(null);
  showSpot();
  coords.focus();
});
showSpot();

// --- Avisos ---
const alerts = $('#alerts-form');
const signal = (e) => (S.beats.includes(e.id) ? (e.id === S.main ? 'Su router avisa cada 5 minutos.' : 'Su filtro responde cada pocos segundos.')
  : e.id === S.gate ? 'Hace falta instalar antes su filtro, en Bloqueos.' : 'No envía ninguna señal continua que se pueda vigilar.');
function buildWatched() {
  const watched = S.alerts.silent.entries ?? [S.main];
  $('#silent-entries').replaceChildren(el('fieldset', { class: 'watched' }, el('legend', {}, 'Qué entradas vigilar'), S.entries.list.map((e) => el('label', { class: 'pick-entry' },
  el('input', { type: 'checkbox', name: 'watch', value: e.id, checked: S.beats.includes(e.id) && watched.includes(e.id), disabled: !S.beats.includes(e.id) }), entryTag(e), el('small', {}, signal(e))))));
  const mainName = S.entries.list.find((e) => e.id === S.main)?.name;
  $('#exposure-help').textContent = `Cuando el router empieza a aceptar conexiones de Internet en un puerto que antes estaba cerrado.${several() && mainName ? ` Solo en ${mainName}, la única cuyo router informa de sus puertos.` : ''}`;
}
buildWatched();
// Al añadir, quitar o cambiar una entrada, esta página ya la enseña bien en Ubicación y en Avisos, sin recargarla.
window.addEventListener('radar-entries', async () => {
  const now = await api('/settings').catch(() => null);
  if (!now) return;
  const { entries, main, gate, beats, place } = now;
  Object.assign(S, { entries, main, gate, beats, place });
  const [placeDirty, alertsDirty] = [isDirty(placeForm), isDirty(alerts)];
  if (!placeDirty) P = structuredClone(place);
  buildPlace();
  showSpot();
  buildWatched();
  if (!placeDirty) saved(placeForm);
  if (!alertsDirty) saved(alerts);
});
$('#n-silent').append(choices('minutes', 'Esperar antes de avisar', [['15', '15 min'], ['30', '30 min'], ['60', '1 hora']], String(S.alerts.silent.minutes)));
$('#n-lists').append(choices('days', 'Avisar cuando pasen', [['3', '3 días'], ['7', '1 semana'], ['30', '1 mes']], String(S.alerts.lists.days)));
$('#n-peak').append(choices('factor', 'Avisar a partir de', [['3', '3 veces lo normal'], ['5', '5 veces'], ['10', '10 veces']], String(S.alerts.peak.factor)));
for (const n of ['silent', 'peak', 'exposure', 'lists', 'backup', 'version', 'weekly']) alerts.elements[n].checked = S.alerts[n].on;
instant(alerts, async () => {
  const f = new FormData(alerts);
  if (f.has('silent') && !f.getAll('watch').length) throw new Error('Elige al menos una entrada que vigilar, o apaga ese aviso.');
  S.alerts = await put('alerts', { silent: { on: f.has('silent'), minutes: +f.get('minutes'), entries: f.getAll('watch') }, peak: { on: f.has('peak'), factor: +f.get('factor') }, weekly: { on: f.has('weekly') }, exposure: { on: f.has('exposure') }, lists: { on: f.has('lists'), days: +f.get('days') }, version: { on: f.has('version') }, backup: { on: f.has('backup') } });
});
let tg = null;
async function telegram() {
  tg = await api('/telegram').catch((e) => ({ ok: false, error: e.message }));
  $('#telegram').textContent = tg.ok ? `Conectado. Los avisos llegan a ${tg.chat} desde ${tg.bot}.` : tg.none ? tg.error : `Sin conexión. ${tg.error}`;
  $('#telegram').className = tg.ok || tg.none ? '' : 'error';
  $('#test').disabled = !tg.ok;
  $('#alerts-mute').hidden = tg.ok;
  $('#alerts-mute-text').textContent = tg.none ? 'Estos avisos aún no llegan a ningún sitio: falta conectar Telegram.' : 'Estos avisos no están llegando: Telegram no responde.';
}
$('#alerts-mute-go').addEventListener('click', () => {
  $('#tg-setup').open = true;
  $('#tg-setup summary').scrollIntoView({ block: 'center' });
  bot.elements.token.focus({ preventScroll: true });
});
$('#test').addEventListener('click', async () => {
  $('#test').disabled = true;
  try {
    await api('/telegram/test', { method: 'POST', body: {} });
    toast('Mensaje enviado. Míralo en Telegram.');
  } catch (e) {
    toastError(e);
  }
  $('#test').disabled = false;
});
onOpen.avisos = async () => {
  if (!tg?.ok) telegram();
  if (bot.dataset.ready || !(await loadSetup())) return;
  bot.dataset.ready = '1';
  paintBot(setup.telegram);
};

// --- Nombres de puertos ---
const portsForm = $('#ports-form');
const portLines = (l) => l.map((p) => `${p.port} ${p.name}`).join('\n');
portsForm.elements.names.value = portLines(S.ports);
onSubmit('#ports-form', async (f) => {
  const field = portsForm.elements.names;
  fail(field, '#ports-error', '');
  const lines = f.get('names').split('\n').map((x) => x.trim()).filter(Boolean);
  const list = lines.map((x) => /^(\d{1,5})[\s:=]+(.{1,30})$/.exec(x)).map((m) => m && +m[1] > 0 && +m[1] < 65536 && { port: +m[1], name: m[2] });
  const bad = list.findIndex((x) => !x);
  if (bad >= 0) {
    fail(field, '#ports-error', `No se entiende «${lines[bad].slice(0, 40)}». Escribe el número del puerto, un espacio y su nombre, de hasta 30 letras.`);
    return false;
  }
  S.ports = (await put('ports', { list })).list;
  field.value = portLines(S.ports);
  toast('Nombres guardados. Se verán en todas las páginas.');
});

// --- General: zona horaria y nombres para entrar ---
const system = $('#system-form');
const consoleForm = $('#console-form');
function paintSystem() {
  const { using, console: c, hosts } = S.system;
  const e = system.elements;
  const zones = [...new Set(['UTC', using, ...Intl.supportedValuesOf('timeZone')])].sort();
  e.zone.replaceChildren(...zones.map((z) => el('option', { value: z, selected: z === using }, z.replaceAll('_', ' '))));
  e.hosts.value = hosts.join('\n');
  if (isDirty(consoleForm)) return; // lo que se esté cambiando ahí no se pisa
  const { console: on, at } = consoleForm.elements;
  on.checked = c.on;
  at.value = c.at;
  at.disabled = !c.on;
}
paintSystem();
system.addEventListener('submit', (ev) => {
  ev.preventDefault();
  attempt(system, (f) => `#${f}-error`, '#zone-error', async (f) => {
    const before = S.system.using;
    await put('system', { zone: f.zone, hosts: f.hosts.split('\n').map((x) => x.trim()).filter(Boolean) });
    S.system = (await api('/settings')).system;
    paintSystem();
    saved(system);
    if (S.system.using === before) return toast('Guardado.');
    // Las horas de esta página ya están escritas con la zona anterior.
    toast('Zona horaria guardada.', { action: 'Ver la página con ella', run: () => location.reload() });
  });
});

// --- CrowdSec: la conexión y el enlace a su consola ---
consoleForm.elements.console.addEventListener('change', (e) => (consoleForm.elements.at.disabled = !e.target.checked));
onSubmit('#console-form', async () => {
  const e = consoleForm.elements;
  fail(e.at, '#at-error', '');
  const at = e.at.value.trim();
  if (e.console.checked && !/^(\d{1,5}|https?:\/\/[^\s"'<>]+)$/.test(at)) {
    fail(e.at, '#at-error', 'Escribe un puerto, como 8121, o una dirección que empiece por http:// o https://.');
    return false;
  }
  await put('system', { console: { on: e.console.checked, at: e.console.checked ? at : S.system.console.at } });
  S.system = (await api('/settings')).system;
  toast('Guardado.');
});
const lapi = $('#lapi-form');
const lapiError = (f) => `#lapi-${f}-error`;
function paintLapi() {
  const c = setup.crowdsec;
  for (const k of ['url', 'login', 'metrics']) lapi.elements[k].value = c[k];
  lapi.elements.password.value = '';
  $('#lapi-password-help').textContent = c.hasPassword ? 'Déjala vacía para seguir con la guardada.' : 'La que pusiste al dar de alta a Radar en CrowdSec.';
  if (!c.hasPassword) $('#lapi-new').open = true;
  saved(lapi);
}
async function paintLapiNow() {
  const c = setup.crowdsec;
  const row = (name, value, sub) => el('li', {}, el('div', {}, el('b', {}, name), sub && el('small', {}, sub)), el('span', {}, value));
  const rows = [row('Dirección', c.url.replace(/^https?:\/\//, ''), `Usuario ${c.login}`)];
  swap($('#lapi-now'), rows);
  try {
    const n = await api('/setup/crowdsec');
    swap($('#lapi-now'), rows, row('Conexión', 'Correcta', n.version ? `CrowdSec ${n.version}` : null), row('Métricas', n.metrics ? 'Disponibles' : 'No se encuentran', !n.metrics && 'Radar no sabrá qué registros lee CrowdSec'));
  } catch (e) {
    $('#lapi-now').append(el('li', { class: 'error' }, e.message));
  }
}
onOpen.crowdsec = async () => {
  if (!lapi.dataset.ready) {
    if (!(await loadSetup())) return;
    paintLapi();
    lapi.dataset.ready = '1';
  }
  paintLapiNow();
};
const works = (r) => `CrowdSec${r.version ? ` ${r.version}` : ''} responde${r.metrics ? '' : ', pero no se encuentran sus métricas'}.`;
$('#lapi-test').addEventListener('click', () => attempt(lapi, lapiError, '#lapi-error', async (f) => toast(works(await send('/crowdsec/test', 'POST', f)))));
lapi.addEventListener('submit', (e) => {
  e.preventDefault();
  attempt(lapi, lapiError, '#lapi-error', async (f) => {
    const r = await withPassword('Cambiar la conexión con CrowdSec', 'De esta conexión dependen las detecciones y los bloqueos.', (current) => send('/crowdsec', 'PUT', { ...f, current }));
    if (!r || !(await loadSetup())) return;
    paintLapi();
    paintLapiNow();
    toast(`Conexión guardada. ${works(r)}`);
  });
});

// --- Conexiones: bot de Telegram, origen de los registros y base de datos ---
let setup = null;
async function loadSetup() {
  try {
    return (setup = await api('/setup'));
  } catch (e) {
    toastError(e);
    return null;
  }
}
const send = (path, method, body = {}) => api('/setup' + path, { method, body });
const clearErrors = (form) => {
  for (const p of form.querySelectorAll('.error')) p.textContent = '';
  for (const i of form.querySelectorAll('[aria-invalid]')) i.removeAttribute('aria-invalid');
};
function showError(form, e, boxOf, general) {
  const field = form.elements[e.field];
  const box = field && $(boxOf(e.field));
  (box || $(general)).textContent = e.message;
  const control = field instanceof RadioNodeList ? form.querySelector(`[name=${e.field}]:checked`) : field;
  if (control && box) {
    control.setAttribute('aria-invalid', 'true');
    control.focus();
  }
}
// Acción sobre un formulario: bloquea sus botones, limpia los fallos de antes y enseña los nuevos.
async function attempt(form, boxOf, general, fn) {
  clearErrors(form);
  const buttons = [...form.querySelectorAll('button')].filter((b) => !b.disabled);
  const from = document.activeElement;
  for (const b of buttons) b.disabled = true;
  try {
    await fn(Object.fromEntries(new FormData(form)));
  } catch (e) {
    showError(form, e, boxOf, general);
  } finally {
    for (const b of buttons) b.disabled = false;
    if (buttons.includes(from) && !form.contains(document.activeElement) && document.activeElement === document.body) from.focus();
  }
}

const bot = $('#tg-form');
const botError = (f) => `#tg-${f}-error`;
function paintBot(t) {
  if (!t) return;
  bot.elements.token.value = '';
  $('#tg-token-help').textContent = t.hasToken ? 'Ya hay uno guardado. Déjalo vacío para no cambiarlo.' : 'Es como una contraseña: quien lo tenga puede usar tu bot.';
  bot.elements.chat.value = t.chat ?? '';
  bot.elements.thread.value = t.thread ?? '';
  bot.elements.quiet.checked = t.quiet;
  $('#tg-reset').hidden = t.from !== 'file';
  $('#tg-reset').textContent = 'Quitar este bot';
  if (!t.from) $('#tg-setup').open = true;
  saved(bot);
}
$('#tg-find').addEventListener('click', () => attempt(bot, botError, '#tg-error', async (f) => {
  $('#tg-chats').replaceChildren();
  const r = await send('/telegram/chats', 'POST', { token: f.token });
  if (!r.chats.length) throw new Error(`${r.bot} funciona, pero nadie le ha escrito en las últimas 24 horas. Envíale un mensaje y vuelve a buscar.`);
  const type = { private: 'Chat privado: comprueba que eres tú', group: 'Grupo', supergroup: 'Grupo', channel: 'Canal' };
  $('#tg-chats').append(...r.chats.map((c) => el('li', {}, el('div', {}, el('b', {}, c.name), el('small', {}, `${type[c.type] ?? c.type}, número ${c.id}${c.thread ? `, tema ${c.thread}` : ''}`)),
    el('button', { type: 'button', 'aria-label': `Usar ${c.name}`, onclick: () => {
      bot.elements.chat.value = c.id;
      bot.elements.thread.value = c.thread ?? '';
      review(bot);
      toast(`Elegido: ${c.name}. Falta guardar.`);
    } }, 'Usar'))));
}));
bot.addEventListener('submit', (e) => {
  e.preventDefault();
  attempt(bot, botError, '#tg-error', async (f) => {
    const r = await withPassword('Cambiar el bot de Telegram', 'El bot decide quién recibe los avisos de tu red.', (current) => send('/telegram', 'PUT', { ...f, quiet: 'quiet' in f, current }));
    if (!r) return;
    paintBot((await loadSetup())?.telegram);
    $('#tg-chats').replaceChildren();
    await telegram();
    toast(`Bot guardado. Los avisos irán a ${r.chat}.`);
  });
});
$('#tg-reset').addEventListener('click', () => attempt(bot, botError, '#tg-error', async () => {
  if (!(await withPassword('¿Quitar el bot de Telegram?', 'Dejarán de llegar todos los avisos, y se borra el token guardado.', (current) => send('/telegram', 'DELETE', { current }), 'Quitar'))) return;
  paintBot((await loadSetup())?.telegram);
  await telegram();
  toast('Bot quitado. No llegarán avisos.');
}));

// --- Claves de reputación ---
const keyForms = [...document.querySelectorAll('form.key')];
function paintKeys() {
  for (const f of keyForms) {
    const has = setup?.reputation[f.dataset.name];
    f.elements.key.value = '';
    $('small', f).textContent = has ? 'Hay una guardada y en uso. Escribe otra solo si quieres cambiarla.' : 'Se comprueba al guardarla y no sale de tu Radar.';
    $('.drop', f).hidden = !has;
  }
}
for (const f of keyForms) {
  const { name } = f.dataset;
  const change = (method, done) => attempt(f, () => `#${name}-error`, `#${name}-error`, async ({ key }) => {
    await send('/reputation', method, { name, key }).catch((e) => {
      throw Object.assign(e, { field: e.field && 'key' });
    });
    await loadSetup();
    paintKeys();
    toast(done);
  });
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    change('PUT', 'Clave guardada. Se usa desde ahora en la página de cada IP.');
  });
  $('.drop', f).addEventListener('click', () => change('DELETE', 'Clave quitada.'));
}
onOpen.reputacion = async () => {
  if (setup || (await loadSetup())) paintKeys();
};

const origin = $('#source-form');
const originError = (f) => `#${f}-error`;
$('#source-mode').append(choices('how', 'Cómo llegan', [['tcp', 'Por la red, TCP'], ['udp', 'Por la red, UDP'], ['file', 'En un fichero']], 'tcp'));
const how = () => new FormData(origin).get('how');
const bytes = (b) => (b >= 1e6 ? `${(b / 1e6).toFixed(1).replace('.', ',')} MB` : `${Math.ceil(b / 1e3)} KB`);
function paintHow() {
  const file = how() === 'file';
  $('#source-file').hidden = !file;
  $('#source-net').hidden = $('#senders-box').hidden = file;
  if (!setup) return;
  const proto = how() === 'udp' ? 'udp' : 'tcp';
  const s = setup.source;
  $('#source-net').textContent = `El router envía sus registros (syslog) a ${location.hostname}, puerto ${s.port}, por ${proto.toUpperCase()}. Si cambias aquí de protocolo, cámbialo también en el router: mientras no coincidan no se recibe nada.`;
  $('#cmd-send').textContent = [`uci set system.@system[0].log_ip='${/^\d+(\.\d+){3}$/.test(location.hostname) ? location.hostname : 'IP_DEL_SERVIDOR'}'`, `uci set system.@system[0].log_port='${s.port}'`, `uci set system.@system[0].log_proto='${proto}'`, 'uci commit system', '/etc/init.d/log restart'].join('\n');
  $('#cmd-rule').textContent = `iptables -I input_wan_rule -m conntrack --ctstate NEW \\\n  -m limit --limit 20/second --limit-burst 100 \\\n  -j LOG --log-prefix "${origin.elements.prefix.value.replace(/[^A-Za-z0-9 ._:[\]-]/g, '').trim()} "`;
}
function paintOrigin() {
  const s = setup.source;
  origin.elements.how.value = s.mode === 'file' ? 'file' : s.proto;
  origin.elements.prefix.value = s.prefix;
  const files = [...s.files];
  if (s.file && !files.some((f) => f.name === s.file)) files.unshift({ name: s.file });
  origin.elements.file.replaceChildren(...(files.length ? files.map((f) => el('option', { value: f.name, selected: f.name === s.file }, f.changed ? `${f.name} (${bytes(f.size)}, ${ago(f.changed)})` : `${f.name} (no está)`)) : [el('option', { value: '' }, 'La carpeta está vacía')]));
  const chosen = s.tz || s.zone; // sin elegir, vale la del propio Radar
  const zones = [...new Set(['UTC', chosen, ...Intl.supportedValuesOf('timeZone')])].sort();
  origin.elements.tz.replaceChildren(...zones.map((z) => el('option', { value: z, selected: z === chosen }, z.replaceAll('_', ' '))));
  $('#source-reset').hidden = s.from !== 'file';
  paintHow();
  saved(origin);
}
function paintReading() {
  const [s, r] = [setup.source, setup.reading];
  // Tras guardar, el colector tarda unos segundos en cambiar.
  const applied = r.mode === s.mode && (s.mode === 'file' ? r.file === s.file : r.proto === s.proto);
  const bad = applied && !r.ok;
  $('#reading').className = bad ? 'error' : '';
  $('#reading').textContent = !r.mode ? 'El colector aún no ha informado.' : !applied ? 'Aplicando el cambio…'
    : bad ? r.error ?? 'No se está leyendo nada.'
      : r.hits ? 'Todo en orden: llegan registros y se reconocen los intentos.'
        : r.lines ? 'Llegan registros, pero ninguno se reconoce como intento de acceso. Revisa la marca.' : 'Preparado. Todavía no ha llegado ningún registro.';
  const row = (name, value) => el('li', {}, el('b', {}, name), el('span', {}, value));
  swap($('#reading-list'), applied && r.ok ? [row('Leyendo de', s.mode === 'file' ? r.at : `Puerto ${r.at}`), row('Líneas recibidas', num(r.lines)), row('Con la marca', num(r.hits)), row('Desde', shortDate(r.since))] : []);
  $('#sample').hidden = !applied || !r.sample;
  $('#sample-line').textContent = r.sample ?? '';
  paintSenders();
}
// Quién puede enviar, si lo está haciendo, y a quién se ha rechazado hace poco.
const inside4 = (ip, range) => {
  const n = (x) => x.split('.').reduce((t, b) => t * 256 + +b, 0);
  const [net, bits = 32] = range.split('/');
  const size = 2 ** (32 - bits);
  return Math.floor(n(ip) / size) === Math.floor(n(net) / size);
};
const RECENT_MS = 10 * 60e3;
const sending = () => (setup.reading.senders ?? []).filter((s) => s.state === 'ok' && Date.now() - new Date(s.last) < RECENT_MS);
function paintSenders() {
  const list = setup.senders;
  const now = sending();
  const row = (name, sub, action) => el('li', { 'data-value': name }, el('div', {}, el('b', {}, name), el('small', {}, sub)), action);
  $('#senders-help').textContent = list.length ? 'Solo se aceptan los de estas direcciones.' : 'Ahora mismo, cualquiera que llegue a ese puerto. Admite la dirección de tu router para aceptar solo los suyos.';
  const last = (from) => from.length && `Está enviando: último dato ${ago(from[0].last)}`;
  swap($('#senders'),
    list.map((x) => row(x, last(now.filter((s) => inside4(s.ip, x))) || 'No ha enviado nada en los últimos minutos', iconButton('trash-2', `Quitar ${x}`, () => dropSender(x), { class: 'icon-button danger' }))),
    now.filter((s) => !list.some((x) => inside4(s.ip, x))).map((s) => row(s.ip, last([s]), el('button', { type: 'button', 'aria-label': `Admitir solo ${s.ip}`, onclick: () => saveSenders([...list, s.ip], `Se aceptan los registros de ${s.ip}.`) }, 'Admitir'))),
    (setup.reading.senders ?? []).filter((s) => s.state === 'out' && !list.some((x) => inside4(s.ip, x))).map((s) => row(s.ip, `Rechazada ${ago(s.last)}: no está en la lista`, el('button', { type: 'button', 'aria-label': `Admitir ${s.ip}`, onclick: () => saveSenders([...list, s.ip], `Se aceptan los registros de ${s.ip}.`) }, 'Admitir'))));
}
async function saveSenders(list, message) {
  // Si deja fuera a quien envía ahora, dejarían de llegar los intentos: mejor avisar antes.
  const cut = list.length ? sending().filter((s) => !list.some((x) => inside4(s.ip, x))).map((s) => s.ip) : [];
  if (cut.length && !(await confirmSheet(`¿Dejar de aceptar los registros de ${cut.join(' y ')}?`, 'Está enviando ahora mismo. Si es tu router, Radar dejará de ver los intentos. Con Docker, el router puede aparecer con una dirección interna, como 172.20.0.1.', 'Dejar de aceptarlos'))) return false;
  await send('/senders', 'PUT', { list });
  toast(message);
  if (await loadSetup()) paintSenders();
  return true;
}
async function dropSender(x) {
  const rest = setup.senders.filter((y) => y !== x);
  try {
    if (!rest.length && !(await confirmSheet(`¿Quitar ${x}?`, 'Es la última de la lista. Sin ninguna, Radar acepta registros de cualquiera que llegue a ese puerto.', 'Quitar'))) return;
    await saveSenders(rest, rest.length ? `Ya no se aceptan los registros de ${x}.` : 'Se aceptan los registros de cualquiera.');
  } catch (e) {
    toastError(e);
  }
}
const sendersForm = $('#senders-form');
sendersForm.addEventListener('submit', (e) => {
  e.preventDefault();
  attempt(sendersForm, () => '#senders-error', '#senders-error', async (f) => {
    const value = f.value.trim();
    if (setup.senders.includes(value)) throw Object.assign(new Error(`${value} ya está en la lista.`), { field: 'value' });
    if (!/^\d+(\.\d+){3}(\/\d+)?$/.test(value)) throw Object.assign(new Error('Escribe una IP, como 192.168.1.1, o un rango, como 192.168.1.0/24.'), { field: 'value' });
    if (await saveSenders([...setup.senders, value], `Se aceptan los registros de ${value}.`)) {
      sendersForm.reset();
      saved(sendersForm);
    }
  });
});

// --- La clave con la que el router recoge países y operadores ---
const routerForm = $('#router-form');
function paintRouter() {
  const { has, waiting, picked } = setup.router;
  const row = (name, value, sub) => el('li', {}, el('div', {}, el('b', {}, name), sub && el('small', {}, sub)), el('span', {}, value));
  swap($('#router-now'),
    row('Clave', !has ? 'Sin crear' : waiting ? 'Cambio pendiente' : 'En uso', !has ? 'El router no puede recoger la lista' : waiting && 'El router sigue con la anterior. Dejará de valer cuando use la nueva'),
    has && row('Última recogida', picked ? ago(picked) : 'Ninguna', !picked && 'Desde que arrancó Radar'));
  $('#router-make').textContent = has ? 'Crear otra clave' : 'Crear la clave';
}
let waitingRouter = null;
async function routerPanel() {
  if (!(await loadSetup())) return;
  paintRouter();
  clearInterval(waitingRouter);
  waitingRouter = setInterval(async () => {
    if (!routerForm.offsetParent) {
      $('#router-key').hidden = true; // la clave no se queda en pantalla al salir de aquí
      $('#router-cmd').textContent = '';
      return clearInterval(waitingRouter);
    }
    const before = setup.router.waiting;
    if (document.hidden || !(await loadSetup())) return;
    paintRouter();
    if (before && !setup.router.waiting) toast('El router ya usa la clave nueva. La anterior ha dejado de valer.');
  }, 5000);
}
routerForm.addEventListener('submit', (e) => {
  e.preventDefault();
  attempt(routerForm, () => '#router-error', '#router-error', async () => {
    const { has } = setup.router;
    const made = await withPassword(has ? 'Crear otra clave para el router' : 'Crear la clave del router', ['Quien tenga esta clave puede leer qué redes bloqueas.', has && 'La de ahora deja de valer cuando el router use la nueva.'], (current) => send('/router', 'POST', { current }), 'Crear');
    if (!made) return;
    const { key, waiting } = made;
    $('#router-cmd').textContent = `cd /root/radar && umask 077 && echo 'Authorization: Bearer ${key}' > zones.auth && sh zones.sh`;
    $('#router-why').textContent = `Ejecuta esto en el router. ${waiting ? 'Mientras no lo hagas sigue valiendo la clave anterior, así que no se queda sin lista.' : 'Hasta entonces no recogerá la lista.'}`;
    $('#router-key').hidden = false;
    if (await loadSetup()) paintRouter();
    $('#router-cmd').focus();
  });
});
let watching = null;
async function originPanel() {
  if (!(await loadSetup())) return;
  if (!origin.dataset.ready) paintOrigin();
  origin.dataset.ready = '1';
  paintReading();
  // Mientras se mira, el estado se pone al día solo; el formulario no se toca.
  clearInterval(watching);
  watching = setInterval(async () => {
    if (!origin.offsetParent) return clearInterval(watching);
    if (!document.hidden && (await loadSetup())) paintReading();
  }, 4000);
}
wire(originPanel, gatePanel, routerPanel);
origin.addEventListener('change', paintHow);
origin.addEventListener('submit', (e) => {
  e.preventDefault();
  attempt(origin, originError, '#file-error', async (f) => {
    await send('/source', 'PUT', { mode: f.how === 'file' ? 'file' : 'syslog', proto: f.how === 'udp' ? 'udp' : 'tcp', file: f.how === 'file' ? f.file : '', prefix: f.prefix, tz: f.tz });
    if (!(await loadSetup())) return;
    paintOrigin();
    paintReading();
    toast('Registros guardados. Se aplica en unos segundos.');
  });
});
$('#source-reset').addEventListener('click', () => attempt(origin, originError, '#file-error', async () => {
  await send('/source', 'DELETE');
  if (!(await loadSetup())) return;
  paintOrigin();
  paintReading();
  toast('Se usa otra vez la configuración inicial.');
}));

const dbForm = $('#db-form');
const dbError = (f) => `#${f}-error`;
$('#db-ssl').append(choices('ssl', 'Cifrado', [['no', 'Sin cifrar'], ['require', 'Cifrada'], ['verify', 'Cifrada y verificada']], 'no'));
$('#db-ssl legend').append(' ', helpButton('cifrado'));
const paintCa = () => ($('#db-ca').hidden = dbForm.elements.ssl.value !== 'verify');
$('#db-ssl').addEventListener('change', paintCa);
function paintDb() {
  for (const k of ['host', 'port', 'database', 'user', 'max', 'ssl', 'ca']) dbForm.elements[k].value = setup.db[k] ?? '';
  paintCa();
  dbForm.elements.password.value = '';
  $('#db-reset').hidden = setup.db.from !== 'file';
  saved(dbForm);
}
async function paintDbNow() {
  const c = setup.db;
  const row = (name, value, sub) => el('li', {}, el('div', {}, el('b', {}, name), sub && el('small', {}, sub)), el('span', {}, value));
  const rows = [row('Servidor', `${c.host}:${c.port}`, c.from === 'file' ? 'Elegido aquí' : 'El del despliegue'), row('Base de datos', c.database, `Usuario ${c.user}`)];
  swap($('#db-now'), rows);
  try {
    const n = await api('/setup/db');
    swap($('#db-now'), rows, row('PostgreSQL', n.version, n.secure ? 'Conexión cifrada' : 'Conexión sin cifrar'), row('Intentos guardados', num(n.events), size(n.bytes)));
  } catch (e) {
    $('#db-now').append(el('li', { class: 'error' }, e.message));
  }
}
onOpen.base = async () => {
  if (!dbForm.dataset.ready) {
    if (!(await loadSetup())) return;
    paintDb();
    dbForm.dataset.ready = '1';
  }
  paintDbNow();
};
const whatIsThere = (r) => (r.kind === 'same' ? 'Es la que ya usa Radar.' : r.kind === 'empty' ? 'No tiene datos de Radar: empezará de cero.' : `Ya tiene datos de Radar: ${plural(r.events, 'intento', 'intentos')}.`);
$('#db-test').addEventListener('click', () => attempt(dbForm, dbError, '#db-error', async (f) => {
  const r = await send('/db/test', 'POST', f);
  toast(`Conexión correcta, PostgreSQL ${r.version}. ${whatIsThere(r)}`);
}));
async function changeDb(method, body, found) {
  const other = found.kind !== 'same';
  const why = !other ? 'Es la misma base de datos. Solo cambia cómo se conecta Radar.' : [
    found.kind === 'empty' ? 'No tiene datos de Radar. El mapa empezará vacío, y se copiarán tu contraseña de Radar y tus ajustes.'
      : `Ya tiene ${plural(found.events, 'intento', 'intentos')} de Radar. Se usarán sus datos, sus ajustes y la contraseña de Radar que tenga guardada.`,
    'El historial de ahora se queda donde está.'];
  const done = await withPassword(other ? `¿Usar la base de datos de ${body.host}?` : 'Cambiar la conexión a PostgreSQL', why, (current) => send('/db', method, { ...body, kind: found.kind, current }));
  if (!done) return;
  saved(dbForm);
  if (found.kind !== 'same') {
    toast('Hecho. Radar ya usa la otra base de datos.');
    return setTimeout(() => location.reload(), 1500); // los ajustes pueden ser otros
  }
  await loadSetup();
  paintDb();
  await paintDbNow();
  toast('Conexión guardada.');
}
dbForm.addEventListener('submit', (e) => {
  e.preventDefault();
  attempt(dbForm, dbError, '#db-error', async (f) => changeDb('PUT', f, await send('/db/test', 'POST', f)));
});
$('#db-reset').addEventListener('click', () => attempt(dbForm, dbError, '#db-error', async () => {
  const found = await send('/db/initial', 'POST');
  await changeDb('DELETE', { host: setup.db.initial.host }, found);
}));

// --- Acerca de ---
const longDay = (d) => new Date(d + 'T12:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
const version = (c, i) => el('li', { tabindex: -1 }, el('h3', {}, c.title), el('p', { class: 'muted' }, `Versión ${c.v}, ${longDay(c.date)}${i ? '' : '. Es la que usas'}`), el('ul', {}, c.items.map((t) => el('li', {}, t))));
const RECENT = 5;
const older = CHANGELOG.slice(RECENT).map((c) => version(c, 1));
for (const x of older) x.hidden = true;
const moreVersions = el('button', { type: 'button', class: 'plain fold', 'aria-expanded': 'false', onclick: () => {
  const on = older[0].hidden;
  for (const x of older) x.hidden = !on;
  moreVersions.setAttribute('aria-expanded', on);
  moreVersions.lastChild.textContent = on ? 'Ocultar las anteriores' : `${older.length} versiones anteriores`;
} }, icon('chevron-down'), `${older.length} versiones anteriores`);
// El botón es un punto más de la línea: al abrirlo, las demás siguen debajo.
$('#changelog').append(...CHANGELOG.slice(0, RECENT).map(version), el('li', { class: 'more-versions' }, moreVersions), ...older);
$('#components').append(...COMPONENTS.map(([name, url, what, terms]) => el('div', {}, el('dt', {}, el('a', { href: url, target: '_blank', rel: 'noreferrer' }, name)), el('dd', {}, `${what}. Licencia: ${terms}`))));
$('#source').href = SOURCE;

// --- Bloqueo ---
const block = $('#auto-form');
block.elements.on.checked = S.auto.on;
const names = (list) => list.flatMap((e, i) => [i > 0 && (i === list.length - 1 ? ' y ' : ', '), entryTag(e)]);
async function paintGuards() {
  S.entries = { list: (await api('/entries')).entries };
  const [yes, no] = [S.entries.list.filter((e) => e.guard), S.entries.list.filter((e) => !e.guard)];
  swap($('#auto-entries'), el('span', {}, t('auto.entries')),
    el('p', {}, yes.length ? t.nodes('auto.entries_yes', { entries: names(yes) }) : t('auto.entries_none'), no.length > 0 && [' ', t.nodes('auto.entries_no', { entries: names(no) })]),
    no.length > 0 && el('small', {}, t.nodes('auto.entries_change', { links: no.flatMap((e, i) => [i > 0 && ', ', el('a', { href: `#entrada=${e.id}/bloqueos` }, t('auto.entries_link', { name: e.name }))]).filter(Boolean) })),
    el('small', {}, t('auto.everywhere')));
}
$('#auto-level').append(choices('level', t('auto.level'), ['alta', 'media', 'baja'].map((v) => [v, t(`auto.level.${v}`)]), S.auto.level));
$('#auto-duration').append(choices('duration', t('auto.duration'), DURATIONS, S.auto.duration));
// Los plazos que tocarán de verdad. Con 1 año no hay más que alargar: se apaga, pero recuerda lo elegido por si se cambia.
let grow = S.auto.grow;
const growing = () => !block.elements.grow.disabled && grow;
function paintGrow() {
  const d = new FormData(block).get('duration');
  const [first, ...rest] = STEPS.slice(STEPS.findIndex(([v]) => v === d)).map(([, name]) => name);
  const can = STEPS.some(([v]) => v === d);
  block.elements.grow.disabled = !can;
  block.elements.grow.checked = can && grow;
  $('#auto-grow').textContent = !can ? t('auto.grow_top', { max: durationName(d) })
    : rest.length > 1 ? t('auto.grow_steps', { first, then: rest.slice(0, -1).join(', '), last: rest.at(-1) }) : t('auto.grow_short', { first, last: rest[0] });
}
paintGrow();
async function previewAuto() {
  const box = $('#auto-preview');
  const level = new FormData(block).get('level');
  try {
    const r = await api('/auto/preview?level=' + level);
    if (level !== new FormData(block).get('level')) return;
    const when = !block.elements.on.checked ? 'auto.preview_off' : S.auto.on ? 'auto.preview_now' : 'auto.preview_saved';
    const sample = r.sample.map((x) => x.ip).join(', ') + (r.n > r.sample.length ? '…' : '.');
    box.textContent = !r.n ? t('auto.preview_none') : t(when, { n: r.n, sample }) + (r.again && growing() ? ` ${t('auto.preview_again', { n: r.again })}` : '');
  } catch (e) {
    box.textContent = e.message;
  }
}
block.addEventListener('change', (e) => {
  if (e.target.name === 'grow') grow = e.target.checked;
  if (e.target.name === 'duration') paintGrow();
  previewAuto();
});
onSubmit('#auto-form', async (f) => {
  S.auto = await put('auto', { on: f.has('on'), level: f.get('level'), duration: f.get('duration'), grow });
  toast(t(S.auto.on ? 'auto.saved_on' : 'auto.saved_off'));
  previewAuto();
});
onOpen.bloqueo = async () => {
  previewAuto();
  paintGuards().catch(toastError);
  // Las IP públicas y las de los nombres pueden haber cambiado, o algo haber caducado, desde que se abrió la página.
  const now = await api('/settings').catch(() => S);
  S.own = now.own;
  S.allow = now.allow;
  paintAllow();
};

// Las que tiene cualquier red de casa: quitarlas se puede, pero conviene saber qué se pierde.
const HOME_NETS = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'];
const howKnown = { logs: 'never.how_logs', here: 'never.how_here', name: 'never.how_name' };
const stateOf = (o) => (o.error ? t(o.ips.length ? 'never.failed_known' : 'never.failed', { error: o.error, ips: o.ips.join(', '), when: ago(o.at) }) : null);
// Lo que conviene saber de cada una: la IP que tiene un nombre y hasta cuándo vale.
function aboutAllow(x, known) {
  return [
    x.ips && (stateOf(x) ?? t(x.ips.length ? 'never.now' : 'never.unknown', { ips: x.ips.join(', ') })),
    x.until && t('never.until_when', { when: shortDate(x.until) }),
    known.includes(x.value) && t('never.detected_too'),
  ].filter(Boolean);
}
function paintAllow() {
  const row = (value, note, sub, ...actions) => el('li', { 'data-value': value }, el('div', {}, el('b', {}, value, note && el('span', { class: 'note-of' }, ` (${note})`)), [].concat(sub).map((s) => el('small', {}, s))), el('div', { class: 'actions' }, actions));
  const detected = S.own.flatMap((o) => (o.ips.length ? o.ips : [null]).map((ip) => row(ip ?? t('never.own', { name: o.name }), ip && t('never.own', { name: o.name }),
    stateOf({ ...o, ips: ip ? [ip] : [] }) ?? (ip ? `${t(howKnown[o.how])}${o.at ? `, ${t('never.checked', { when: ago(o.at) })}` : ''}` : t('never.unknown')),
    el('a', { class: 'icon-button', href: `#entrada=${o.entry}`, title: t('never.aria.how', { name: o.name }), 'aria-label': t('never.aria.how', { name: o.name }) }, icon('settings')))));
  const known = S.own.flatMap((o) => o.ips);
  swap($('#allow'), detected, S.allow.map((x) => row(x.value, x.note, aboutAllow(x, known),
    iconButton('pencil', t('never.aria.edit', { value: x.value }), () => editAllow(x)), iconButton('trash-2', t('never.aria.remove', { value: x.value }), () => dropAllow(x), { class: 'icon-button danger' }))));
}
const entryOfAllow = ({ unblocked, checked, ...x }) => x;
async function dropAllow(x) {
  if (HOME_NETS.includes(x.value) && !(await confirmSheet(t('never.remove_title', { value: x.value }), t('never.remove_home'), t('never.remove')))) return;
  try {
    await api('/allow', { method: 'DELETE', body: { value: x.value } });
    S.allow = S.allow.filter((y) => y !== x);
    paintAllow();
    toast(t('never.removed', { value: x.value }), { action: t('never.undo'), run: async () => {
      try {
        S.allow.push(entryOfAllow(await api('/allow', { method: 'POST', body: { value: x.value, note: x.note, ...(x.until && { for: 'until', until: x.until }) } })));
        paintAllow();
      } catch (e) {
        toastError(e);
      }
    } });
  } catch (e) {
    toastError(e);
  }
}
function editAllow(x) {
  const msg = el('p', { class: 'error', id: 'edit-error', role: 'alert' });
  const value = el('input', { name: 'value', value: x.value, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-describedby': 'edit-error' });
  const note = el('input', { name: 'note', value: x.note, maxlength: 60, autocomplete: 'off' });
  const until = el('select', { name: 'for' }, x.until && el('option', { value: 'same' }, shortDate(x.until)),
    [['always', 'never.always'], ['1d', 'never.1d'], ['7d', 'duration.7d'], ['30d', 'duration.30d']].map(([v, name]) => el('option', { value: v }, t(name))));
  const d = sheet('modal', t('never.aria.edit', { value: x.value }), el('h2', {}, t('never.edit')),
    el('form', { class: 'block', novalidate: true, onsubmit: async (e) => {
      e.preventDefault();
      msg.textContent = '';
      try {
        const r = await api('/allow', { method: 'PUT', body: { old: x.value, value: value.value, note: note.value, for: until.value } });
        S.allow = S.allow.map((y) => (y.value === x.value ? entryOfAllow(r) : y));
        d.close();
        paintAllow();
        toast(`${t('never.saved')}${unblockedText(r)}`);
      } catch (err) {
        msg.textContent = err.message;
      }
    } }, el('label', { class: 'field' }, t('never.value'), value), el('label', { class: 'field' }, t('never.note_edit'), note), el('label', { class: 'field' }, t('never.until'), until), msg,
    el('div', { class: 'actions' }, el('button', { class: 'primary' }, t('never.save')), el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, t('never.cancel')))));
  value.focus();
}
const unblockedText = (r) => (r.unblocked.length ? ` ${t('never.unblocked', { list: r.unblocked.join(', ') })}` : r.checked ? '' : ` ${t('never.unblocked_unknown')}`);
onSubmit('#allow-form', async (f, form) => {
  const field = form.elements.value;
  $('#allow-error').textContent = '';
  field.removeAttribute('aria-invalid');
  try {
    const r = await api('/allow', { method: 'POST', body: { value: f.get('value'), note: f.get('note'), for: f.get('for') } });
    S.allow.push(entryOfAllow(r));
    form.reset();
    paintAllow();
    toast(`${t('never.added', { value: r.value })}${unblockedText(r)}`);
    previewAuto();
  } catch (e) {
    $('#allow-error').textContent = e.message;
    field.setAttribute('aria-invalid', 'true');
    field.focus();
  }
});
paintAllow();

// --- Datos ---
const size = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1).replace('.', ',')} GB` : `${(b / 1e6).toFixed(1).replace('.', ',')} MB`);
const DAYS = [['30', '30 días'], ['90', '90 días'], ['180', '6 meses'], ['365', '1 año']];
$('#retention').append(choices('retention', 'Detalle de cada intento', DAYS, String(S.data.retention)));
$('#totals').append(choices('totals', 'Totales por día, IP y puerto', [['365', '1 año'], ['730', '2 años'], ['1825', '5 años'], ['0', 'Siempre']], String(S.data.totals)));
$('#export-what').append(choices('what', 'Qué exportar', [['intentos', 'Cada intento'], ['ips', 'Lista de IP']], 'intentos'));
$('#export-days').append(choices('days', 'Periodo', [['1', '24 horas'], ['7', '7 días'], ['30', '30 días'], ['365', '1 año']], '7'));
let D = null;
async function loadData() {
  try {
    D = await api('/data');
    const row = (name, sub, value) => el('li', {}, el('div', {}, el('b', {}, name), el('small', {}, sub)), el('span', {}, value));
    swap($('#space'),
      row('Detalle de intentos', D.events.n ? `${num(D.events.n)} desde el ${shortDate(D.events.oldest)}` : 'Vacío', size(D.events.bytes)),
      row('Totales por día, IP y puerto', `${num(D.summaries.n)} filas`, size(D.summaries.bytes)),
      row('Base de datos completa', 'Lo anterior y el resto', size(D.total)));
  } catch (e) {
    toastError(e);
  }
}
const confirmLess = (days, n) => new Promise((done) => {
  const d = sheet('modal', 'Borrar intentos antiguos', el('h2', {}, `¿Borrar ${plural(n, 'intento', 'intentos')}?`),
    el('p', {}, `Son los de hace más de ${days} días. Se borrarán en menos de una hora y no se pueden recuperar.`),
    el('div', { class: 'actions', style: 'margin-top:20px' },
      el('button', { type: 'button', class: 'primary', onclick: () => { done(true); d.close(); } }, `Borrar ${plural(n, 'intento', 'intentos')}`),
      el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, 'Conservarlos')));
  d.addEventListener('close', () => done(false));
});
const confirmTotals = (days) => confirmSheet(`¿Borrar los totales de hace más de ${days === 365 ? 'un año' : `${days / 365} años`}?`, 'Se borrarán en menos de una hora y no se pueden recuperar. «Todo» sumará solo lo que quede.', 'Borrar esos totales');
onSubmit('#data-form', async (f, form) => {
  const days = +f.get('retention');
  D ??= await api('/data');
  if (days < S.data.retention && D.older[days] > 0 && !(await confirmLess(days, D.older[days]))) {
    form.elements.retention.value = String(S.data.retention);
    review(form);
    return false;
  }
  const totals = +f.get('totals');
  if (D.olderTotals[totals] > 0 && (!S.data.totals || totals < S.data.totals) && !(await confirmTotals(totals))) {
    form.elements.totals.value = String(S.data.totals);
    review(form);
    return false;
  }
  S.data = await put('data', { retention: days, totals });
  toast('Guardado.');
});
$('#export-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  location.href = `/api/export/${f.get('what')}.csv?days=${f.get('days')}`;
});
onOpen.retencion = () => {
  loadData();
  keepPanel();
};
onOpen.deteccion = detectionPanel;
onOpen.backup = backupPanel;
onOpen.general = () => { geoPanel(); versionPanel(); };

// --- Estado ---
const JOBS = { silent: 'Aviso de entrada sin señales', peak: 'Aviso de pico', exposure: 'Aviso de puerto nuevo', lists: 'Aviso de listas', version: 'Aviso de versión nueva', weekly: 'Resumen semanal', auto: 'Bloqueo automático', detections: 'Lista de detecciones' };
async function health() {
  $('#refresh').disabled = true;
  const boxes = api('/containers').then(takeContainers);
  try {
    const [s, now, { entries, main, gate, logs }, , , tune, base, copies] = await Promise.all([api('/status'), api('/settings'), api('/entries?detail=1'), boxes, telegram(), api('/tune'), api('/geo'), api('/backup')]);
    // ok: bien, mal o null, que es algo que no se usa.
    const row = (name, ok, text, sub) => el('li', {}, el('div', {}, el('b', {}, name), sub && el('small', {}, sub)), el('span', { class: `state${ok ? '' : ok === null ? ' none' : ' bad'}` }, text));
    const errors = Object.entries(now.errors);
    const lines = (e) => (logs ?? []).filter((l) => l.entry === e.id).reduce((n, l) => n + l.read, 0);
    const group = (title, ...rows) => el('section', { class: 'state-group' }, el('h2', {}, title), el('ul', { class: 'items' }, rows));
    const link = (e, part, text) => el('a', { href: `#entrada=${e.id}/${part}` }, text);
    swap($('#health'),
      entries.map((e) => (e.id === main
        ? group(entryTag(e),
          row('Registros', ...logsState(s)),
          row('Bloqueos', ...routerState(s)),
          row('Países y operadores', s.zones.ok || (s.zones.count ? false : null), s.zones.ok ? 'Lista al día' : s.zones.count ? 'Pendiente en el router' : 'Sin confirmar', s.zones.count ? plural(s.zones.count, 'red bloqueada', 'redes bloqueadas') : s.zones.ok ? 'Ninguno bloqueado' : 'No hay ninguno bloqueado, y el router aún no ha recogido la lista'))
        : group(entryTag(e),
          row('Registros', !logs ? false : lines(e) ? true : null, !logs ? 'CrowdSec no responde' : lines(e) ? 'CrowdSec los lee' : 'Sin líneas nuevas', lines(e) ? `${plural(lines(e), 'línea leída', 'líneas leídas')} desde que arrancó CrowdSec` : link(e, 'registros', 'Ver sus registros')),
          row('Bloqueos', ...(e.id !== gate ? [null, 'Sin nada que corte', link(e, 'bloqueos', 'Por qué')] : s.door ? filterState({ ...s.door }) : [null, 'Sin filtro', link(e, 'bloqueos', 'Cómo se instala')])))),
      ),
      group('Común a todas',
        containersRow(),
        row('CrowdSec', s.crowdsec.ok, s.crowdsec.ok ? 'Funciona' : 'No responde', s.crowdsec.error ?? plural(s.blocks, 'bloqueo activo', 'bloqueos activos')),
        tune.on && row('Ajustes de CrowdSec', tune.ok && !tune.error, !tune.ok ? 'No responde' : tune.error ? 'Con un problema' : 'Aplicados', tune.error ?? 'Límites, registros y retención'),
        s.console && el('li', {}, el('div', {}, el('b', {}, 'Consola de CrowdSec'), el('small', {}, 'Tiene su propio usuario y contraseña. ', el('a', { href: '#crowdsec' }, 'Cambiar el enlace'))), el('a', { href: consoleUrl(s.console), target: '_blank', rel: 'noreferrer' }, 'Abrir')),
        tg.none ? row('Telegram', null, 'Sin configurar', el('a', { href: '#avisos' }, 'Configurar los avisos')) : row('Telegram', tg.ok, tg.ok ? 'Conectado' : 'Sin conexión', tg.ok ? tg.bot : tg.error),
        row('Bloqueo automático y avisos', !errors.length, errors.length ? 'Con errores' : 'Sin errores', errors.map(([k, e]) => `${JOBS[k] ?? k}, ${ago(e.at)}: ${e.message}`).join(' ')),
        row('Copias de seguridad', ...copiesState(copies)),
        row('Base de geolocalización', !!s.geo && !base.last?.error, !s.geo ? 'Falta' : base.last?.error ? 'No se ha podido actualizar' : 'Funciona', [s.geo ? `DB-IP Lite del ${new Date(s.geo).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' })}. ` : 'No se ven países ni operadores. ', el('a', { href: '#general' }, s.geo ? 'Actualizarla' : 'Descargarla')])));
  } catch (e) {
    // Con la base de datos parada no hay nada que enseñar, salvo los contenedores: desde ahí se vuelve a arrancar.
    if (await boxes.then(() => true, () => false)) swap($('#health'), el('section', { class: 'state-group' }, el('h2', {}, 'Común a todas'), el('ul', { class: 'items' }, containersRow())));
    toastError(e);
  }
  $('#refresh').disabled = false;
}
$('#refresh').addEventListener('click', health);
onOpen.estado = health;

for (const f of ['theme', 'place', 'finder', 'ports', 'system', 'auto', 'data', 'gate', 'tg', 'source', 'db', 'lapi', 'console', 'entry', 'tune', 'keep', 'logs', 'feed', 'backup']) watch($(`#${f}-form`));

open(location.hash.slice(1));
