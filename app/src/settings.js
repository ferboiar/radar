import { pool, getState, setState } from './db.js';
import { parseTarget, formatTarget, PRIVATE, TAILSCALE } from './net.js';
import { themeId, ownColors, THEMES } from '../public/themes.js';
import { valid } from '../public/coords.js';
import { cleanEntries, mainEntry } from '../public/entries.js';
import { usable } from './zone.js';
import { cleanLists } from './lists-catalog.js';

// La copia de desarrollo usa la misma base de datos: con un prefijo no toca los ajustes reales.
export const PREFIX = /^[a-z_]*$/.test(process.env.DEV_PREFIX ?? '') ? process.env.DEV_PREFIX ?? '' : 'dev_';
const key = (section) => `${PREFIX}settings.${section}`;

export const RETENTION = [30, 90, 180, 365];
export const TOTALS = [365, 730, 1825, 0]; // días; 0 es siempre
export const LEVELS = { alta: 1, media: 2, baja: 4 }; // detecciones en 24 h
export const DURATIONS = { '4h': '4h', '24h': '24h', '7d': '168h', '30d': '720h', '1y': '8760h' };
// A quien repite se le sube un escalón cada vez, hasta el último. Nunca más: muchas IP cambian de dueño.
export const STEPS = { '4h': '4h', '24h': '24h', '7d': '168h', '30d': '720h', '90d': '2160h' };
const ids = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string' && /^[a-z0-9]{1,16}$/.test(x)))].slice(0, 20) : null);
const pick = (v, options, fallback) => (options.includes(v) ? v : fallback);

// Va dentro de órdenes de consola: solo letras, números y separadores.
const folder = (v) => typeof v === 'string' && /^(\/[\w.-]+)+\/?$/.test(v) && v.length <= 200 && !/\/\.\.?(\/|$)/.test(v);
const free = (p) => Number.isInteger(p) && p >= 1024 && p <= 65535;
const ports = (port, inner) => (free(port) && free(inner) && port !== inner ? { port, inner } : { port: 4443, inner: 4444 });

// La consola de CrowdSec: un puerto de esta misma máquina o una dirección completa.
export const consoleAt = (v) => (typeof v === 'string' && v.length <= 200 && (/^https?:\/\/[^\s"'<>]+$/.test(v) || (/^\d{1,5}$/.test(v) && +v > 0 && +v < 65536)) ? v : null);
// Un servidor Nominatim propio, que puede estar en la red de casa. Sin usuario, contraseña ni parámetros.
export function finderAt(v) {
  if (typeof v !== 'string' || v.length > 300 || !/^https?:\/\/[^\s"'<>\\]+$/i.test(v.trim())) return null;
  try {
    const u = new URL(v.trim());
    return u.username || u.password || u.search || u.hash ? null : u.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}
const CONSOLE = process.env.RADAR_CONSOLE ?? '8121'; // lo que diga la instalación, hasta que se elija en Ajustes

// El nombre de un contenedor, como lo admite Docker.
export const BOX_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;

const point = (v) => (valid(v.lat, v.lon) ? { lat: +v.lat.toFixed(6), lon: +v.lon.toFixed(6) } : { lat: null, lon: null });
// Lo de ALLOWLIST solo es el punto de partida: en cuanto se guarda la lista, manda ella.
const words = (v) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const FIRST = words(process.env.ALLOWLIST);
// Un nombre con punto por el que se entra a la web. Se admite pegar la dirección entera del navegador.
export function hostName(v) {
  const name = String(v ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/:].*$/, '').replace(/\.$/, '');
  return name.length <= 253 && /^([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(name) ? name : null;
}
export const noteOf = (v) => (typeof v === 'string' ? v.replace(/[\0-\x1f\x7f]/g, ' ').trim().slice(0, 60) : '');

// Cada apartado sabe rellenar lo que falte y descartar lo que no valga.
const SECTIONS = {
  theme: (v) => ({
    id: themeId(v.id),
    colors: Object.fromEntries(Object.keys(THEMES).map((id) => [id, ownColors(id, v.colors?.[id])])),
  }),
  alerts: (v) => ({
    silent: { on: !!v.silent?.on, minutes: pick(+v.silent?.minutes, [15, 30, 60], 15), entries: ids(v.silent?.entries) }, // sin elegir, solo la del router
    peak: { on: !!v.peak?.on, factor: pick(+v.peak?.factor, [3, 5, 10], 5) },
    weekly: { on: !!v.weekly?.on },
    exposure: { on: v.exposure?.on !== false },
    version: { on: v.version?.on !== false },
    backup: { on: v.backup?.on !== false },
    lists: { on: v.lists?.on !== false, days: pick(+v.lists?.days, [3, 7, 30], 3) }, // una lista que bloquea deja de actualizarse
  }),
  auto: (v) => ({
    on: !!v.on,
    level: pick(v.level, Object.keys(LEVELS), 'media'),
    duration: pick(v.duration, Object.keys(DURATIONS), '24h'),
    // Quien ya lo tenía ajustado antes de que existiera lo encuentra apagado: actualizar no cambia lo que se bloquea.
    grow: typeof v.grow === 'boolean' ? v.grow : !v.level,
  }),
  map: (v) => ({ arcs: v.arcs !== false }),
  geo: (v) => ({ auto: v.auto === true }),
  lists: cleanLists,
  // «one»: el mismo sitio para todas las entradas (lat, lon). «each»: uno por entrada (own). Sin modo es de una
  // versión anterior, cuando solo se situaba el router.
  place: (v) => ({
    mode: pick(v.mode, ['one', 'each'], null), ...point(v),
    own: Object.fromEntries(Object.entries(v.own ?? {}).filter(([id, p]) => /^[a-z0-9]{1,16}$/.test(id) && valid(p?.lat, p?.lon)).slice(0, 20).map(([id, p]) => [id, point(p)])),
  }),
  // Puerta en el proxy inverso. Con esto se preparan sus ficheros y las órdenes para instalarla.
  gate: (v) => ({
    on: v.on !== false,
    folder: folder(v.folder) ? v.folder.replace(/\/+$/, '') : '',
    container: /^[\w][\w.-]{0,63}$/.test(v.container ?? '') ? v.container : 'nginx-pm',
    early: v.early === true, // cortar antes del cifrado: obliga a mover un puerto del proxy
    ...ports(+v.port, +v.inner),
  }),
  entries: (v) => ({ list: cleanEntries(v.list) }),
  // La puesta en marcha: si está a medias, qué ha dicho que tiene y lo que hace falta para escribirle las órdenes.
  start: (v) => ({
    open: v.open === true,
    router: pick(v.router, ['openwrt', 'other', 'none'], ''),
    extra: ['proxy', 'honeypot'].filter((x) => Array.isArray(v.extra) && v.extra.includes(x)),
    address: typeof v.address === 'string' && v.address.length <= 253 && /^[a-zA-Z0-9]([\w.-]*[a-zA-Z0-9])?$/.test(v.address) ? v.address : '',
    folders: Object.fromEntries(['proxy', 'honeypot'].map((x) => [x, folder(v.folders?.[x]) ? v.folders[x].replace(/\/+$/, '') : ''])),
  }),
  data: (v) => ({ retention: pick(+v.retention, RETENTION, 90), totals: pick(v.totals == null ? null : +v.totals, TOTALS, 365) }),
  // Nombres propios de puertos, para los servicios que no usan el suyo habitual.
  ports: (v) => ({
    list: (Array.isArray(v.list) ? v.list : []).map((p) => ({ port: +p?.port, name: String(p?.name ?? '').trim().slice(0, 30) }))
      .filter((p, i, a) => p.name && Number.isInteger(p.port) && p.port > 0 && p.port < 65536 && a.findIndex((x) => x.port === p.port) === i).slice(0, 50),
  }),
  // Sin zona elegida vale la de arranque.
  system: (v) => ({
    zone: usable(v.zone) ? v.zone : '',
    hosts: [...new Set((Array.isArray(v.hosts) ? v.hosts : words(process.env.RADAR_HOSTS)).map(hostName).filter(Boolean))].slice(0, 20),
    console: { on: typeof v.console?.on === 'boolean' ? v.console.on : !!consoleAt(CONSOLE), at: consoleAt(v.console?.at) ?? consoleAt(CONSOLE) ?? '8121' },
  }),
  // Quién busca las direcciones al situar una entrada: OpenStreetMap, un servidor propio o nadie.
  finder: (v) => {
    const at = finderAt(v.at) ?? '';
    return { mode: v.mode === 'off' || (v.mode === 'own' && at) ? v.mode : 'osm', at };
  },
  // Las copias de seguridad: qué, cuándo y cuántas. El destino y su contraseña van en config.json.
  backup: (v) => ({
    on: v.on === true, every: pick(v.every, ['week', 'month'], 'week'),
    days: (() => { const d = [...new Set((Array.isArray(v.days) ? v.days : []).map(Number))].filter((n) => Number.isInteger(n) && n >= 1 && n <= 7).sort(); return d.length ? d : [7]; })(), // 1 es lunes
    day: Number.isInteger(+v.day) && +v.day >= 1 && +v.day <= 31 ? +v.day : 1, // 31 es el último del mes
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(v.time ?? '') ? v.time : '04:30',
    parts: (() => { const p = ['config', 'blocks', 'history'].filter((x) => (Array.isArray(v.parts) ? v.parts : ['config', 'blocks', 'history']).includes(x)); return p.length ? p : ['config']; })(),
    gzip: v.gzip !== false, keep: Number.isInteger(+v.keep) && +v.keep >= 1 && +v.keep <= 5 ? +v.keep : 3,
  }),
  update: (v) => ({ auto: v.auto !== false }), // buscar versiones nuevas cada día
  // Los contenedores se reconocen solos. Aquí solo está lo que se haya tenido que preguntar, y para qué conexión: si cambia,
  // se vuelve a mirar. Sin nombre, esa pieza no va en un contenedor de este servidor.
  containers: (v) => ({ picked: Object.fromEntries(['crowdsec', 'db', 'console'].map((role) => [role, v.picked?.[role]]).filter(([, p]) => typeof p?.at === 'string' && p.at.length <= 300 && (p.name === '' || BOX_NAME.test(p.name ?? ''))).map(([role, { at, name }]) => [role, { at, name }])) }),
  // Empieza con las redes privadas. Hasta la 0.18 estaban fijas, con la de Tailscale: quien viene de ahí las conserva todas.
  allow: (v) => ({
    seeded: true, nets: true,
    list: [...(v.seeded ? [] : FIRST), ...(Array.isArray(v.list) ? v.list : []), ...(v.nets ? [] : [...PRIVATE, ...(Array.isArray(v.list) ? [TAILSCALE] : [])].map(([value, note]) => ({ value, note })))].map((x) => {
      const t = parseTarget(x?.value ?? x);
      const until = Date.parse(x?.until ?? '');
      return { value: t ? t.prefix >= 8 && formatTarget(t) : hostName(x?.value ?? x), note: noteOf(x?.note), ...(until && { until: new Date(until).toISOString() }) };
    }).filter((x) => x.value)
      .filter((x, i, a) => a.findIndex((y) => y.value === x.value) === i).slice(0, 200),
  }),
};
export const isSection = (s) => Object.hasOwn(SECTIONS, s);
export const clean = (section, value) => SECTIONS[section](value ?? {});
export const read = async (section) => SECTIONS[section]((await getState(key(section)))?.value ?? {});
export async function write(section, value) {
  const next = clean(section, value);
  await setState(pool, key(section), next);
  return next;
}

// Lo que solo estaba en .env se guarda aquí una vez, para que se pueda quitar de allí.
export async function copyEnv() {
  const [system, allow] = await Promise.all(['system', 'allow'].map(async (s) => (await getState(key(s)))?.value ?? {}));
  if (process.env.RADAR_HOSTS && !Array.isArray(system.hosts)) await setState(pool, key('system'), { ...system, hosts: clean('system', {}).hosts });
  if (FIRST.length && !allow.seeded) await write('allow', allow);
}

export const badSeeds = FIRST.filter((x) => !parseTarget(x) && !hostName(x));

// Dónde está cada entrada en el mapa. Lo de antes era el sitio del router: pasa a ser el de su entrada.
export function placeNow(place, entries) {
  const main = mainEntry(entries)?.id;
  if (place.mode) return place;
  return { mode: 'each', lat: null, lon: null, own: place.lat != null && main ? { [main]: { lat: place.lat, lon: place.lon } } : {} };
}
// home: el lugar aproximado de la IP pública del router. Sirve para su entrada, o para todas si comparten sitio.
export function placeOf(id, place, entries, home) {
  const p = placeNow(place, entries);
  const near = home?.lat != null ? { lat: home.lat, lon: home.lon, city: home.city } : null;
  if (p.mode === 'one') return p.lat != null ? { lat: p.lat, lon: p.lon } : near;
  return p.own[id] ?? (id === mainEntry(entries)?.id ? near : null);
}
