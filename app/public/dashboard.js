import {
  $, el, api, num, plural, date, time, clock, dayOf, ago, country, flag, nation, place, portName, portInfo, portNode, service,
  swap, table, rank, columns, fillGaps, byDay, byTime, sheet, blockButton, releaseButton, blockText, toastError, pending, NOT_ENFORCED, entrySwitch, ruleName, icon, closeButton, toast,
} from './common.js';
import { drawExposure } from './attention.js';
import { changesNodes } from './changes.js';
import { headline } from './headline.js';
import { worldMap, dotIcon, dotSize } from './map.js';
import { trajectories } from './arcs.js';

const PERIOD = { '1h': 'en la última hora', '24h': 'en las últimas 24 horas', '7d': 'en los últimos 7 días', '30d': 'en los últimos 30 días', all: 'en todo lo guardado' };
function fromUrl() {
  const p = new URLSearchParams(location.search);
  return { range: PERIOD[p.get('range')] ? p.get('range') : '24h', cc: p.get('cc'), port: p.get('port'), asn: p.get('asn'), exposed: p.get('exposed') };
}
const state = fromUrl();
const orgNames = new Map();
const FILTERS = ['cc', 'port', 'asn', 'exposed'];
const names = { exposed: () => 'Solo puertos abiertos', cc: country, port: (p) => `Puerto ${p}`, asn: (a) => orgNames.get(a) ?? `AS${a}` };

// De una entrada que no es el router del colector se cuentan detecciones, no intentos.
const entry = await entrySwitch($('#from'), () => {
  for (const k of ['port', 'exposed']) state[k] = null;
  map.closePopup();
  load(true);
  status();
});
const units = (n) => (entry.other ? plural(n, 'detección', 'detecciones') : plural(n, 'intento', 'intentos'));

// --- Mapa ---
const map = worldMap($('#map'));
// El zoom mínimo de este mapa no es entero, y la biblioteca compara con él: sin redondear, no dibuja los puntos aislados.
const walk = L.MarkerCluster.prototype._recursively;
L.MarkerCluster.prototype._recursively = function (bounds, from, ...rest) {
  return walk.call(this, bounds, Math.floor(from), ...rest);
};
const cluster = L.markerClusterGroup({
  maxClusterRadius: 34, showCoverageOnHover: false, chunkedLoading: true, spiderLegPolylineOptions: { color: getComputedStyle(document.documentElement).getPropertyValue('--link').trim(), weight: 1, opacity: 0.6 },
  iconCreateFunction(c) {
    const kids = c.getAllChildMarkers();
    const n = kids.reduce((s, m) => s + m.options.n, 0);
    return dotIcon(n, { blocked: kids.every((m) => m.options.blocked), fresh: kids.some((m) => m.options.fresh), text: String(kids.length), spoken: ` IP juntas, ${units(n)}. Acercar.` });
  },
});
cluster.on('clustermouseover', (e) => {
  const kids = e.layer.getAllChildMarkers();
  e.layer.unbindTooltip().bindTooltip(`${num(kids.length)} IP, ${units(kids.reduce((s, m) => s + m.options.n, 0))}. Pulsa para acercar.`, { direction: 'top', offset: [0, -12] }).openTooltip();
});
map.addLayer(cluster);
$('#sizes').append(...[1, 100, 10000].map((n) => el('i', { class: 'dot', style: `width:${dotSize(n)}px;height:${dotSize(n)}px` })));

// --- Trayectorias hasta el router ---
let markers = [];
let router = null;
let arcsOn = null;
const arcs = trajectories(map, () => {
  // Una línea por punto visible, sea una IP o un grupo. Con muchos, solo los de más intentos.
  const seenNow = new Map();
  for (const m of markers) {
    const top = cluster.getVisibleParent(m);
    if (!top || seenNow.has(top)) continue;
    const kids = top.getAllChildMarkers?.() ?? [top];
    const at = top.getLatLng();
    seenNow.set(top, {
      key: `${at.lat.toFixed(2)},${at.lng.toFixed(2)}`, at, n: kids.reduce((s, k) => s + k.options.n, 0),
      blocked: kids.every((k) => k.options.blocked), fresh: kids.some((k) => k.options.live),
    });
  }
  for (const m of markers) m.options.live = false; // cada llegada se anuncia una sola vez
  const list = [...seenNow.values()].sort((a, b) => b.n - a.n).slice(0, $('#map').clientWidth < 500 ? 24 : 48);
  const max = Math.log2((list[0]?.n ?? 0) + 2);
  return list.map((s) => ({ ...s, weight: Math.log2(s.n + 1) / max }));
});
const toggle = el('button', { type: 'button', class: 'home arcs', 'aria-pressed': 'false', title: 'Mostrar u ocultar las trayectorias', hidden: true }, el('span', {}, 'Trayectorias'));
toggle.addEventListener('click', async () => {
  arcsOn = !arcsOn;
  paintArcs();
  try {
    await api('/settings/map', { method: 'PUT', body: { arcs: arcsOn } });
  } catch (e) {
    toastError(e);
  }
});
$('#map .leaflet-bottom.leaflet-left').prepend(el('div', { class: 'leaflet-control' }, toggle));
L.DomEvent.disableClickPropagation(toggle);
function paintArcs() {
  toggle.setAttribute('aria-pressed', arcsOn);
  arcs.set(arcsOn, router?.getLatLng());
}
function drawRouter(m) {
  const shown = !!m.home;
  if (router) shown ? router.addTo(map) : router.remove();
  $('#legend-router').hidden = toggle.hidden = !shown;
  if (!shown) return arcs.set(false);
  if (!router) router = L.marker([m.home.lat, m.home.lon], { icon: L.divIcon({ className: 'router', html: el('i'), iconSize: [22, 22] }), interactive: false, keyboard: false, zIndexOffset: 5000 }).addTo(map);
  router.setLatLng([m.home.lat, m.home.lon]);
  $('#legend-city').textContent = `${m.home.name ?? 'Tu router'}${m.home.city ? `, cerca de ${m.home.city}` : ''}`;
  arcsOn ??= m.arcs;
  paintArcs();
}

function card(d, refresh) {
  const max = Math.max(...d.ports.map((p) => p.total));
  const flat = d.ports.every((p) => p.total === max);
  return [
    el('h2', { tabindex: -1 }, d.ip),
    el('p', {}, flag(d.cc), ' ', place(d), el('br'), el('span', { class: 'muted' }, d.org ?? 'Operador desconocido')),
    d.block && el('p', { class: 'tag' }, blockText(d.block, d.ip)),
    d.block && !d.enforced && el('p', { class: 'error' }, pending(d.block)),
    el('dl', {},
      el('div', {}, el('dt', {}, d.elsewhere ? 'Última detección' : 'Último intento'), el('dd', {}, date(d.last_seen))),
      el('div', {}, el('dt', {}, d.elsewhere ? 'Detecciones' : 'Intentos'), el('dd', {}, num(d.total)))),
    d.ports.length > 0 && el('ol', { class: 'rank tight', 'aria-label': 'Puertos más buscados' }, d.ports.map((p) => el('li', {}, el('div', { class: 'row' },
      el('span', { class: 'name' }, el('span', {}, portName(p)), el('small', {}, portInfo(p))), el('span', { class: 'n' }, num(p.total)),
      !flat && el('span', { class: 'track' }, el('i', { style: `width:${(p.total / max) * 100}%` })))))),
    d.portCount > 3 && el('p', { class: 'muted' }, `y ${plural(d.portCount - 3, 'puerto más', 'puertos más')}`),
    document.body.classList.contains('unguarded') && el('p', { class: 'muted' }, 'Bloquearla aún no corta el paso por esta entrada.'),
    el('div', { class: 'actions' },
      d.block ? releaseButton(d.block, refresh) : blockButton(d, refresh),
      el('a', { class: 'button plain', href: `/ip?ip=${d.ip}` }, 'Mostrar más')),
  ].filter(Boolean);
}
async function openCard(marker, ip, byKey) {
  const box = el('div', { class: 'card' }, el('p', {}, 'Cargando…'));
  // En el móvil la ficha no cabe sobre el mapa: sube desde abajo.
  const small = window.matchMedia('(max-width: 700px)').matches;
  let popup;
  if (small) {
    const d = sheet('drawer', `Ficha de ${ip}`, closeButton(() => d.close()), box);
  } else {
    popup = L.popup({ minWidth: 300, maxWidth: 300, offset: [0, -6], autoPanPaddingTopLeft: [56, 16], autoPanPaddingBottomRight: [16, 16], className: 'paper' })
      .setLatLng(marker.getLatLng()).setContent(box).openOn(map);
    box.addEventListener('keydown', (e) => e.key === 'Escape' && popup.close());
    if (byKey) popup.on('remove', () => marker.getElement()?.focus({ preventScroll: true }));
  }
  const render = async () => {
    try {
      box.replaceChildren(...card(await api(`/ip/${ip}`), async () => {
        await render();
        load();
      }));
    } catch (e) {
      box.replaceChildren(el('h2', { tabindex: -1 }, ip), el('p', { class: 'error' }, e.message));
    }
    popup?.update();
    box.querySelector('h2')?.focus({ preventScroll: true });
  };
  await render();
}

// Cada IP es un punto. Lo que necesita (etiqueta, ficha) se prepara al salir en el mapa: casi todas están en un grupo.
const Point = L.Marker.extend({
  label() {
    const { p } = this.options;
    return `${p.ip}, ${country(p.cc)}, ${units(p.n)}${p.blocked ? ', bloqueada' : ''}`;
  },
  onAdd(m) {
    L.Marker.prototype.onAdd.call(this, m);
    this.name();
    if (this.getTooltip()) return this._addFocusListeners();
    this.bindTooltip(() => el('span', {}, this.label()), { direction: 'top', offset: [0, -8] });
    this.on('click', () => openCard(this, this.options.p.ip));
    this.on('keypress', (e) => e.originalEvent.key === 'Enter' && openCard(this, this.options.p.ip, true));
  },
  name() {
    this.getElement()?.setAttribute('aria-label', this.label());
  },
  // fresh: ha llegado desde el refresco anterior, y late.
  show(p, fresh) {
    Object.assign(this.options, { p, n: p.n, blocked: p.blocked, fresh, live: fresh });
    this.setIcon(dotIcon(p.n, { blocked: p.blocked, fresh }));
    this.name();
  },
});
const newPoint = (p, fresh) => new Point([p.lat, p.lon], { icon: dotIcon(p.n, { blocked: p.blocked, fresh }), p, n: p.n, blocked: p.blocked, fresh, live: fresh });

const shown = new Map(); // IP → su punto
let drawn = null;
function drawMap(list, q) {
  const points = list.filter((p) => p[1] != null).map(([ip, lat, lon, cc, n, blocked]) => ({ ip, lat, lon, cc, n, blocked: !!blocked }));
  const same = drawn === q;
  // Con la misma consulta, tocar los puntos quitaría el foco a quien los recorre con el teclado o cerraría un grupo
  // desplegado. Con otra se redibuja siempre: los puntos de antes ya no responden a lo que se pide.
  const reading = !$('#map').classList.contains('by-pointer') && document.activeElement?.closest('.leaflet-marker-pane');
  if (same && (cluster._spiderfied || reading)) return;
  drawn = q;
  if (!same) {
    cluster.clearLayers();
    shown.clear();
    for (const p of points) shown.set(p.ip, newPoint(p, false));
    cluster.addLayers(markers = [...shown.values()]);
    return;
  }
  // De un refresco a otro cambian unas pocas IP: solo se tocan esas.
  const now = new Set(points.map((p) => p.ip));
  const gone = [...shown.keys()].filter((ip) => !now.has(ip));
  const added = [];
  const changed = [];
  for (const p of points) {
    const m = shown.get(p.ip);
    const was = m?.options;
    const at = m?.getLatLng();
    if (m && (at.lat !== p.lat || at.lng !== p.lon)) gone.push(p.ip); // ahora se sitúa en otra parte
    else if (m) {
      const fresh = !p.blocked && was.n < p.n;
      if (was.n === p.n && was.blocked === p.blocked && was.fresh === fresh) continue;
      m.show(p, fresh);
      changed.push(m);
      continue;
    }
    added.push(newPoint(p, !p.blocked && (was?.n ?? 0) < p.n));
  }
  if (!gone.length && !added.length && !changed.length) return;
  cluster.removeLayers(gone.map((ip) => shown.get(ip)));
  for (const ip of gone) shown.delete(ip);
  for (const m of added) shown.set(m.options.p.ip, m);
  if (added.length) cluster.addLayers(added);
  if (changed.length) cluster.refreshClusters(changed);
  markers = [...shown.values()];
}

// --- Filtros ---
const query = () => {
  const q = new URLSearchParams({ range: state.range });
  for (const k of FILTERS) if (state[k]) q.set(k, state[k]);
  if (!entry.main) q.set('entry', entry.id);
  return q.toString();
};
function setFilter(k, v) {
  state[k] = v == null || String(v) === state[k] ? null : String(v);
  load(true);
}
const pick = (k, v) => (v ? { key: `${k}${v}`, pressed: state[k] === String(v), onclick: () => setFilter(k, v) } : {});

// --- Datos ---
const timeline = columns($('#timeline'), 'Intentos en el tiempo');
let since = null;
let recent = [];
let showAll = false;
const ROWS = matchMedia('(max-width: 700px)').matches ? 5 : 10;
function drawRecent() {
  $('#recent-title').textContent = entry.other ? 'Últimas detecciones' : 'Últimos intentos';
  if (entry.other) {
    table($('#recent'), ['Hora', 'IP', 'Qué ha hecho', 'Qué buscaba', 'País', 'Operador'], (showAll ? recent : recent.slice(0, ROWS)).map((r) => [
      date(r.ts), el('a', { href: `/ip?ip=${r.ip}`, 'data-key': `r${r.id}` }, r.ip), ruleName(r.scenario),
      el('span', { class: 'path' }, (r.targets.length ? r.targets : r.ports).join(', ') || '–'), nation(r.cc), r.org ?? '–',
    ]));
    $('#more').hidden = showAll || recent.length <= ROWS;
    return;
  }
  table($('#recent'), ['Hora', 'IP', 'Puerto', 'País', 'Operador'], (showAll ? recent : recent.slice(0, ROWS)).map((r) => [
    dayOf(r.ts) === dayOf(new Date()) ? clock(r.ts) : date(r.ts),
    el('a', { href: `/ip?ip=${r.ip}`, 'data-key': `r${r.id}` }, r.ip), portNode(r), nation(r.cc), r.org ?? '–',
  ]));
  $('#more').hidden = showAll || recent.length <= ROWS;
}
$('#more').addEventListener('click', () => {
  showAll = true;
  drawRecent();
});

function insight(s) {
  const n = +s.totals.n;
  const top = s.ips[0];
  if (!n && entry.other) return ['CrowdSec no ha detectado nada en este periodo.'];
  if (!n) return [`Nadie ha llamado a la puerta ${FILTERS.some((k) => state[k]) ? 'con estos filtros' : 'en este periodo'}.`];
  if (n >= 20 && top.n / n >= 0.25) {
    return [`El ${num(Math.round((top.n / n) * 100))} % viene de una sola IP: `, el('a', { href: `/ip?ip=${top.ip}`, 'data-key': 'top' }, top.ip), ` (${country(top.cc)}).`];
  }
  if (entry.other) return s.targets[0] ? ['Lo más buscado es ', el('span', { class: 'path' }, s.targets[0].target), '.'] : [];
  if (state.port) return state.cc ? [] : [`De donde más llegan es de ${country(s.countries[0].cc)}, con ${plural(s.countries[0].n, 'intento', 'intentos')}.`];
  const p = s.ports[0];
  return p.dport ? [`Lo más buscado es el puerto ${p.dport} (${portInfo(p)}), con ${plural(p.n, 'intento', 'intentos')}.`] : [];
}

// De los filtros puestos a lo que se puede bloquear con ellos.
const pickLink = () => {
  const q = new URLSearchParams(FILTERS.filter((k) => state[k]).map((k) => [k, state[k]]));
  return `/blocks${q.size ? `?${q}` : ''}#varias`;
};
function blockLink(active) {
  if (!active.length || entry.other) return null;
  const [href, text] = active.length > 1 || state.port || state.exposed ? [pickLink(), 'Elegir qué IP bloquear']
    : state.cc ? [`/blocks#pais=${state.cc}`, 'Bloquear este país'] : [`/blocks#operador=${state.asn}`, 'Bloquear este operador'];
  return el('a', { class: 'button plain', href, 'data-key': 'block' }, text);
}

// --- La frase que abre la página ---
let found = null; // el último resumen
let doors = null; // lo expuesto, con la consulta a la que responde
let problem = null;
let told = null; // la última frase que se ha puesto
const MARK = { calm: ['check', 'Todo en orden'], look: ['i', 'Para mirar'], bad: ['!', 'Problema'] };
function say() {
  if (!found && !problem) return;
  const narrowed = FILTERS.some((k) => state[k]);
  const v = narrowed && !problem ? null : headline({ problem, d: doors?.q === query() ? doors.d : null, name: service });
  const n = +(found?.s.totals.n ?? 0);
  // Con un filtro, o por otra entrada, lo que se ha preguntado es cuántos hay.
  const count = units(n);
  // Se mira cada pocos segundos: solo se toca si cambia, para que un lector de pantalla no lo repita.
  const title = v?.title ?? count[0].toUpperCase() + count.slice(1);
  if (title !== told || $('#said').className !== `said ${v?.state ?? ''}`) {
    told = title;
    $('#said').className = `said ${v?.state ?? ''}`;
    swap($('#said'), v?.state && el('span', { class: 'said-mark', role: 'img', 'aria-label': MARK[v.state][1] }, v.state === 'calm' ? icon('check') : MARK[v.state][0]), title);
  }
  const only = v?.hit && el('button', { type: 'button', class: 'plain', 'data-key': 'only', onclick: () => (v.hit.length === 1 ? setFilter('port', (v.hit[0].dest ?? v.hit[0]).from) : setFilter('exposed', 1)) }, 'Ver solo esos');
  $('#said-more').hidden = !v?.text && !only;
  swap($('#said-more'), v?.text, v?.text && only && ' ', only);
  if (!found) return;
  const { s, m } = found;
  const from = `${num(s.totals.ips)} IP en ${plural(s.totals.countries, 'país', 'países')}, ${PERIOD[state.range]}.${m.more ? ` El mapa dibuja las ${num(m.points.length)} con más ${entry.other ? 'detecciones' : 'intentos'}.` : ''}`;
  $('#t-from').hidden = !n; // «0 IP en 0 países» no dice nada
  swap($('#t-from'), ...(v ? [el('b', {}, num(n)), ` ${count.slice(count.indexOf(' ') + 1)} de ${from}`] : [`De ${from}`]));
}

// Exposición y cambios varían despacio: no hace falta pedirlos en cada refresco.
let extraAt = 0;
async function loadExtra(changed) {
  if (entry.other) return;
  if (!changed && Date.now() - extraAt < 60e3) return;
  extraAt = Date.now();
  const q = query();
  // El recuento por puerto abierto no depende del puerto que se esté filtrando.
  const wide = new URLSearchParams(q);
  wide.delete('port');
  wide.delete('exposed');
  $('#to-changes').href = `/analysis?range=${state.range === 'all' ? '30d' : state.range}#cambios`;
  const part = async (path, box, draw) => {
    try {
      const d = await api(path);
      if (q === query()) draw(d);
    } catch (e) {
      if (q === query()) swap(box, el('p', { class: 'error' }, e.message));
    }
  };
  await Promise.all([
    part(`/exposure?${wide}`, $('#exposure'), (d) => {
      doors = { q, d };
      say();
      drawExposure($('#exposure'), d, { ...state, setFilter });
    }),
    part(`/changes?${q}`, $('#changes'), (d) => swap($('#changes'), changesNodes(d, (f) => `/?range=${state.range}&${f}`))),
  ]);
}

let seq = 0;
let busy = false;
let failed = null; // el último fallo al cargar, que sigue a la vista hasta que se consiga
async function load(changed = false) {
  const mine = ++seq;
  busy = true;
  const q = query();
  // Cada filtro es un paso del historial: «atrás» lo deshace.
  if (location.search !== '?' + q) history[changed ? 'pushState' : 'replaceState'](null, '', '?' + q);
  document.querySelectorAll('[data-range]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.range === state.range));
  if (changed) $('#main').classList.add('loading');
  loadExtra(changed);
  try {
    const [m, s, r] = await Promise.all([api('/map?' + q), api('/summary?' + q), api('/recent?' + q)]);
    if (mine !== seq) return;
    for (const o of s.orgs) if (o.asn) orgNames.set(String(o.asn), o.org);
    const active = FILTERS.filter((k) => state[k]);
    $('#filters').hidden = !active.length;
    swap($('#filters'), active.map((k) => el('button', { type: 'button', 'data-key': k, onclick: () => setFilter(k, null), 'aria-label': `Quitar filtro ${names[k](state[k])}` }, names[k](state[k]), icon('x'))), blockLink(active));
    $('#pick-ips').href = pickLink();

    drawMap(m.points, q);
    drawRouter(m);
    since = s.since;
    found = { s, m };
    $('#legend-size').textContent = `Más ${entry.other ? 'detecciones' : 'intentos'}, punto mayor`;
    say();
    swap($('#insight'), insight(s));
    $('#insight').hidden = !$('#insight').childNodes.length;

    const step = { '1h': 300e3, '24h': 3600e3 }[state.range];
    const gaps = step ? { step, span: state.range === '1h' ? 3600e3 : 86400e3, since } : { days: { '7d': 7, '30d': 30 }[state.range], since };
    timeline(fillGaps(s.timeline, gaps), { ...(step ? byTime(step) : byDay), since });
    rank($('#ips'), s.ips.map((i) => ({ key: i.ip, before: flag(i.cc), label: i.ip, sub: country(i.cc), n: i.n, href: `/ip?ip=${i.ip}` })));
    $('#ports-title').textContent = s.targets?.length ? 'Qué buscaban' : 'Puertos buscados';
    if (s.targets?.length) rank($('#ports'), s.targets.map((t) => ({ key: t.target, label: t.target, sub: `${num(t.ips)} IP`, n: t.n })));
    else rank($('#ports'), s.ports.map((p) => ({ ...pick('port', p.dport), label: portName(p), sub: portInfo(p), n: p.n })));
    rank($('#countries'), s.countries.map((c) => ({ ...pick('cc', c.cc), before: flag(c.cc), label: country(c.cc), sub: `${num(c.ips)} IP`, n: c.n })));
    rank($('#orgs'), s.orgs.map((o) => ({ ...pick('asn', o.asn), label: o.org ?? 'Desconocido', sub: `${num(o.ips)} IP`, n: o.n })));
    recent = r;
    drawRecent();
    if (failed) warn(failed = null);
  } catch (e) {
    if (mine === seq) warn(failed = `No se han podido cargar los datos. ${e.message}`);
    if (!found && !problem) $('#said').textContent = 'Sin datos por ahora';
  } finally {
    if (mine === seq) {
      busy = false;
      $('#main').classList.remove('loading');
    }
  }
}

let paused = null;
// Lo que no se ha podido cargar va en el aviso; lo que falla en la protección es lo primero que dice la página.
function trouble(title, text, level) {
  problem = title ? { title, text, level } : null;
  $('#status').classList.toggle('off', !!title);
  say();
}
function warn(wrong) {
  const text = wrong ?? failed;
  $('#warning').hidden = !text;
  if ($('#warning').textContent !== (text ?? '')) $('#warning').textContent = text ?? '';
}

async function status() {
  try {
    const id = entry.id;
    const s = await api(`/status${entry.other ? `?entry=${id}` : ''}`);
    if (id !== entry.id) return;
    const age = (d) => (d ? (Date.now() - new Date(d)) / 1000 : Infinity);
    $('#t-blocks').textContent = s.blocks ? plural(s.blocks, 'bloqueo activo', 'bloqueos activos') : 'Ningún bloqueo activo';
    $('#status').textContent = paused ? `En pausa desde las ${time(paused)}` : entry.other ? (s.lastEvent ? `Última detección ${ago(s.lastEvent)}` : 'Aún sin detecciones') : s.lastEvent ? `Último intento ${ago(s.lastEvent)}` : 'Aún sin intentos';
    $('#setup-note').hidden = !s.start;
    if (s.start && !s.lastLine && s.crowdsec.ok) return trouble(null); // aún no hay nada conectado: no es un fallo
    // Lo que falle en el router no afecta a otra entrada: allí solo cuenta CrowdSec.
    if (entry.other) return s.crowdsec.ok ? trouble(null) : trouble('CrowdSec no responde', `No se puede bloquear ni ver detecciones. ${s.crowdsec.error}`);
    if (age(s.collectorBeat) > 60) trouble('Radar no está guardando los intentos', 'La parte que los recoge no responde. Reinicia el contenedor de Radar.');
    else if (age(s.lastLine) > 900) trouble(`Radar no recibe datos desde ${ago(s.lastLine)}`, 'El router no envía registros. Que no haya puntos nuevos no significa que no haya intentos.');
    else if (age(s.lastEvent) > 1800) trouble(`Ningún intento desde ${ago(s.lastEvent)}`, 'El router sí envía registros: puede que se haya perdido la regla que anota los intentos.', 'look');
    else if (!s.crowdsec.ok) trouble('CrowdSec no responde', `No se puede bloquear ni ver alertas. ${s.crowdsec.error}`);
    else if (!s.enforced) trouble('El router no confirma los bloqueos', NOT_ENFORCED.replace(/^.*?\. /, ''));
    else trouble(null);
  } catch (e) {
    trouble('No se puede consultar el estado', e.message);
  }
}

$('#setup-end').addEventListener('click', async () => {
  try {
    await api('/settings/start', { method: 'PUT', body: { ...(await api('/start')), open: false } });
    $('#setup-note').hidden = true;
    toast('No volverá a salir. La tienes en Ajustes, Sistema, Estado.');
  } catch (e) {
    toast(e.message, { error: true });
  }
});
$('#ranges').addEventListener('click', (e) => {
  if (e.target.dataset.range) {
    state.range = e.target.dataset.range;
    load(true);
  }
});
window.addEventListener('popstate', () => {
  Object.assign(state, fromUrl());
  entry.fromUrl();
  load(true);
  status();
});
$('#pause').addEventListener('click', (e) => {
  paused = paused ? null : new Date();
  e.currentTarget.textContent = paused ? 'Reanudar' : 'Pausar';
  $('#map').classList.toggle('paused', !!paused);
  arcs.pause(!!paused);
  if (!paused) load();
  status();
});
await load();
status();
// Si el servidor va lento no se le piden más cosas encima.
setInterval(() => !document.hidden && !paused && !busy && load(), 20e3);
setInterval(() => !document.hidden && status(), 15e3);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    if (!paused) load();
    status();
  }
});
