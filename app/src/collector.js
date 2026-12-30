import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import * as config from './config.js';
import { pool, waitForDb, setState, getState, follow } from './db.js';
import { startSource } from './source.js';
import { parseLine, parseHeader, parseStatus, parseReport, isNew, saneMark, Dedup } from './parse.js';
import { mergeExposure } from './exposure.js';
import { isPrivate } from './net.js';
import { prune } from './totals.js';
import { read } from './settings.js';
import { followZone } from './zone.js';
import { aggregate, store, relocate } from './store.js';
import * as geodb from './geodb.js';

const PORT = +(process.env.SYSLOG_PORT ?? 1514);
const LOG_FILE = process.env.ROUTER_LOG ?? '/logs/router.log';
const LOG_MAX = 20 * 1024 * 1024;
const MAX_QUEUE = 50000;
const MAX_PER_MINUTE = 6000; // el router anota como mucho 40 por segundo

config.copyEnv(['senders']);
const STARTED = new Date().toISOString();
let queue = [];
let mark = null;
let dropped = 0;
let lastLine = null;
let flushing = false;
let homeIp = null; // la IP pública del router, para situarlo en el mapa
let homeAt = 0;
let minute = { at: 0, n: 0 };
// Los partes del router se guardan con el lote: solo el último de cada clase, por muchos que lleguen.
const pending = new Map();
const dedup = new Dedup();

await geodb.load();
if (geodb.missing().length) console.error('falta la base de geolocalización: se descarga desde Ajustes, Sistema, General');
// Se puede cambiar desde la web con el colector en marcha.
async function newBase() {
  if (!(await geodb.load())) return;
  homeIp = null; // el router se vuelve a situar con el siguiente registro
  const n = await relocate(pool, geodb.geo);
  console.log(`base de geolocalización nueva: ${n} IP han cambiado de sitio o de operador`);
}

// Copia del registro del router que lee CrowdSec.
fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
let logSize = fs.existsSync(LOG_FILE) ? fs.statSync(LOG_FILE).size : 0;
let logBuf = [];
function writeLog() {
  if (!logBuf.length) return;
  const data = logBuf.join('');
  logBuf = [];
  try {
    if (logSize > LOG_MAX) {
      fs.renameSync(LOG_FILE, `${LOG_FILE}.1`);
      logSize = 0;
    }
    fs.appendFileSync(LOG_FILE, data);
    logSize += Buffer.byteLength(data);
  } catch (e) {
    console.error('no se pudo escribir el log:', e.message);
  }
}

// El lugar aproximado, para el mapa, y la propia IP, para no bloquearla nunca. Si el operador la cambia, se recalcula solo.
function situate(ip) {
  if (Date.now() - homeAt < 60e3) return;
  homeAt = Date.now();
  homeIp = ip;
  const { lat, lon, city, cc } = geodb.geo(ip);
  setState(pool, 'home', { ip, lat, lon, city, cc }).catch((e) => {
    homeIp = null; // se reintenta con el siguiente registro
    console.error('ubicación del router:', e.message);
  });
}

async function saveReport({ zones, exposed, at }) {
  if (zones) await setState(pool, 'router.zones', zones);
  else await setState(pool, 'exposure', mergeExposure((await getState('exposure'))?.value, exposed, at));
}

// Una línea rara nunca debe tumbar el colector.
function onLine(raw) {
  try {
    handle(raw);
  } catch (e) {
    console.error('línea ignorada:', e.message);
  }
}
function handle(raw) {
  const line = raw.replace(/[\0\r\u2028\u2029]/g, '').trim();
  if (!line) return;
  const now = new Date();
  count.lines++;
  const header = parseHeader(line, now, cfg.tz);
  if (!header) return;
  if (!count.hits) count.sample = mask(line);
  lastLine = now;
  const status = parseStatus(header, now);
  if (status) return void pending.set('estado', () => setState(pool, 'router', status));
  const report = parseReport(header, now);
  if (report) return void pending.set(report.zones ? 'zonas' : 'puertos', () => saveReport(report));
  const ev = parseLine(line, now, cfg);
  if (ev) {
    count.hits++;
    count.sample = mask(line);
    if (!isNew(ev, mark)) return;
    if (ev.dst !== homeIp && net.isIP(ev.dst ?? '') === 4 && !isPrivate(ev.dst)) situate(ev.dst);
    if (ev.ktime != null) mark = saneMark({ ktime: ev.ktime, headerTs: ev.headerTs }) ?? mark;
    if (now - minute.at > 60e3) minute = { at: +now, n: 0 };
    if (++minute.n > MAX_PER_MINUTE) return void dropped++;
    if (logBuf.length < MAX_PER_MINUTE) logBuf.push(line.replace(/^<\d+>/, '') + '\n');
    if (net.isIP(ev.src) !== 4 || isPrivate(ev.src) || dedup.isRepeat(ev)) return;
    if (queue.length >= MAX_QUEUE) dropped++;
    // Copias sueltas: un trozo de la línea recibida retendría en memoria el bloque entero.
    else queue.push({ ...ev, src: Buffer.from(ev.src).toString(), proto: Buffer.from(ev.proto).toString(), dst: null });
  }
}

// --- De dónde llegan las líneas: se elige en Ajustes y se puede cambiar en marcha ---
let cfg = config.source();
let input = null;
let inputState = { ok: false };
let count = { lines: 0, hits: 0, sample: null, since: new Date() };
// La línea de muestra que enseña la web no lleva la IP propia ni las direcciones físicas.
const mask = (line) => line.replace(/\b(DST|MAC)=\S*/g, '$1=…').slice(0, 400).toWellFormed();
function openInput(resume = null) {
  count = { lines: 0, hits: 0, sample: null, since: new Date() };
  inputState = { ok: false };
  input = startSource(cfg, {
    onLine, port: PORT, dir: config.INPUT_DIR, resume, allow: config.senders(),
    onState: (s) => {
      if (s.ok !== inputState.ok || s.error !== inputState.error) console.log(s.ok ? `leyendo registros de ${s.at}` : `origen de los registros: ${s.error}`);
      inputState = s;
    },
  });
}
let changing = Promise.resolve();
config.onChange(() => {
  changing = changing.then(async () => {
    const next = config.source();
    input?.admit(config.senders());
    if (!input || JSON.stringify(next) === JSON.stringify(cfg)) return;
    await input.stop();
    // Otro origen puede ser otro router: su contador del kernel no se compara con el de antes.
    if (next.mode !== cfg.mode || next.file !== cfg.file) mark = null;
    cfg = next;
    openInput();
  }).catch((e) => console.error('cambio de origen:', e.message));
});
const localDay = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function flush() {
  if (flushing) return;
  flushing = true;
  writeLog();
  for (const [name, save] of pending) {
    pending.delete(name);
    await save().catch((e) => console.error(`parte del router (${name}):`, e.message));
  }
  const batch = queue.splice(0, 5000);
  const batchMark = mark;
  const source = { ...inputState, mode: cfg.mode, proto: cfg.proto, file: cfg.file, ...count, position: input?.position() ?? null, senders: input?.senders().slice(0, 10) ?? [] };
  let c;
  try {
    c = await pool.connect();
    await c.query('begin');
    if (batch.length) {
      await c.query(
        `insert into events(ts,ip,proto,sport,dport)
         select * from unnest($1::timestamptz[],$2::inet[],$3::text[],$4::int[],$5::int[])`,
        [batch.map((e) => e.ts), batch.map((e) => e.src), batch.map((e) => e.proto), batch.map((e) => e.sport), batch.map((e) => e.dport)],
      );
      const { ips, ports } = aggregate(batch, localDay);
      await store(c, ips.map((r) => ({ ...r, ...geodb.geo(r.ip) })), ports);
    }
    await setState(c, 'collector', { started: STARTED, lastLine, mark: batchMark, dropped, queued: queue.length, geo: geodb.build(), source });
    await c.query('commit');
  } catch (e) {
    await c?.query('rollback').catch(() => {});
    // Un dato que la base no admite no mejora al reintentar: se descarta el lote.
    if (/^2[23]/.test(e.code ?? '')) console.error('lote descartado, la base no lo admite:', e.message);
    else {
      queue = batch.concat(queue).slice(0, MAX_QUEUE);
      console.error('no se pudo guardar el lote, se reintentará:', e.message);
    }
  } finally {
    c?.release();
    flushing = false;
  }
}

// Los días se eligen en los ajustes de la web.
async function retention() {
  try {
    const { retention: days, totals } = await read('data');
    const { rowCount } = await pool.query(`delete from events where ts < now() - make_interval(days => $1)`, [days]);
    await pool.query('delete from detections where created < now() - make_interval(days => $1)', [days]);
    if (rowCount) console.log(`retención: ${rowCount} eventos antiguos borrados`);
    const old = await prune(pool, totals);
    if (old) console.log(`retención: ${old} totales antiguos borrados`);
  } catch (e) {
    console.error('retención:', e.message);
  }
}

follow(() => waitForDb());
await waitForDb();
await followZone(async () => (await read('system')).zone);
const saved = (await getState('collector'))?.value;
mark = saneMark(saved?.mark);
lastLine = saved?.lastLine ? new Date(saved.lastLine) : null;

openInput(saved?.source?.position);
setInterval(() => leaving || flush(), 2000);
setInterval(() => dedup.prune(), 60e3);
setInterval(retention, 3600e3);
setInterval(() => newBase().catch((e) => console.error('base de geolocalización:', e.message)), 30e3);
retention();

// Al parar se guarda todo lo que quede: también lo que se estuviera guardando en ese momento. El proceso principal espera 12 segundos.
let leaving = false;
for (const sig of ['SIGTERM', 'SIGINT', 'disconnect']) {
  process.on(sig, async () => {
    if (leaving) return;
    leaving = true;
    setTimeout(() => process.exit(1), 9000).unref();
    await input?.stop();
    let before;
    do {
      while (flushing) await new Promise((r) => setTimeout(r, 50));
      before = queue.length;
      await flush();
    } while (queue.length && queue.length < before); // si la base no responde, no se insiste
    process.exit(0);
  });
}
