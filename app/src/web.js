import express from 'express';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { isIP } from 'node:net';
import * as config from './config.js';
import { pool, waitForDb, getState, follow, inTurn } from './db.js';
import { inspect, adopt } from './database.js';
import { parseTarget, formatTarget, refuseBlock, isPrivate } from './net.js';
import * as cs from './crowdsec.js';
import * as auth from './auth.js';
import * as telegram from './telegram.js';
import * as auto from './auto.js';
import * as jobs from './jobs.js';
import * as gate from './gate.js';
import * as tune from './tune.js';
import * as geobase from './geo.js';
import * as containers from './containers.js';
import * as version from './version.js';
import * as backup from './backup.js';
import * as places from './backup-places.js';
import { restoreBlocks } from './backup-data.js';
import { UNDONE } from '../public/history.js';
import * as own from './publicip.js';
import { manual } from './manual-pages.js';
import * as zones from './zones.js';
import * as lists from './lists.js';
import { changes, SPANS } from './changes.js';
import * as traffic from './traffic.js';
import { assets } from './assets.js';
import { exposedSql } from './exposure.js';
import { detections, sources } from './detections.js';
import { entryOf, mainEntry, gateEntry } from '../public/entries.js';
import * as view from './entryview.js';
import { lookup, forgetReputation } from './intel.js';
import { ZONE, BASE, setZone, followZone, usable } from './zone.js';
import { check as checkKey } from './reputation.js';
import { geocode } from './outside.js';
import { read, write, clean, copyEnv, hostName, isSection, badSeeds, placeNow, placeOf, noteOf, DURATIONS, LEVELS, RETENTION, TOTALS, consoleAt, finderAt } from './settings.js';
import { THEMES, themeId, variables } from '../public/themes.js';
import { langOf, fill, sendTexts } from './i18n.js';
import { valid } from '../public/coords.js';
import * as allow from './allow.js';

const { allowlist } = own;
// Por qué no se puede bloquear, con el nombre que lo protege si es por uno.
const refusal = async (value) => refuseBlock(value, await allowlist(), allow.nameOf(await allow.view()));
const PORT = +(process.env.PORT ?? 8120);
const SYSLOG_PORT = +(process.env.SYSLOG_PUBLIC ?? process.env.SYSLOG_PORT ?? 1514); // el que ve el router

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = express();
app.disable('x-powered-by');
// Solo se atiende por dirección IP o nombre de la red propia: así una web de fuera no puede hacer pasar
// su dominio por Radar (DNS rebinding). Los demás nombres se eligen en Ajustes.
let hosts = [];
const readHosts = async () => (hosts = (await read('system')).hosts);
const hostOf = (req) => String(req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
const always = (host) => host.startsWith('[') || isIP(host) || !host.includes('.') || /\.(local|lan|home\.arpa|ts\.net)$/.test(host);
app.use((req, res, next) => {
  const host = hostOf(req);
  if (always(host) || hosts.includes(host)) return next();
  res.status(421).type('text').send('Radar no conoce este nombre. Entra por la IP del servidor y añádelo en Ajustes, Sistema, General.');
});
app.use((req, res, next) => {
  // Solo Ajustes puede pedir imágenes fuera: el mapa de calles para situar el router.
  const tiles = req.path.startsWith('/settings') ? ' https://tile.openstreetmap.org' : '';
  res.set({
    'content-security-policy': `default-src 'self'; img-src 'self' data:${tiles}; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'`,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  });
  next();
});
app.use(express.json({ limit: '32kb' }));

// --- Sesión ---
const cookieOf = (req) => /(?:^|;\s*)radar=([^;]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '';
const cookie = (req, value, age) =>
  `radar=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`;
const h = (fn) => (req, res, next) =>
  fn(req, res, next).catch((e) => {
    if (e instanceof config.Invalid && !res.headersSent) return res.status(400).json({ error: e.message, field: e.field });
    console.error(req.method, req.path, e.message);
    if (!res.headersSent) res.status(500).json({ error: 'Error interno. Consulta el registro del contenedor.' });
    else res.destroy();
  });

// Freno a la fuerza bruta por dirección, para que un equipo no deje fuera a los demás, y otro global más alto.
const fails = new Map();
let total = 0;
setInterval(() => {
  total = Math.max(0, total - 4);
  for (const [k, n] of fails) n > 1 ? fails.set(k, n - 1) : fails.delete(k);
}, 30e3).unref();
const verify = (password, req, res) => guess(password, req, res, auth.checkPassword);
async function guess(password, req, res, check) {
  const from = req.socket.remoteAddress;
  if ((fails.get(from) ?? 0) >= 10 || total >= 100) return void res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
  if (typeof password !== 'string' || !password || password.length > 200) return false;
  fails.set(from, (fails.get(from) ?? 0) + 1); // se cuenta antes de comprobar, para que no sirva lanzar muchos a la vez
  total++;
  if (!(await check(password))) return false;
  // Mientras se comprobaba, la cuenta ha podido caducar.
  const n = (fails.get(from) ?? 0) - 1;
  n > 0 ? fails.set(from, n) : fails.delete(from);
  total = Math.max(0, total - 1);
  return true;
}
// Lo que cambia algo pide JSON: un formulario de otra web no puede enviarlo.
const jsonOnly = (req, res, next) => (req.is('application/json') ? next() : res.status(415).json({ error: 'Se esperaba JSON.' }));

// En una instalación recién hecha, la zona horaria es la del navegador con el que se entra por primera vez.
const isNew = async () => !(await pool.query("select exists(select 1 from ips where first_seen < now() - interval '1 day') old")).rows[0].old;
async function firstZone(zone) {
  if (!usable(zone) || (await read('system')).zone) return;
  if (await isNew()) setZone((await write('system', { ...(await read('system')), zone })).zone);
}
const badPassword = (v) => (typeof v !== 'string' || v.length < 8 ? 'La contraseña debe tener al menos 8 caracteres.' : v.length > 200 ? 'La contraseña es demasiado larga: el máximo son 200 caracteres.' : null);
app.get('/api/login', h(async (_, res) => res.set('cache-control', 'no-store').json({ first: await auth.pending() })));
// Primer acceso: con el código que sale en el registro del contenedor se elige la contraseña.
app.post('/api/first', jsonOnly, h(async (req, res) => {
  if (!(await auth.pending())) return res.status(409).json({ error: 'Radar ya tiene contraseña. Recarga la página para entrar.' });
  const bad = badPassword(req.body?.next);
  if (bad) return res.status(400).json({ error: bad, field: 'next' });
  const good = await guess(req.body.code, req, res, auth.checkCode);
  if (good === undefined) return;
  if (!good) return res.status(400).json({ error: 'Ese código no es correcto. Vale el último que haya salido en el registro.', field: 'code' });
  if (!(await auth.choose(req.body.next))) return res.status(409).json({ error: 'Alguien ha elegido la contraseña antes. Recarga la página para entrar.' });
  console.log('contraseña elegida en el primer acceso');
  const token = await auth.openSession(req.headers['user-agent']);
  await firstZone(req.body.zone).catch((e) => console.error('zona horaria:', e.message));
  // En una instalación nueva lo siguiente es la puesta en marcha. Si solo se ha restablecido la contraseña, no.
  const start = await isNew().then(async (yes) => yes && !(await read('start')).router && (await write('start', { open: true })).open).catch(() => false);
  res.set('set-cookie', cookie(req, token, auth.SESSION_S)).json({ ok: true, start });
}));
app.post('/api/login', jsonOnly, h(async (req, res) => {
  const before = await auth.passwordChanged();
  const good = await verify(req.body?.password, req, res);
  if (good === undefined) return;
  if (!good) return res.status(401).json({ error: 'Contraseña incorrecta.' });
  const token = await auth.openSession(req.headers['user-agent']);
  await firstZone(req.body.zone).catch((e) => console.error('zona horaria:', e.message));
  // Si la contraseña ha cambiado mientras se comprobaba la antigua, esa sesión no vale.
  if (String(await auth.passwordChanged()) !== String(before)) {
    await auth.dropSession(token);
    return res.status(401).json({ error: 'Contraseña incorrecta.' });
  }
  res.set('set-cookie', cookie(req, token, auth.SESSION_S)).json({ ok: true });
}));
app.post('/api/logout', jsonOnly, h(async (req, res) => {
  await auth.dropSession(cookieOf(req));
  res.set('set-cookie', cookie(req, '', 0)).json({ ok: true });
}));
app.get('/healthz', async (_, res) => {
  try {
    await pool.query('select 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});
// Las respuestas grandes, como la del mapa, van comprimidas: se piden cada pocos segundos, también desde el móvil.
const gzip = promisify(zlib.gzip);
app.use('/api', (req, res, next) => {
  if (req.acceptsEncodings('gzip', 'identity') !== 'gzip') return next();
  const plain = res.json.bind(res);
  res.json = (body) => {
    const text = JSON.stringify(body);
    if (!text || text.length < 2048) return plain(body);
    gzip(text, { level: 5 }).then((data) => {
      if (!res.destroyed) res.set({ 'content-encoding': 'gzip', vary: 'Accept-Encoding' }).type('json').send(data);
    }).catch((e) => {
      console.error('compresión:', e.message);
      if (!res.headersSent) plain(body);
    });
    return res;
  };
  next();
});
// El router recoge aquí la lista de países y operadores. Tiene su propia clave, no una sesión.
let picked = null;
app.get('/router/zones', h(async (req, res) => {
  if (!config.routerAllowed(/^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1])) return res.status(403).end();
  picked = new Date();
  const z = await zones.forRouter();
  if (req.query.v === z.version) return res.status(204).end();
  res.set({ 'content-type': 'application/gzip', 'cache-control': 'no-store' }).end(z.body);
}));
app.use('/api', h(async (req, res, next) => {
  res.set('cache-control', 'no-store');
  // Con la base de datos parada aún se puede volver a arrancar desde Estado, con una sesión que ya valía.
  req.session = await auth.findSession(cookieOf(req)).catch((e) => {
    if (req.path === '/containers' || req.path.startsWith('/containers/')) return auth.remembered(cookieOf(req));
    throw e;
  });
  if (!req.session) return res.status(401).json({ error: 'Sesión no iniciada.' });
  // SameSite=Strict más JSON obligatorio impiden que otra web lance acciones.
  if (req.method !== 'GET' && !req.is('application/json')) return res.status(415).json({ error: 'Se esperaba JSON.' });
  next();
}));

const ipParam = (req, res) => {
  // Una IPv6 con el nombre de su interfaz (fe80::1%eth0) no la admite la base de datos.
  if (isIP(req.params.ip) && !req.params.ip.includes('%')) return req.params.ip;
  res.status(400).json({ error: 'IP no válida.' });
  return null;
};

// --- Consultas por periodo ---
// La misma ventana, como condición sobre los intentos sueltos.
function within(range, a) {
  const r = traffic.RANGES[range];
  if (typeof r === 'string') return `${a}.ts > now()-interval '${r}'`;
  return typeof r === 'number' ? `${a}.ts >= ((now() at time zone '${ZONE}')::date-${r - 1})::timestamp at time zone '${ZONE}'` : null;
}
async function filters(req) {
  const range = Object.hasOwn(traffic.RANGES, req.query.range) ? req.query.range : '24h';
  const args = [];
  const list = [];
  // on: sobre qué trata la condición, los datos de la IP o el intento.
  const add = (on, sql, v) => {
    const x = `$${args.push(v)}`;
    list.push({ on, sql: (a) => sql(a, x) });
  };
  if (/^[A-Z]{2}$/.test(req.query.cc ?? '')) add('ip', (a, x) => `i.cc = ${x}`, req.query.cc);
  if (/^\d{1,10}$/.test(req.query.asn ?? '')) add('ip', (a, x) => `i.asn = ${x}`, view.asnOf(req.query.asn));
  if (/^\d{1,5}$/.test(req.query.port ?? '')) add('hit', (a, x) => `${a}.dport = ${x}`, +req.query.port);
  if (req.query.exposed === '1') {
    const { ports = [] } = (await getState('exposure'))?.value ?? {};
    list.push({ on: 'hit', sql: (a) => exposedSql(ports, a) });
  }
  // Cada consulta llama a su tabla de una forma: las condiciones se escriben con ese nombre.
  const where = (a) => list.map((f) => f.sql(a));
  const only = (on) => list.filter((f) => f.on === on).map((f) => f.sql('x'));
  const cond = { ip: only('ip'), hit: only('hit') };
  return { range, args, where, cond, key: `${range} ${JSON.stringify([cond, args])}` };
}

// Las consultas largas (semanas de intentos) no se repiten en cada refresco. Con stale, mientras se rehace una
// respuesta se sigue dando la anterior, si no pasa de esos segundos.
const memos = new Map();
async function memo(key, seconds, fn, stale = 0) {
  const old = memos.get(key);
  const age = old ? Date.now() - old.at : Infinity;
  if (age < seconds * 1000) return old.value;
  const value = fn();
  if (old && Date.now() - old.born < stale * 1000) {
    old.at = Date.now(); // que nadie más la rehaga a la vez; born no cambia, o con la base caída lo antiguo duraría siempre
    value.then(() => memos.set(key, { at: Date.now(), born: Date.now(), value }), (e) => console.error('consulta:', e.message));
    return old.value;
  }
  for (const [k, v] of memos) if (Date.now() - v.at > 3600e3 || memos.size > 200) memos.delete(k);
  memos.set(key, { at: Date.now(), born: Date.now(), value });
  value.catch(() => memos.delete(key));
  return value;
}

// Los bloqueos solo se dan por aplicados si el router lo ha confirmado hace poco (informa cada 5 min).
async function enforcement() {
  const s = (await getState('router'))?.value;
  const fresh = s && Date.now() - new Date(s.at) < 12 * 60e3;
  return { enforced: !!(fresh && s.bouncer && s.rule), router: s ?? null };
}

const regions = new Intl.DisplayNames(['es'], { type: 'region' });
const why = (e) => (e.message === 'fetch failed' ? 'No hay conexión con su contenedor.' : e.message);
let blockCache = { at: 0, list: [], error: null };
let asking = null;
function askBlocks() {
  const at = Date.now();
  const mine = cs.activeBlocks().then((list) => ({ at, list, error: null }), (e) => ({ at, list: blockCache.list, error: why(e) })).then((now) => {
    if (now.at >= blockCache.at) blockCache = now; // una respuesta que llega tarde no pisa a otra pedida después
    if (asking === mine) asking = null;
    return blockCache;
  });
  return (asking = mine);
}
// Tras un cambio (force) se pregunta siempre. Si no, varias peticiones a la vez comparten la pregunta, y con una
// respuesta de hace menos de un minuto nadie espera: se renueva por detrás.
async function blocks(force = false) {
  const age = Date.now() - blockCache.at;
  if (force) return askBlocks();
  if (age < 10e3) return blockCache;
  const next = asking ?? askBlocks();
  return age < 60e3 ? blockCache : next;
}
// Cada lista de bloqueos se interpreta una sola vez, no una por cada punto del mapa.
const indexes = new WeakMap();
function indexOf(list) {
  if (!indexes.has(list)) {
    const single = new Map();
    const ranges = [];
    for (const b of list) {
      const r = parseTarget(b.value);
      if (!r) continue;
      if (r.prefix === 32) single.set(r.start, b);
      else ranges.push({ r, b });
    }
    indexes.set(list, { find: (t) => (t.prefix === 32 && single.get(t.start)) || ranges.find(({ r }) => r.start <= t.start && t.end <= r.end)?.b });
  }
  return indexes.get(list);
}
function blockFor(ip, list, zoned = [], listed = []) {
  const t = parseTarget(ip);
  const own = t && indexOf(list).find(t);
  if (own || !t) return own || null;
  const z = zones.find(ip, zoned);
  if (z) return { value: z.key, zone: z.kind, name: z.name, until: z.until, created: z.since, reason: z.reason };
  const held = lists.holding(ip, listed);
  if (!held.length) return null;
  // Puede caer por varias listas, y no en todas las entradas.
  const at = [...new Map(held.flatMap((l) => l.entries).map((e) => [e.id, e])).values()];
  return { value: held[0].id, zone: 'list', name: held.map((l) => l.name).join(', '), many: held.length > 1, entries: at };
}
// Un bloqueo de país u operador lo confirma otro informe del router.
async function enforcementOf(block) {
  const e = await enforcement();
  if (block?.zone !== 'list') return block?.zone ? { ...e, enforced: e.enforced && (await zones.applied()).ok } : e;
  const [state, door, main] = await Promise.all([zones.applied(), gate.status(), read('entries').then(({ list }) => mainEntry(list)?.id)]);
  return { ...e, enforced: block.entries.every(({ id }) => (id === main ? e.enforced && state.ok : !!door?.ok)) };
}

// Antes del primer registro no hubo cero intentos: es que nadie miraba.
const firstSeen = () => memo('primero', 60, () => pool.query('select min(first_seen) since from ips').then((r) => r.rows[0].since));

// Las páginas del mapa y el análisis piden una entrada; sin ella, o con la del colector, valen las consultas de siempre.
const MAX_POINTS = 30000; // los de más intentos; si hay más, la página lo dice
// El mapa y el resumen salen de la misma consulta: se piden a la vez y se hace una sola vez.
const overview = ({ range, cond, args, key }) => (typeof traffic.RANGES[range] === 'string'
  ? memo(`todo ${key}`, 5, () => traffic.overview(range, cond, args, MAX_POINTS))
  : memo(`todo ${key}`, 30, () => traffic.overview(range, cond, args, MAX_POINTS), 180));
// Para el mapa: cada punto, y al final un 1 si está bloqueado.
const marked = (points, list, zoned, listed) => points.map((p) => (blockFor(p[0], list, zoned, listed) ? [...p, 1] : p));
app.get('/api/map', h(async (req, res) => {
  const [other, place, look, home, { list }] = await Promise.all([view.otherEntry(req.query.entry), read('place'), read('map'), getState('home'), read('entries')]);
  const at = (e) => { const p = placeOf(e?.id, place, list, home?.value); return p && { ...p, name: list.length > 1 && e ? e.name : null }; };
  if (other) {
    const [points, b, zoned, listed] = await Promise.all([view.points(other, req.query, MAX_POINTS + 1), blocks(), zones.active(), lists.cuttingAt(other.id)]);
    const more = points.length > MAX_POINTS;
    if (more) points.pop();
    return res.json({ points: marked(points, b.list, zoned, listed), more, home: at(other), arcs: look.arcs });
  }
  const [d, b, zoned, listed] = await Promise.all([overview(await filters(req)), blocks(), zones.active(), lists.cuttingAt(mainEntry(list)?.id)]);
  res.json({ points: marked(d.points, b.list, zoned, listed), more: d.more, home: at(mainEntry(list)), arcs: look.arcs });
}));

app.get('/api/summary', h(async (req, res) => {
  const other = await view.otherEntry(req.query.entry);
  if (other) return res.json(await view.summary(other, req.query));
  const [d, since] = await Promise.all([overview(await filters(req)), firstSeen()]);
  res.json({ since, totals: d.totals, countries: d.countries, ports: d.ports, orgs: d.orgs, ips: d.ips, timeline: d.timeline });
}));

app.get('/api/recent', h(async (req, res) => {
  const other = await view.otherEntry(req.query.entry);
  if (other) return res.json(await view.recent(other, req.query));
  const { range, args, where } = await filters(req);
  const time = within(range, 'e');
  const cond = where('e').join(' and ');
  // Sin filtros se cortan las 30 filas antes de cruzar tablas, que es mucho más rápido.
  const from = cond
    ? `from events e join ips i using (ip) where ${[cond, time].filter(Boolean).join(' and ')} order by e.id desc limit 30`
    : `from (select * from events e ${time ? `where ${time}` : ''} order by id desc limit 30) e join ips i using (ip) order by e.id desc`;
  const { rows } = await pool.query(`select e.id, e.ts, host(e.ip) ip, e.proto, e.dport, i.cc, i.org ${from}`, args);
  res.json(rows);
}));
const consoleLink = async () => (({ on, at }) => (on ? at : null))((await read('system')).console);
app.get('/api/status', h(async (req, res) => {
  const other = await view.otherEntry(req.query.entry);
  const [s, last, b, door, { on }, { list }] = await Promise.all([
    getState('collector'),
    other ? view.last(other) : pool.query('select max(ts) as last from events').then((r) => r.rows[0].last),
    blocks(), gate.status(), read('gate'), read('entries'),
  ]);
  res.json({
    collectorBeat: s?.updated ?? null,
    lastLine: s?.value?.lastLine ?? null,
    geo: s?.value?.geo ?? null,
    lastEvent: last, console: await consoleLink(), start: (await read('start')).open,
    door: door && { ...door, on }, proxies: [gateEntry(list)?.name].filter(Boolean),
    crowdsec: b.error ? { ok: false, error: b.error } : { ok: true },
    blocks: b.list.length + (await zones.list()).length + (await lists.cutting()).length, zones: await zones.applied(),
    ...(await enforcement()),
  });
}));

const IP_COLS = 'host(ip) ip,first_seen,last_seen,total,cc,city,lat,lon,asn,org,note';
app.get('/api/ip/:ip', h(async (req, res) => {
  const ip = ipParam(req, res);
  if (!ip) return;
  const [info, ports, count, b, zoned, listed] = await Promise.all([
    pool.query(`select ${IP_COLS} from ips where ip=$1`, [ip]),
    pool.query('select proto,dport,total,last_seen from ip_ports where ip=$1 order by total desc, last_seen desc limit 3', [ip]),
    pool.query('select count(*)::int n from ip_ports where ip=$1', [ip]),
    blocks(), zones.active(), lists.cutting(),
  ]);
  const seen = info.rows[0] ?? (await pool.query('select host(ip) ip, min(created) first_seen, max(created) last_seen, count(*)::int total, max(cc) cc, max(asn) asn, max(org) org, true elsewhere from detections where ip=$1 group by ip', [ip])).rows[0];
  if (!seen) return res.status(404).json({ error: 'No hay intentos registrados de esta IP.' });
  const block = blockFor(ip, b.list, zoned, listed);
  res.json({ ...seen, ports: ports.rows, portCount: count.rows[0].n, block, ...(await enforcementOf(block)) });
}));

app.get('/api/ip/:ip/full', h(async (req, res) => {
  const ip = ipParam(req, res);
  if (!ip) return;
  const [info, ports, count, days, hours, first, events, audit, neighbours, b, zoned, listed, alerts] = await Promise.all([
    pool.query(`select ${IP_COLS} from ips where ip=$1`, [ip]),
    pool.query('select proto,dport,total,first_seen,last_seen from ip_ports where ip=$1 order by total desc, last_seen desc limit 2000', [ip]),
    pool.query('select count(*)::int n from ip_ports where ip=$1', [ip]),
    pool.query('select day::text t, sum(total)::bigint n from daily where ip=$1 group by 1 order by 1', [ip]),
    pool.query("select date_trunc('hour',ts) t, count(*)::bigint n from events where ip=$1 and ts > now()-interval '25 hours' group by 1 order by 1", [ip]),
    firstSeen(),
    pool.query('select id,ts,proto,sport,dport from events where ip=$1 order by ts desc limit 200', [ip]),
    pool.query(`select ts,actor,action,target,duration,reason from audit
                where target = $1 or $1 = any(items) or case when target ~ '^[0-9.]+/[0-9]+$' then $1::inet <<= target::inet else false end order by ts desc limit 50`, [ip]),
    pool.query(`select host(ip) ip,total,last_seen from ips
                where ip <<= network(set_masklen($1::inet, case family($1::inet) when 4 then 24 else 64 end)) and ip <> $1::inet order by total desc limit 20`, [ip]),
    blocks(), zones.active(), lists.cutting(),
    cs.alertsFor(ip).catch((e) => ({ error: `CrowdSec no responde. ${why(e)}` })),
  ]);
  // Puede no haber llamado al router y sí haber entrado por otra parte.
  const seen = info.rows[0] ? null : (await pool.query('select min(created) first_seen, max(created) last_seen, max(cc) cc, max(asn) asn, max(org) org from detections where ip=$1', [ip])).rows[0];
  // Nunca vista: también se puede consultar y bloquear.
  const never = !info.rows[0] && !seen.first_seen;
  const { list: entries } = await read('entries');
  if (Array.isArray(alerts)) for (const a of alerts) a.entry = cs.isDetection(a) ? entryOf(a.source, entries) : null;
  const block = blockFor(ip, b.list, zoned, listed);
  res.json({
    ...(info.rows[0] ?? { ip, total: 0, lat: null, lon: null, city: null, note: null, ...seen, elsewhere: true }), never, own: isIP(ip) === 4 && isPrivate(ip), ports: ports.rows, portCount: count.rows[0].n, days: days.rows, hours: hours.rows, since: first, events: events.rows, audit: audit.rows,
    neighbours: neighbours.rows, block, alerts, ...(await enforcementOf(block)),
  });
}));

// --- Exposición, cambios y patrones ---
app.get('/api/exposure', h(async (req, res) => {
  const f = await filters(req);
  const state = (await getState('exposure'))?.value;
  if (!state) return res.json({ at: null, ports: [], n: 0, total: 0 });
  const { gone, ...report } = state;
  const tests = state.ports.map((p) => exposedSql([p], 'x'));
  const r = await memo(`abiertos ${f.key} ${tests}`, 30, () => traffic.toPorts(f.range, f.cond, f.args, tests, exposedSql(state.ports, 'x')), 180);
  res.json({ at: report.at, total: r.total, n: r.n, ports: state.ports.map((p, i) => ({ ...p, ...r.ports[i] })) });
}));
app.get('/api/changes', h(async (req, res) => {
  const { range, args, where } = await filters(req);
  const cond = where('e');
  const { retention } = await read('data');
  const found = await memo(`cambios ${range} ${cond} ${args} ${retention}`, { '1h': 30, '24h': 60 }[range] ?? 900, () => changes(range, cond, args, retention));
  res.json({ range: SPANS[range] ? range : null, ...found });
}));
app.get('/api/patterns', h(async (req, res) => {
  const days = [30, 90].includes(+req.query.days) ? +req.query.days : 3650;
  const other = await view.otherEntry(req.query.entry);
  if (other) return res.json(await view.patterns(other, days));
  const { args, where } = await filters(req);
  const cond = where('e').map((c) => 'and ' + c).join(' ');
  res.json(await memo(`patrones ${days} ${cond} ${args}`, 300, async () => {
    const [{ rows: hours }, { rows: [{ since }] }] = await Promise.all([
      pool.query({
        text: `select date_trunc('hour', e.ts) t, count(*)::int n, count(distinct e.ip)::int ips from events e join ips i using (ip)
               where e.ts > now() - interval '${days} days' ${cond} group by 1 order by 1`,
        values: args, rowMode: 'array',
      }),
      pool.query(`select min(ts) since from events where ts > now() - interval '${days} days'`),
    ]);
    return { since, hours };
  }));
}));
// Lista larga para elegir qué bloquear: IP, países u operadores del periodo.
app.get('/api/top', h(async (req, res) => {
  const { range, cond, args, key } = await filters(req);
  const kind = ['ip', 'cc', 'asn'].includes(req.query.kind) ? req.query.kind : 'ip';
  const [b, zoned, listed, { total, rows: seen }, home] = await Promise.all([
    blocks(), zones.active(), read('entries').then(({ list }) => lists.cuttingAt(mainEntry(list)?.id)), memo(`lista ${kind} ${key}`, 30, () => traffic.top(kind, range, cond, args), 180), getState('home'),
  ]);
  if (kind === 'ip') return res.json({ total, rows: seen.map((r) => ({ ...r, blocked: !!blockFor(r.key, b.list, zoned, listed) })) });
  const rows = [...seen];
  const size = await zones.sizes(kind, kind === 'cc' ? null : rows.map((r) => r.key));
  // De los países se ofrecen todos, también los que aún no han llamado.
  if (kind === 'cc') for (const key of size.keys()) if (!rows.some((r) => r.key === key)) rows.push({ key, n: 0, ips: 0 });
  res.json({
    total, home: home?.value.cc ?? null,
    rows: rows.map((r) => ({ ...r, nets: size.get(r.key)?.nets ?? 0, size: size.get(r.key)?.ips ?? 0, blocked: zoned.some((z) => z.kind === kind && z.key === r.key) })),
  });
}));

// Lo que supone bloquear un operador entero, para verlo antes de hacerlo.
app.get('/api/operator/:asn', h(async (req, res) => {
  const { asn } = req.params;
  if (!zones.isKey('asn', asn)) return res.status(400).json({ error: 'Operador no válido.' });
  const [size, { rows: [seen] }] = await Promise.all([
    zones.sizes('asn', [asn]),
    pool.query('select count(*)::int ips, coalesce(sum(total),0)::bigint n from ips where asn=$1', [view.asnOf(asn)]),
  ]);
  res.json({ ...seen, size: size.get(asn)?.ips ?? 0, nets: size.get(asn)?.nets ?? 0 });
}));

app.get('/api/containers', h(async (_, res) => res.json(await containers.view())));
app.post('/api/containers/:role', h(async (req, res) => res.json(await containers.act(req.params.role, req.body?.action))));
app.get('/api/entries', h(async (req, res) => {
  // El mapa y el análisis solo necesitan saber cuáles hay: lo demás obliga a esperar a CrowdSec.
  if (req.query.detail !== '1') {
    const { list } = await read('entries');
    return res.json({ entries: list, main: mainEntry(list)?.id ?? null, gate: gateEntry(list)?.id ?? null });
  }
  const [{ list }, seen, logs, ips] = await Promise.all([read('entries'), sources(), cs.logs(), own.publicIps()]);
  res.json({ ...seen, entries: list, own: ips, main: mainEntry(list)?.id ?? null, gate: gateEntry(list)?.id ?? null, logs: logs?.map((l) => ({ ...l, entry: entryOf(l.source, list).id })) ?? null });
}));
// Todo lo que tiene que cumplirse para que los bloqueos corten en el proxy inverso.
app.get('/api/gate', h(async (_, res) => {
  const [config, door, folder, { list }, auto, logs] = await Promise.all([read('gate'), gate.status(), gate.shared(), read('entries'), read('auto'), cs.logs()]);
  const proxies = [gateEntry(list)].filter(Boolean).map((e) => ({ id: e.id, name: e.name, guard: e.guard, lines: logs ? logs.filter((l) => entryOf(l.source, list).id === e.id).reduce((n, l) => n + l.read, 0) : null }));
  res.json({ config, door, folder, proxies, auto: auto.on, files: gate.files(config) });
}));
app.get('/api/detections', h(async (req, res) => {
  const one = (v, options) => (options.includes(v) ? v : options[0]);
  const s = (v, max) => String(typeof v === 'string' ? v : '').trim().slice(0, max);
  const by = one(req.query.by, ['ip', 'asn']);
  const [b, zoned, listed, block, errors] = await Promise.all([blocks(), zones.active(), lists.cutting(), read('auto'), jobs.jobErrors()]);
  const d = await detections({
    show: one(req.query.show, ['free', 'held', 'all']), held: (ip) => blockFor(ip, b.list, zoned, listed), by, range: one(req.query.range, ['24h', '7d', '30d', 'all']), sort: one(req.query.sort, ['last', 'n']), scenario: s(req.query.type, 120), entry: s(req.query.entry, 16), q: s(req.query.q, 60), limit: Math.min(500, Math.max(1, Math.trunc(+req.query.limit) || 50)),
  });
  for (const r of d.rows) r.block = by === 'ip' ? blockFor(r.ip, b.list, zoned, listed) : zoned.some((z) => z.kind === 'asn' && z.key === String(r.asn));
  res.json({ ...d, auto: block.on, error: errors.detections?.message ?? null });
}));

// Consulta fuera solo por IP que ya han llamado a la puerta, y solo al abrir su página.
app.get('/api/ip/:ip/intel', h(async (req, res) => {
  const ip = ipParam(req, res);
  if (!ip) return;
  // De una dirección de la red propia no se pregunta nada fuera.
  if (isIP(ip) === 4 ? isPrivate(ip) : !/^[23]/.test(ip)) return res.status(400).json({ error: 'Es una dirección de red privada: no hay nada que consultar.' });
  const { rows } = await pool.query('select asn from ips where ip=$1 union all (select max(asn) from detections where ip=$1 having count(*) > 0)', [ip]);
  rows.push({ asn: null });
  const [info, mine] = await Promise.all([
    lookup(ip, rows[0].asn, req.query.refresh === '1'),
    pool.query('select count(*)::int ips, sum(total)::bigint n from ips where asn=$1', [rows[0].asn]),
  ]);
  res.json({ ...info, asks: config.REPUTATION.filter((n) => config.reputation()[n]), mine: { asn: rows[0].asn, ...mine.rows[0] } });
}));

// Una red entera: quién ha llamado desde ella y si está bloqueada.
app.get('/api/net', h(async (req, res) => {
  const t = parseTarget(req.query.value);
  if (!t || t.prefix === 32) return res.status(400).json({ error: 'No es una red válida. Escribe, por ejemplo, 203.0.113.0/24.' });
  const value = formatTarget(t);
  const [ips, { rows: [sum] }, b, refused] = await Promise.all([
    pool.query('select host(ip) ip, cc, org, total, last_seen from ips where ip <<= $1::inet order by total desc limit 100', [value]),
    pool.query('select count(*)::int ips, coalesce(sum(total),0)::bigint n, max(last_seen) as last from ips where ip <<= $1::inet', [value]),
    blocks(), refusal(value),
  ]);
  const block = b.list.map((x) => ({ x, t: parseTarget(x.value) })).find(({ t: o }) => o && o.start <= t.start && o.end >= t.end)?.x ?? null;
  res.json({ value, size: 2 ** (32 - t.prefix), list: ips.rows, ...sum, block, refused, ...(await enforcementOf(block)) });
}));

app.post('/api/ip/:ip/note', h(async (req, res) => {
  const ip = ipParam(req, res);
  if (!ip) return;
  const note = String(req.body?.note ?? '').trim().slice(0, 2000);
  const { rowCount } = await pool.query('update ips set note=$2 where ip=$1', [ip, note || null]);
  if (!rowCount) return res.status(404).json({ error: 'Solo se pueden anotar las IP que han llamado a tu router.' });
  res.json({ ok: true });
}));

// --- Bloqueos ---
const log = (action, target, duration, reason, items) =>
  pool.query('insert into audit(actor,action,target,duration,reason,items) values($1,$2,$3,$4,$5,$6)', ['admin', action, target, duration ?? null, reason ?? null, items ?? null]);

// Lo que hace falta para volver a poner un bloqueo como estaba.
const kept = (b) => ({ value: b.value, reason: b.reason, until: new Date(Date.now() + cs.seconds(b.duration) * 1000) });
// Los bloqueos propios de estas direcciones. Si falta alguno en lo que se recuerda, puede ser de hace un momento: se pregunta otra vez.
async function present(values) {
  const of = ({ list }) => list.filter((b) => values.includes(b.value));
  const found = of(await blocks());
  return found.length === values.length ? found : of(await blocks(true));
}

app.get('/api/blocks', h(async (_, res) => {
  const [b, zoned, listed, state, audit, door, { on }, { list }] = await Promise.all([
    blocks(true), zones.active(true), lists.cutting(), zones.applied(),
    pool.query('select ts,actor,action,target,duration,reason,items from audit order by id desc limit 400'),
    gate.status(), read('gate'), read('entries'),
  ]);
  const shut = new Set(zoned.filter((z) => z.kind === 'cc').map((z) => z.key));
  const size = { cc: await zones.sizes('cc', null), asn: await zones.sizes('asn', zoned.filter((z) => z.kind === 'asn').map((z) => z.key)) };
  // Con casi todos los países bloqueados, lo que interesa es cuáles no lo están.
  const open = size.cc.size && shut.size > size.cc.size / 2 ? [...size.cc.keys()].filter((k) => !shut.has(k)) : null;
  res.json({
    open, home: (await getState('home'))?.value.cc ?? null, zones: zoned.map(({ ranges, cut, ...z }) => ({ ...z, nets: size[z.kind].get(z.key)?.nets ?? 0, ips: size[z.kind].get(z.key)?.ips ?? 0 })), applied: state,
    lists: listed.map(({ id, name, entries, nets, at }) => ({ id, name, at, nets, cut: entries.map((e) => e.id), entries: entries.map((e) => e.name), main: entries.some((e) => e.id === mainEntry(list)?.id) })),
    door: door && { ...door, on, names: [gateEntry(list)?.name].filter(Boolean) },
    console: await consoleLink(), blocks: b.list, error: b.error, audit: audit.rows, ...(await enforcement()),
  });
}));

app.post('/api/blocks', h(async (req, res) => {
  const refused = await refusal(req.body?.value);
  if (refused) return res.status(400).json({ error: refused });
  if (!Object.hasOwn(DURATIONS, req.body?.duration ?? '')) return res.status(400).json({ error: 'Duración no válida.' });
  const t = parseTarget(req.body.value);
  const value = formatTarget(t);
  const reason = String(req.body.reason ?? '').trim().slice(0, 200) || 'Bloqueo manual desde Radar';
  try {
    await cs.addBlock(value, t.prefix < 32, DURATIONS[req.body.duration], reason);
  } catch (e) {
    console.error('bloquear', value, e.message);
    return res.status(502).json({ error: `No se ha bloqueado. ${why(e)}` });
  }
  await log('bloquear', value, req.body.duration, reason);
  await blocks(true);
  res.json({ ok: true, value, ...(await enforcement()) });
}));

app.post('/api/blocks/bulk', h(async (req, res) => {
  const values = [...new Set(Array.isArray(req.body?.values) ? req.body.values.map(String) : [])];
  if (!values.length || values.length > 200) return res.status(400).json({ error: 'Elige entre 1 y 200 IP.' });
  if (!Object.hasOwn(DURATIONS, req.body?.duration ?? '')) return res.status(400).json({ error: 'Duración no válida.' });
  const safe = await allowlist();
  const skipped = values.filter((v) => refuseBlock(v, safe));
  const good = values.filter((v) => !skipped.includes(v)).map((v) => parseTarget(v));
  if (!good.length) return res.status(400).json({ error: await refusal(values[0]) });
  const reason = String(req.body.reason ?? '').trim().slice(0, 200) || 'Bloqueo manual de varias IP';
  const done = good.map(formatTarget);
  const before = await present(done); // los que ya lo estaban: al deshacer, siguen como antes
  try {
    await cs.addBlocks(good.map((t, i) => ({ value: done[i], isRange: t.prefix < 32, duration: DURATIONS[req.body.duration], reason })));
  } catch (e) {
    console.error('bloquear varias', e.message);
    return res.status(502).json({ error: `No se ha bloqueado ninguna. ${why(e)}` });
  }
  await pool.query("insert into audit(actor,action,target,duration,reason) select 'admin','bloquear',t,$1,$2 from unnest($3::text[]) t", [req.body.duration, reason, done]);
  await blocks(true);
  res.json({ done, skipped, undo: { blocks: before.map(kept) }, ...(await enforcement()) });
}));

app.delete('/api/blocks/bulk', h(async (req, res) => {
  const list = [...new Set(Array.isArray(req.body?.values) ? req.body.values.map(String) : [])].map(parseTarget);
  if (!list.length || list.length > 200 || list.includes(null)) return res.status(400).json({ error: 'Elige entre 1 y 200 bloqueos.' });
  const before = await present(list.map(formatTarget));
  const done = [];
  let error = null;
  // De ocho en ocho: de uno en uno sería lento, y todos a la vez, demasiado para CrowdSec.
  const todo = [...list];
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let t; !error && (t = todo.shift());) {
      try {
        if (await cs.removeBlock(formatTarget(t), t.prefix < 32)) done.push(formatTarget(t));
      } catch (e) {
        error = why(e);
      }
    }
  }));
  if (done.length) await pool.query("insert into audit(actor,action,target) select 'admin','desbloquear',t from unnest($1::text[]) t", [done]);
  await blocks(true);
  if (error) {
    console.error('desbloquear varios:', error);
    return res.status(502).json({ error: `${done.length ? `Solo se han desbloqueado ${done.length}` : 'No se ha desbloqueado nada'}. ${error}`, undo: { blocks: before.filter((b) => done.includes(b.value)).map(kept) } });
  }
  res.json({ done, undo: { blocks: before.filter((b) => done.includes(b.value)).map(kept) } });
}));

// --- Países y operadores enteros ---
// Medio mundo de golpe es una sola decisión: una línea en el historial, no doscientas.
async function logZones(action, list, duration, reason) {
  if (list.length > 10) return log(action, `varios:${list.length} ${list[0].kind === 'cc' ? 'países' : 'operadores'}`, duration, reason, list.map((z) => z.key));
  for (const z of list) await log(action, zones.targetOf(z), duration, reason ?? z.name);
}
app.post('/api/zones', h(async (req, res) => {
  const { kind, duration } = req.body ?? {};
  const keys = [...new Set(Array.isArray(req.body?.keys) ? req.body.keys.map(String) : [])];
  if (!keys.length || keys.length > 250 || !keys.every((k) => zones.isKey(kind, k))) return res.status(400).json({ error: 'Elige al menos un país o un operador.' });
  if (!Object.hasOwn(zones.ZONE_DURATIONS, duration ?? '')) return res.status(400).json({ error: 'Duración no válida.' });
  const size = await zones.sizes(kind, keys);
  if (keys.some((k) => !size.has(k))) return res.status(400).json({ error: 'Aún no se conocen las redes de lo que has elegido. Si acabas de actualizar Radar, espera un minuto.' });
  const home = (await getState('home'))?.value.cc;
  if (kind === 'cc' && keys.includes(home) && req.body.own !== true) return res.status(409).json({ error: 'Has elegido tu propio país: confirma que quieres bloquearlo.', own: true });
  const names = new Map(kind === 'cc' ? keys.map((k) => [k, regions.of(k)]) : (await pool.query('select asn::text k, max(org) org from (select asn,org from ips union all select asn,org from detections) x where asn = any($1::int[]) group by 1', [keys])).rows.map((r) => [r.k, r.org]));
  const reason = String(req.body.reason ?? '').trim().slice(0, 200) || null;
  const list = keys.map((key) => ({ kind, key, name: names.get(key) ?? `AS${key}`, reason }));
  try {
    await zones.add(list, duration);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    throw e;
  }
  await logZones('bloquear', list, duration, reason);
  res.json({ done: list, ...(await zones.applied()) });
}));
app.delete('/api/zones', h(async (req, res) => {
  const { kind, keys } = req.body ?? {};
  const gone = await zones.remove(kind, Array.isArray(keys) ? keys.map(String) : []);
  if (!gone.length) return res.status(404).json({ error: 'Ese bloqueo ya no está activo.' });
  await logZones('desbloquear', gone);
  res.json({ done: gone.map((z) => z.key), undo: { zones: gone } });
}));

app.delete('/api/blocks', h(async (req, res) => {
  const t = parseTarget(req.body?.value);
  if (!t) return res.status(400).json({ error: 'IP o rango no válido.' });
  const value = formatTarget(t);
  const [before] = await present([value]);
  let n;
  try {
    n = await cs.removeBlock(value, t.prefix < 32);
  } catch (e) {
    console.error('desbloquear', value, e.message);
    return res.status(502).json({ error: `No se ha desbloqueado. ${why(e)}` });
  }
  if (!n) return res.status(404).json({ error: `${value} no tiene un bloqueo activo.` });
  await log('desbloquear', value);
  await blocks(true);
  res.json({ ok: true, value, undo: { blocks: before ? [kept(before)] : [] } });
}));
// Deshacer un desbloqueo: vuelve con su motivo y hasta la misma fecha que tenía.
app.post('/api/blocks/undo', h(async (req, res) => {
  const { blocks: ips, zones: whole } = req.body ?? {};
  const old = { blocks: Array.isArray(ips) ? ips : [], zones: (Array.isArray(whole) ? whole : []).filter((z) => zones.isKey(z?.kind, String(z?.key))) };
  if (!(old.blocks.length || old.zones.length) || old.blocks.length > 1000 || old.zones.length > 300) return res.status(400).json({ error: 'No hay nada que deshacer.' });
  try {
    const r = await restoreBlocks(old, await allowlist(), UNDONE);
    if (r.zones) await logZones('bloquear', r.back, null, UNDONE);
    await blocks(true);
    res.json({ done: r.ips + r.zones, ...(await enforcement()) });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    console.error('deshacer', e.message);
    res.status(502).json({ error: `No se ha podido deshacer. ${why(e)}` });
  }
}));

// --- Listas públicas ---
// Dónde pueden cortar y si quien corta confirma que está al día.
async function listsView() {
  const [v, { list }, door, { on }, state, e] = await Promise.all([lists.view(), read('entries'), gate.status(), read('gate'), zones.applied(), enforcement()]);
  const main = mainEntry(list);
  const places = lists.cutters(list).map((x) => (x === main ? { id: x.id, name: x.name, main: true, able: true, ok: e.enforced && state.ok } : { id: x.id, name: x.name, main: false, able: !!door && on, ok: !!door?.ok }));
  return { ...v, places, left: state.left };
}
// En el historial, «/» es de una red.
const logList = (action, name, where) => log(action, `lista:${name.replaceAll('/', '-')}`, action === 'bloquear' ? 'siempre' : null, where);
const entryNames = async (ids) => (await read('entries')).list.filter((e) => ids.includes(e.id)).map((e) => e.name).join(', ');
const listOf = async (id) => (await lists.sources()).find((l) => l.id === id);
const notList = (res) => res.status(404).json({ error: 'Esa lista no existe.' });
app.get('/api/lists', h(async (_, res) => res.json(await listsView())));
app.get('/api/lists/sources', h(async (_, res) => res.json(await lists.panel())));
app.put('/api/lists/sources', h(async (req, res) => {
  if (typeof req.body?.auto !== 'boolean') return res.status(400).json({ error: 'Falta decir si se actualizan solas.' });
  await lists.setAuto(req.body.auto);
  res.json(await lists.panel());
}));
app.post('/api/lists/update', h(async (req, res) => {
  const { id } = req.body ?? {};
  if (id !== undefined && !(typeof id === 'string' && (await lists.isList(id)))) return notList(res);
  const started = await lists.updateNow(id);
  res.status(202).json({ started, ...(await lists.panel()) });
}));
app.post('/api/lists/recover', h(async (_, res) => {
  await lists.recover();
  res.json(await lists.panel());
}));
app.post('/api/lists/sources/:id/original', h(async (req, res) => {
  if (!(await lists.isList(req.params.id))) return notList(res);
  await lists.original(req.params.id);
  res.json(await lists.panel());
}));
app.post('/api/lists/sources', h(async (req, res) => {
  const done = await lists.add(req.body);
  console.log(`listas: añadida ${done.id}, ${done.nets} redes`);
  res.json({ ...done, ...(await lists.panel()) });
}));
app.put('/api/lists/sources/:id', h(async (req, res) => {
  if (!(await lists.isList(req.params.id))) return notList(res);
  res.json({ ...(await lists.edit(req.params.id, req.body)), ...(await lists.panel()) });
}));
app.delete('/api/lists/sources/:id', h(async (req, res) => {
  const old = await listOf(req.params.id);
  if (!old) return notList(res);
  await lists.drop(old.id);
  if (old.cut.length) await logList('desbloquear', old.name, `En ${await entryNames(old.cut)}`);
  if (old.cut.length && gate.enabled()) gate.sync();
  res.json(await lists.panel());
}));
app.get('/api/lists/:id', h(async (req, res) => ((await lists.isList(req.params.id)) ? res.json(await lists.who(req.params.id)) : notList(res))));
app.put('/api/lists/:id', h(async (req, res) => {
  const old = await listOf(req.params.id);
  if (!old) return notList(res);
  const { on, cut } = req.body ?? {};
  if (typeof on !== 'boolean' && !Array.isArray(cut)) return res.status(400).json({ error: 'Falta decir qué hacer con la lista.' });
  if (typeof on === 'boolean') {
    await lists.choose(old.id, on);
    if (!on && old.cut.length) await logList('desbloquear', old.name, `En ${await entryNames(old.cut)}`);
  } else {
    const { list } = await read('entries');
    const door = gateEntry(list);
    if (door && door !== mainEntry(list) && cut.includes(door.id) && !old.cut.includes(door.id) && !(gate.enabled() && (await read('gate')).on)) return res.status(400).json({ error: `El filtro de ${door.name} no está activado. Actívalo en Ajustes, Entradas.` });
    const { added, removed } = await lists.setCut(old.id, cut);
    if (added.length) await logList('bloquear', old.name, `En ${await entryNames(added)}`);
    if (removed.length) await logList('desbloquear', old.name, `En ${await entryNames(removed)}`);
    if (gate.enabled()) gate.sync();
  }
  res.json(await listsView());
}));
app.post('/api/lists/check', h(async (req, res) => {
  const r = await lists.check(req.body?.ip);
  return r ? res.json(r) : res.status(400).json({ error: 'Escribe una IP completa, como 203.0.113.7.' });
}));

// --- Ajustes ---
app.get('/api/settings', h(async (req, res) => {
  const [theme, alerts, block, data, look, place, home, never, sessions, changed, errors, entries, door] = await Promise.all([
    read('theme'), read('alerts'), read('auto'), read('data'), read('map'), read('place'), getState('home'), allow.view(), auth.listSessions(req.session), auth.passwordChanged(), jobs.jobErrors(), read('entries'), gate.status(),
  ]);
  const { ip, ...detected } = home?.value ?? {};
  const main = mainEntry(entries.list)?.id ?? null;
  // De qué entradas llega una señal continua, que es lo que permite avisar de que se ha cortado.
  const beats = [main, door && gateEntry(entries.list)?.id].filter(Boolean);
  res.json({ theme, alerts, auto: block, data, entries, main, gate: gateEntry(entries.list)?.id ?? null, beats, ports: (await read('ports')).list, system: { ...(await read('system')), using: ZONE, base: BASE }, finder: await read('finder'), map: look, place: placeNow(place, entries.list), detected: detected.lat != null ? detected : null, allow: never, own: await own.publicIps(), telegram: telegram.configured(), sessions, passwordChanged: changed, errors });
}));
app.put('/api/settings/:section', h(async (req, res) => {
  const { section } = req.params;
  if (!isSection(section) || ['allow', 'containers', 'lists', 'backup'].includes(section)) return res.status(404).json({ error: 'No existe.' });
  if (section === 'place' && [req.body, ...Object.values(req.body?.own ?? {})].some((p) => p?.lat != null && !valid(p.lat, p.lon))) return res.status(400).json({ error: 'Las coordenadas no son válidas.' });
  if (section === 'system') {
    const { zone, console: c, hosts: names } = req.body ?? {};
    if (Array.isArray(names)) {
      const bad = names.find((x) => !hostName(x));
      if (bad !== undefined) return res.status(400).json({ error: `«${String(bad).slice(0, 60)}» no es un nombre válido. Escribe uno como radar.ejemplo.net.`, field: 'hosts' });
      if (names.length > 20) return res.status(400).json({ error: 'El máximo son 20 nombres.', field: 'hosts' });
      const mine = hostOf(req);
      if (!always(mine) && !names.map(hostName).includes(mine)) return res.status(400).json({ error: `Ahora mismo estás entrando por ${mine}. Para quitarlo, entra antes por la IP del servidor.`, field: 'hosts' });
    }
    // Node y PostgreSQL llevan cada uno su lista de zonas: tiene que conocerla también la base de datos.
    if (zone && !(usable(zone) && (await pool.query('select now() at time zone $1', [zone]).catch(() => null)))) return res.status(400).json({ error: 'Esa zona horaria no existe. Prueba con Europe/Madrid o UTC.', field: 'zone' });
    if (c?.at != null && !consoleAt(c.at)) return res.status(400).json({ error: 'Escribe un puerto, como 8121, o una dirección que empiece por http:// o https://.', field: 'console' });
  }
  if (section === 'start') {
    const c = clean('start', req.body);
    if (req.body?.address && !c.address) return res.status(400).json({ error: 'Escribe la dirección de tu router, como 192.168.1.1.', field: 'address' });
    const bad = Object.keys(c.folders).find((k) => req.body?.folders?.[k] && !c.folders[k]);
    if (bad) return res.status(400).json({ error: 'La carpeta debe ser una ruta completa, como /opt/proxy/logs, sin espacios.', field: bad });
  }
  if (section === 'gate') {
    const b = req.body ?? {};
    const c = clean('gate', b);
    if (b.folder && !c.folder) return res.status(400).json({ error: 'La carpeta debe ser una ruta completa, como /opt/nginx-pm/config, sin espacios.', field: 'folder' });
    if (c.container !== b.container) return res.status(400).json({ error: 'Ese nombre de contenedor no es válido.', field: 'container' });
    if (b.early && (c.port !== +b.port || c.inner !== +b.inner)) return res.status(400).json({ error: 'Los puertos deben ser distintos y estar entre 1024 y 65535.', field: 'port' });
  }
  if (section === 'finder' && req.body?.mode === 'own') {
    // Radar va a preguntar ahí desde dentro de la red, y le llegarán las direcciones que se busquen: por eso pide la contraseña.
    const at = finderAt(req.body.at);
    if (!at) return res.status(400).json({ error: 'Escribe la dirección completa, como http://192.168.1.20:8080.', field: 'at' });
    const now = await read('finder');
    if (now.mode !== 'own' || now.at !== at) {
      if (!(await confirmed(req, res))) return;
      const bad = await geocode('Madrid', at).then(() => null, (e) => e.message);
      if (bad) return res.status(400).json({ error: `No se ha guardado: ese servidor ${bad}.`, field: 'at' });
    }
  }
  // Lo que no venga en la petición se queda como estaba.
  const saved = await write(section, ['data', 'system'].includes(section) ? { ...(await read(section)), ...req.body } : req.body);
  if (section === 'system') hosts = saved.hosts;
  if (section === 'system' && setZone(saved.zone)) memos.clear();
  if (section === 'gate' && gate.enabled()) gate.sync();
  if (section === 'entries' && tune.enabled()) tune.sync();
  if (section === 'entries') await Promise.race([own.refresh(settle), new Promise((r) => setTimeout(r, 6000))]); // con su IP pública ya mirada, si da tiempo
  console.log(`ajustes: ${section} ${section === 'theme' ? saved.id : section === 'place' ? (saved.mode === 'each' ? 'una por entrada' : 'la misma para todas') : JSON.stringify(saved)}`);
  res.json(saved);
}));

// La dirección viaja en el cuerpo y no se anota en ningún registro propio.
app.post('/api/geocode', h(async (req, res) => {
  const q = String(req.body?.q ?? '').trim().slice(0, 200);
  if (q.length < 3) return res.status(400).json({ error: 'Escribe una dirección o un lugar.' });
  const { mode, at } = await read('finder');
  if (mode === 'off') return res.status(400).json({ error: 'El buscador está apagado. Escribe las coordenadas o pulsa en el mapa.' });
  try {
    res.json(await geocode(q, mode === 'own' ? at : ''));
  } catch (e) {
    res.status(502).json({ error: `No se ha podido buscar: ${mode === 'own' ? 'tu servidor' : 'OpenStreetMap'} ${e.message}.` });
  }
}));

// Cambiar quién entra o a dónde van los datos pide la contraseña, no solo una sesión abierta.
async function confirmed(req, res) {
  // La página manda antes el cambio sin ella: así se sabe si el resto está bien antes de pedirla.
  if (req.body?.current === undefined) {
    res.status(400).json({ error: 'Escribe tu contraseña.', field: 'current' });
    return false;
  }
  const good = await verify(req.body?.current, req, res);
  // No es un 401: la sesión es válida, lo que falla es el campo.
  if (good === false) res.status(400).json({ error: 'La contraseña actual no es correcta.', field: 'current' });
  return !!good;
}
// Cuál es el que Radar no ha podido reconocer. Los botones actúan sobre él: por eso pide la contraseña.
app.put('/api/containers/:role', h(async (req, res) => {
  await containers.verify(req.params.role, req.body?.name);
  if (!(await confirmed(req, res))) return;
  await containers.pick(req.params.role, req.body.name);
  res.json(await containers.view());
}));
app.post('/api/password', h(async (req, res) => {
  const next = req.body?.next;
  const bad = badPassword(next);
  if (bad) return res.status(400).json({ error: bad, field: 'next' });
  if (next === req.body.current) return res.status(400).json({ error: 'La contraseña nueva es igual que la actual.', field: 'next' });
  if (!(await confirmed(req, res))) return;
  await auth.setPassword(next);
  const closed = await auth.closeOthers(req.session);
  // La sesión propia se renueva: una copia de la cookie anterior deja de valer.
  res.set('set-cookie', cookie(req, await auth.openSession(req.headers['user-agent']), auth.SESSION_S));
  await auth.dropSession(cookieOf(req));
  console.log(`contraseña cambiada, ${closed} sesiones cerradas`);
  res.json({ ok: true, closed });
}));
app.delete('/api/sessions', h(async (req, res) => {
  const n = req.body?.others === true ? await auth.closeOthers(req.session) : await auth.closeSession(String(req.body?.id ?? ''));
  res.json({ closed: n });
}));

app.get('/api/telegram', h(async (_, res) => res.json(await telegram.info())));
app.post('/api/telegram/test', h(async (_, res) => {
  try {
    await telegram.send('✅ Los avisos te llegarán por aquí.');
    res.json({ ok: true });
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
}));

// --- Conexiones: base de datos, Telegram y origen de los registros. Las claves nunca se devuelven. ---
const publicDb = ({ password, ...c }) => ({ ...c, hasPassword: !!password });
const mustSave = () => {
  if (!config.writable()) throw new config.Invalid('Radar no puede guardar la configuración: revisa los permisos de la carpeta «config».');
};
// Lo de la puesta en marcha que no se sabe por otro lado.
app.get('/api/start', h(async (_, res) => {
  const [start, place, { list }, home, { on }] = await Promise.all([read('start'), read('place'), read('entries'), getState('home'), read('auto')]);
  res.json({ ...start, placed: list.every((e) => placeOf(e.id, place, list, home?.value)), auto: on });
}));
app.get('/api/setup', h(async (_, res) => {
  const { token, ...tg } = config.telegram();
  const { password, ...lapi } = config.crowdsec();
  const { key, next } = config.router();
  res.json({
    crowdsec: { ...lapi, hasPassword: !!password },
    router: { has: !!key, waiting: !!next, picked },
    senders: config.senders(),
    writable: config.writable(),
    db: { ...publicDb(config.db()), from: config.dbFrom(), initial: publicDb(config.defaultDb()) },
    telegram: { ...tg, hasToken: !!token, from: config.telegramFrom() },
    reputation: Object.fromEntries(config.REPUTATION.map((n) => [n, !!config.reputation()[n]])),
    source: { ...config.source(), from: config.sourceFrom(), files: config.inputFiles(), port: SYSLOG_PORT, zone: BASE },
    reading: (({ position, ...s }) => s)((await getState('collector'))?.value?.source ?? {}),
  });
}));
app.get('/api/setup/db', h(async (_, res) => res.json(await inspect(config.db()))));
app.post('/api/setup/db/test', h(async (req, res) => res.json(await inspect(config.cleanDb(req.body)))));
app.post('/api/setup/db/initial', h(async (_, res) => res.json(await inspect(config.defaultDb()))));
async function changeDb(req, res, cfg, value) {
  mustSave();
  if (!(await confirmed(req, res))) return;
  const found = await inspect(cfg);
  // Quien confirma tiene que saber qué hay al otro lado.
  if (found.kind !== 'same' && req.body?.kind !== found.kind) return res.status(409).json({ error: 'Comprueba la conexión otra vez antes de cambiar.', found });
  await adopt(cfg, found.kind, req.session);
  config.save('db', value);
  console.log(`ajustes: base de datos ${value ? 'propia' : 'de .env'} (${found.kind})`);
  res.json({ ...publicDb(config.db()), from: config.dbFrom(), found });
}
app.put('/api/setup/db', h(async (req, res) => {
  const cfg = config.cleanDb(req.body);
  await changeDb(req, res, cfg, cfg);
}));
app.delete('/api/setup/db', h((req, res) => changeDb(req, res, config.defaultDb(), null)));

const viaTelegram = (fn) => h(async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (e instanceof config.Invalid) throw e;
    res.status(502).json({ error: e.message });
  }
});
app.post('/api/setup/telegram/chats', viaTelegram(async (req, res) => res.json(await telegram.chats(config.cleanToken(req.body?.token)))));
app.put('/api/setup/telegram', viaTelegram(async (req, res) => {
  mustSave();
  const next = config.cleanTelegram(req.body);
  if (!(await confirmed(req, res))) return;
  const info = await telegram.check(next);
  config.save('telegram', next);
  console.log('ajustes: bot de Telegram cambiado');
  res.json(info);
}));
app.delete('/api/setup/telegram', h(async (req, res) => {
  mustSave();
  if (!(await confirmed(req, res))) return;
  config.save('telegram', null);
  res.json(await telegram.info());
}));

// Las claves de reputación se guardan de una en una; aquí tampoco se devuelven.
const keyName = (req) => {
  if (!config.REPUTATION.includes(req.body?.name)) throw new config.Invalid('Ese servicio no existe.');
  return req.body.name;
};
async function changeKey(name, key) {
  const { [name]: _, ...rest } = config.reputation();
  const next = key ? { ...rest, [name]: key } : rest;
  config.save('reputation', Object.keys(next).length ? next : null);
  await forgetReputation();
  console.log(`ajustes: clave de ${name} ${key ? 'guardada' : 'quitada'}`);
}
app.put('/api/setup/reputation', h(async (req, res) => {
  mustSave();
  const name = keyName(req);
  const key = config.cleanKey(req.body.key, name);
  await checkKey(name, key);
  await changeKey(name, key);
  res.json({ ok: true });
}));
app.delete('/api/setup/reputation', h(async (req, res) => {
  mustSave();
  await changeKey(keyName(req), null);
  res.json({ ok: true });
}));

// --- CrowdSec y la clave del router ---
app.post('/api/setup/crowdsec/test', h(async (req, res) => res.json(await cs.check(config.cleanCrowdsec(req.body)))));
app.get('/api/setup/crowdsec', h(async (_, res) => {
  try {
    res.json(await cs.check(config.crowdsec()));
  } catch (e) {
    res.status(502).json({ error: config.crowdsec().password ? e.message : 'Falta la contraseña: Radar aún no puede entrar.' });
  }
}));
app.put('/api/setup/crowdsec', h(async (req, res) => {
  mustSave();
  const next = config.cleanCrowdsec(req.body);
  if (!(await confirmed(req, res))) return;
  const found = await cs.check(next);
  config.save('crowdsec', next);
  console.log(`ajustes: conexión con CrowdSec cambiada (${new URL(next.url).host})`);
  await blocks(true);
  res.json(found);
}));
// La clave solo se enseña aquí, al crearla.
app.post('/api/setup/router', h(async (req, res) => {
  mustSave();
  if (!(await confirmed(req, res))) return;
  const key = config.newRouterKey();
  console.log('ajustes: clave nueva para el router');
  res.json({ key, waiting: !!config.router().next });
}));
app.put('/api/setup/senders', h(async (req, res) => {
  mustSave();
  const next = config.cleanSenders(req.body?.list);
  config.save('senders', next);
  console.log(`ajustes: pueden enviar registros ${next.list.join(', ') || 'todos'}`);
  res.json(next.list);
}));

// --- Base de geolocalización: se descarga aparte y la página pregunta cómo va. ---
app.get('/api/geo', h(async (_, res) => res.json(await geobase.view())));
app.post('/api/geo/update', h(async (_, res) => {
  geobase.run();
  res.status(202).json(await geobase.view());
}));

// --- Versiones nuevas. Actualizar cambia el programa entero: por eso pide la contraseña. ---
app.get('/api/update', h(async (_, res) => res.json(await version.view())));
app.post('/api/update/check', h(async (_, res) => {
  await version.check().catch(() => {}); // el motivo va en la respuesta
  res.json(await version.view());
}));
app.post('/api/update/hide', h(async (req, res) => {
  await version.hide(req.body?.v);
  res.json({ ok: true });
}));
app.post('/api/update', h(async (req, res) => {
  await version.ready();
  if (!(await confirmed(req, res))) return;
  res.status(202).json(await version.run());
}));

// --- Copias de seguridad ---
// Elegir a dónde van, con qué se cifran o qué se recupera pide la contraseña de Radar: en ellas va todo lo que sabe de tu red.
app.get('/api/backup', h(async (_, res) => res.json(await backup.view())));
app.get('/api/backup/copies', h(async (_, res) => res.json(await backup.copies().catch((e) => { throw e instanceof config.Invalid ? e : new config.Invalid(e.message); }))));
app.put('/api/backup/plan', h(async (req, res) => {
  await backup.setPlan(req.body);
  res.json(await backup.view());
}));
// Un destino que no funciona no es un fallo de Radar: se dice tal cual.
const placing = (fn) => h(async (req, res) => {
  try {
    if ((await fn(req, res)) === false) return;
  } catch (e) {
    throw e instanceof config.Invalid ? e : new config.Invalid(e.message);
  }
  res.json(await backup.view());
});
app.post('/api/backup/place', placing(async (req, res) => {
  places.cleanPlace(req.body);
  if (!(await confirmed(req, res))) return false;
  await backup.setPlace(() => places.choose(req.body));
}));
app.post('/api/backup/account', h(async (req, res) => {
  try {
    res.json(await places.connect(req.body ?? {}));
  } catch (e) {
    throw e instanceof config.Invalid ? e : new config.Invalid(e.message);
  }
}));
app.post('/api/backup/account/finish', placing(async (req, res) => {
  places.checkBack(req.body?.address);
  if (!(await confirmed(req, res))) return false;
  await backup.setPlace(() => places.finish(req.body));
}));
app.put('/api/backup/password', placing(async (req, res) => {
  if (req.body?.next) config.cleanBackupPassword(req.body.next);
  if (!(await confirmed(req, res))) return false;
  backup.setPassword(req.body.next);
}));
app.post('/api/backup/run', h(async (_, res) => res.status(202).json({ id: backup.start() })));
app.post('/api/backup/open', h(async (req, res) => res.status(202).json({ id: backup.open(req.body ?? {}) })));
app.post('/api/backup/restore', h(async (req, res) => {
  backup.check(req.body ?? {});
  if (!(await confirmed(req, res))) return;
  res.status(202).json({ id: backup.restore(req.body) });
}));
app.delete('/api/backup/copies', placing((req) => backup.drop(req.body?.name)));
app.get('/api/backup/copies/:name', h(async (req, res) => {
  const from = backup.download(req.params.name);
  // Si falla antes de empezar se puede decir; después solo queda cortar.
  from.once('error', (e) => { console.error('copias: descarga:', e.message); res.headersSent ? res.destroy() : res.status(404).json({ error: 'Esa copia ya no está.' }); });
  from.once('readable', () => {
    if (res.headersSent) return;
    res.set({ 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${req.params.name}"`, 'cache-control': 'no-store' });
    from.pipe(res);
  });
  res.on('close', () => from.destroy());
}));

// --- Lo que se ajusta de CrowdSec. Contesta cuando CrowdSec lo ha aceptado, y puede tardar medio minuto. ---
app.get('/api/tune', h(async (_, res) => res.json(await tune.view())));
app.put('/api/tune/rules', h(async (req, res) => {
  await tune.setRules(req.body?.rules);
  console.log(`ajustes: límites de CrowdSec ${req.body?.rules ? 'cambiados' : 'iniciales'}`);
  res.json({ ok: true });
}));
app.put('/api/tune/keep', h(async (req, res) => {
  await tune.setKeep(req.body?.keep);
  console.log(`ajustes: retención de alertas de CrowdSec ${req.body?.keep ? 'cambiada' : 'inicial'}`);
  res.json({ ok: true });
}));
app.put('/api/tune/logs/:entry', h(async (req, res) => {
  await tune.setLogs(req.params.entry, req.body?.logs);
  console.log(`ajustes: registros que lee CrowdSec de ${req.params.entry}`);
  res.json({ ok: true });
}));

app.put('/api/setup/source', h(async (req, res) => {
  mustSave();
  const next = config.cleanSource(req.body);
  if (next.mode === 'file' && !existsSync(path.join(config.INPUT_DIR, next.file))) throw new config.Invalid('Ese fichero ya no está en la carpeta «entrada».', 'file');
  config.save('source', next);
  console.log(`ajustes: origen ${JSON.stringify(next)}`);
  res.json(next);
}));
app.delete('/api/setup/source', h(async (_, res) => {
  mustSave();
  config.save('source', null);
  res.json(config.source());
}));

app.get('/api/auto/preview', h(async (req, res) => {
  const level = Object.hasOwn(LEVELS, req.query.level ?? '') ? req.query.level : 'media';
  try {
    const found = await auto.candidates(level);
    const again = [...(await auto.streaks(found.map((e) => e.ip))).values()].filter(Boolean).length;
    res.json({ n: found.length, again, sample: found.slice(0, 5).map((e) => ({ ip: e.ip, n: e.n, names: [...e.names] })) });
  } catch (e) {
    res.status(502).json({ error: `CrowdSec no responde. ${why(e)}` });
  }
}));

// Lo que nunca se bloquea: vale para los bloqueos automáticos y para los manuales.
const changeAllow = inTurn();
// Si algo de lo protegido estaba bloqueado, se desbloquea ya.
async function release(...targets) {
  const safe = targets.map(parseTarget);
  const unblocked = [];
  const b = await blocks(true);
  let failed = false;
  for (const x of b.list) {
    const r = parseTarget(x.value);
    if (!r || !safe.some((t) => r.start <= t.end && t.start <= r.end)) continue;
    try {
      if (await cs.removeBlock(x.value, r.prefix < 32)) {
        await log('desbloquear', x.value, null, 'Añadida a las protegidas');
        unblocked.push(x.value);
      }
    } catch (e) {
      failed = true;
      console.error('desbloquear', x.value, e.message);
    }
  }
  if (unblocked.length) await blocks(true);
  return { unblocked, checked: !b.error && !failed };
}
// Si una IP pública propia, o la de un nombre protegido, ha cambiado y la nueva estaba bloqueada, se libera sin esperar a nadie.
const freed = new Set();
async function settle() {
  const now = [...(await own.publicIps()), ...(await allow.view())].flatMap((x) => x.ips ?? []);
  for (const ip of freed) if (!now.includes(ip)) freed.delete(ip); // puede volver, y haberse bloqueado entretanto
  for (const ip of now) {
    if (freed.has(ip)) continue;
    const { unblocked, checked } = await release(ip);
    if (checked) freed.add(ip);
    if (unblocked.length) console.log(`desbloqueada ${unblocked}: contiene una IP pública propia o la de un nombre protegido`);
  }
}
// Los nombres se preguntan al DNS cada pocos minutos. Se pregunta fuera del turno, para que nadie espere al DNS para guardar.
async function followNames() {
  const found = await allow.lookUp(await allow.followed());
  await changeAllow(() => allow.record(found));
}
async function saveAllow(req, res, old) {
  const { error, field, item } = allow.parse(req.body, old);
  if (error) return res.status(400).json({ error, field });
  const { list } = await read('allow');
  if (item.value !== old?.value && list.some((y) => y.value === item.value)) return res.status(400).json({ error: `${item.value} ya está en la lista.` });
  if (!old && list.length >= 200) return res.status(400).json({ error: 'La lista está llena: el máximo son 200.' });
  const fresh = item.value !== old?.value;
  const name = fresh && allow.isName(item.value) ? await allow.check(item.value) : null;
  if (name?.error) return res.status(400).json({ error: name.error });
  await allow.save(old ? list.map((y) => (y.value === old.value ? item : y)) : [...list, item]);
  if (name) await allow.record(name.found);
  const shown = (await allow.view()).find((x) => x.value === item.value);
  res.json({ ...shown, ...(fresh ? await release(...(name?.ips ?? [item.value])) : { unblocked: [], checked: true }) });
}
app.post('/api/allow', h((req, res) => changeAllow(() => saveAllow(req, res, null))));
// Cambia la nota, la caducidad o la propia dirección, sin que pierda su sitio en la lista.
app.put('/api/allow', h((req, res) => changeAllow(async () => {
  const old = (await read('allow')).list.find((y) => y.value === String(req.body?.old ?? ''));
  if (!old) return res.status(404).json({ error: 'Ya no está en la lista.' });
  return saveAllow(req, res, old);
})));
app.delete('/api/allow', h((req, res) => changeAllow(async () => {
  const { list } = await read('allow');
  if (!list.some((x) => x.value === req.body?.value)) return res.status(404).json({ error: 'No está en la lista.' });
  await allow.save(list.filter((x) => x.value !== req.body.value));
  res.json({ ok: true });
})));

app.get('/api/data', h(async (_, res) => {
  const [size, events, summaries, older, olderTotals] = await Promise.all([
    pool.query('select pg_database_size(current_database())::bigint total'),
    pool.query("select count(*)::bigint n, min(ts) oldest, pg_total_relation_size('events')::bigint bytes from events"),
    pool.query("select count(*)::bigint n, min(day)::text oldest, (pg_total_relation_size('daily')+pg_total_relation_size('ip_ports')+pg_total_relation_size('ips'))::bigint bytes from daily"),
    pool.query(`select ${RETENTION.map((d) => `count(*) filter (where ts < now()-interval '${d} days')::bigint "${d}"`).join(',')} from events`),
    pool.query(`select ${TOTALS.filter(Boolean).map((d) => `count(*) filter (where day < (now() at time zone '${ZONE}')::date - ${d})::bigint "${d}"`).join(',')} from daily`),
  ]);
  res.json({ total: size.rows[0].total, events: events.rows[0], summaries: summaries.rows[0], older: older.rows[0], olderTotals: olderTotals.rows[0] });
}));

// CSV para Excel en español. Un texto que empiece por = + - @ se neutraliza: podría ejecutarse como fórmula.
const cell = (v) => {
  if (v == null) return '';
  let s = v instanceof Date ? v.toLocaleString('sv-SE') : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};
// Espera a que el navegador recoja lo enviado, o a que se vaya, sin dejar avisos pendientes de un lote a otro.
const drained = (res) => new Promise((done) => {
  if (res.destroyed) return done();
  const end = () => {
    res.off('drain', end).off('close', end);
    done();
  };
  res.on('drain', end).on('close', end);
});
const EXPORTS = {
  intentos: {
    head: ['id', 'fecha', 'ip', 'protocolo', 'puerto', 'pais', 'ciudad', 'operador'],
    sql: `select e.id, e.ts, host(e.ip) ip, e.proto, e.dport, i.cc, i.city, i.org from events e join ips i using (ip)
          where e.id > $1 and e.ts > now() - make_interval(days => $2) order by e.id limit 5000`,
    first: 0,
  },
  ips: {
    head: ['ip', 'intentos', 'primer_intento', 'ultimo_intento', 'pais', 'ciudad', 'asn', 'operador', 'nota'],
    sql: `select host(ip) ip, total, first_seen, last_seen, cc, city, asn, org, note from ips
          where ip > $1::inet and last_seen > now() - make_interval(days => $2) order by ips.ip limit 5000`,
    first: '0.0.0.0',
  },
};
app.get('/api/export/:what.csv', h(async (req, res) => {
  const x = Object.hasOwn(EXPORTS, req.params.what) && EXPORTS[req.params.what];
  if (!x) return res.status(404).json({ error: 'No existe.' });
  const days = [1, 7, 30, 365].includes(+req.query.days) ? +req.query.days : 7;
  res.set({ 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="radar-${req.params.what}-${new Date().toLocaleDateString('sv-SE')}.csv"` });
  res.write('\ufeff' + x.head.join(';') + '\r\n');
  // Por lotes, para no cargar en memoria cientos de miles de filas.
  for (let last = x.first; ;) {
    const { rows } = await pool.query({ text: x.sql, values: [last, days], rowMode: 'array' });
    if (!rows.length || res.destroyed) break;
    last = rows.at(-1)[0];
    if (!res.write(rows.map((r) => r.map(cell).join(';') + '\r\n').join(''))) await drained(res);
    if (rows.length < 5000) break;
  }
  res.end();
}));

app.use('/api', (_, res) => res.status(404).json({ error: 'No existe.' }));

// --- Ficheros ---
const mod = (p) => path.join(root, 'node_modules', p);
app.use(assets(path.join(root, 'public'), {
  '/vendor/leaflet/': mod('leaflet/dist'), '/vendor/cluster/': mod('leaflet.markercluster/dist'), '/vendor/topojson/': mod('topojson-client/dist'),
  '/vendor/flags/': mod('flag-icons/flags/4x3'), '/vendor/atlas/': mod('world-atlas'),
}, { live: !!process.env.DEV_PREFIX, dynamic: ['/theme.css', '/ports.js', '/texts.js', '/changelog.js'], langOf, fill }));
// El tema elegido; con ?id= lo sirve sin colores propios, para la vista previa de los ajustes.
app.get('/theme.css', h(async (req, res) => {
  let theme = { id: 'default', colors: {} };
  if (Object.hasOwn(THEMES, req.query.id ?? '')) theme.id = req.query.id;
  else theme = await read('theme').catch(() => theme); // sin base de datos, el de siempre
  const vars = Object.entries(variables(theme.id, theme.colors?.[theme.id])).map(([k, v]) => `${k}:${v}`).join(';');
  const css = await fs.readFile(path.join(root, 'public/themes', `${themeId(theme.id)}.css`), 'utf8');
  res.set('cache-control', 'no-cache').type('css').send(`${css}\n:root{${vars}}\n`);
}));
// El idioma y sus textos, como módulo. No llevan datos de nadie: la página de entrada también los necesita.
app.get('/texts.js', sendTexts);
// Los nombres de puertos y la zona horaria de Ajustes, como módulo para todas las páginas. Sin sesión, van vacíos.
app.get('/ports.js', h(async (req, res) => {
  const mine = await auth.findSession(cookieOf(req)).catch(() => null);
  const list = mine ? (await read('ports')).list : [];
  res.set('cache-control', 'no-store').type('js').send(`export const OWN = ${JSON.stringify(Object.fromEntries(list.map((p) => [p.port, p.name]))).replaceAll('<', '\\u003c')};\nexport const ZONE = ${JSON.stringify(mine ? ZONE : '')};\n`);
}));
app.get('/changelog.js', h(async (req, res) => ((await auth.findSession(cookieOf(req)).catch(() => auth.remembered(cookieOf(req)))) ? res.set('cache-control', 'no-cache').sendFile(path.join(root, 'public/changelog.js'), { cacheControl: false }) : res.status(401).end())));
app.use(manual); // no lleva datos de nadie: se lee también sin haber entrado, por si el problema es ese
// Una petición mal formada no escribe la traza entera en el registro.
app.use((e, req, res, next) => {
  if (res.headersSent) return next(e);
  res.status(e.status ?? 500).json({ error: 'Petición no válida.' });
});

follow(() => {
  memos.clear(); // lo calculado es de la base de datos anterior
  waitForDb().then(() => auth.setup()).then(auth.prepare).then(readHosts).catch((e) => console.error('base de datos:', e.message));
});
config.copyEnv(['telegram', 'crowdsec', 'router']);
await waitForDb();
await copyEnv();
await readHosts();
await followZone(async () => (await read('system')).zone, () => memos.clear());
await auth.setup();
await auth.prepare();
if (process.env.RADAR_JOBS === 'on') {
  jobs.start();
  if (gate.enabled()) gate.start();
  if (tune.enabled()) tune.start();
  containers.start();
  own.start(async () => { await followNames(); await settle(); });
  setInterval(() => changeAllow(() => allow.expire()).catch((e) => console.error('nunca bloquear:', e.message)), 60e3).unref();
  geobase.start();
  version.start();
  backup.follow();
  zones.prepare();
  setInterval(zones.prepare, 3600e3).unref(); // por si la base se cambia a mano
}
lists.start();
if (badSeeds.length) console.error('ALLOWLIST: hay entradas no válidas que NO protegen nada');
const server = app.listen(PORT, process.env.HOST || undefined, () => console.log(`web en el puerto ${PORT}`));
// El mapa en directo mantiene su conexión siempre abierta: a los 2 segundos se corta lo que quede, sin esperar a que Docker lo mate.
const stop = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};
for (const sig of ['SIGTERM', 'SIGINT', 'disconnect']) process.on(sig, stop); // «disconnect»: el proceso principal ya no está
