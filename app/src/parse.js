// Interpreta las líneas de syslog que envía el router (logread -r) y decide si son nuevas.

import { parseExposure } from './exposure.js';

export const PREFIX = 'RADAR-IN';

const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
const HEADER = /^(?:<\d{1,3}>)?([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d\d):(\d\d):(\d\d)(?:\s+(\d{4}))?\s+([^]*)$/;

// Otros programas anotan la fecha completa: 2026-12-27T01:30:00+01:00 router kernel: …
const ISO = /^(?:<\d{1,3}>(?:1 )?)?(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d):(\d\d)(?:[.,]\d+)?(Z|[+-]\d\d:?\d\d)?\s+([^]*)$/;

// Hora de reloj de una zona concreta, contando el cambio de hora.
const clocks = new Map();
function inZone(tz, ...wall) {
  if (!clocks.has(tz)) clocks.set(tz, new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
  const offset = (t) => {
    const p = Object.fromEntries(clocks.get(tz).formatToParts(t).map((x) => [x.type, +x.value]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t;
  };
  const utc = Date.UTC(...wall);
  return new Date(utc - offset(utc - offset(utc)));
}

// La cabecera clásica no lleva año ni zona: sin otra indicación, vale la del proceso (TZ, en .env RADAR_TZ).
export function parseHeader(line, now = new Date(), tz = '') {
  const wall = (...a) => (tz ? inZone(tz, ...a) : new Date(...a));
  const iso = ISO.exec(line);
  if (iso) {
    const [, y, mo, d, h, mi, s, zone, rest] = iso;
    const ts = zone ? new Date(`${y}-${mo}-${d}T${h}:${mi}:${s}${zone.replace(/^([+-]\d\d)(\d\d)$/, '$1:$2')}`) : wall(+y, +mo - 1, +d, +h, +mi, +s);
    return Number.isNaN(+ts) ? null : { ts, rest };
  }
  const m = HEADER.exec(line);
  if (!m || !(m[1] in MONTHS)) return null;
  const build = (y) => wall(y, MONTHS[m[1]], +m[2], +m[3], +m[4], +m[5]);
  let ts = build(m[6] ? +m[6] : now.getFullYear());
  if (!m[6] && ts - now > 86400e3) ts = build(now.getFullYear() - 1);
  return { ts, rest: m[7] };
}

// Parte periódico de ensure.sh: es la única prueba de que los bloqueos se aplican de verdad.
export function parseStatus(header, now = new Date()) {
  const m = /^\S+ radar: estado bouncer=([01]) regla=([01]) lista=(\d+)$/.exec(header.rest.trim());
  // logread puede reenviar partes antiguos de su búfer.
  if (!m || Math.abs(now - header.ts) > 10 * 60e3) return null;
  return { at: header.ts.toISOString(), bouncer: m[1] === '1', rule: m[2] === '1', count: +m[3] };
}

// Lista de países y operadores que el router tiene puesta, y puertos que acepta desde Internet.
export function parseReport(header, now = new Date()) {
  const m = /^\S+ radar: (?:zonas version=(\w{1,40}) redes=(\d{1,7})|expuesto (.*))$/.exec(header.rest.trim());
  if (!m || Math.abs(now - header.ts) > 10 * 60e3) return null;
  const at = header.ts.toISOString();
  return m[1] ? { zones: { at, version: m[1], count: +m[2] } } : { exposed: parseExposure(m[3]), at };
}

export function parseLine(line, now = new Date(), { prefix = PREFIX, tz = '' } = {}) {
  const at = line.indexOf(prefix);
  if (at < 0) return null;
  // La marca solo vale en un mensaje del kernel: otro programa puede escribir ese texto.
  if (!/kernel:\s*(\[[\s\d.]*\]\s*)?$/.test(line.slice(0, at))) return null;
  const header = parseHeader(line, now, tz);
  if (!header) return null;
  const k = /\[\s*(\d+\.\d+)\]/.exec(line.slice(0, at));
  const kv = {};
  for (const token of line.slice(at + prefix.length).trim().split(/\s+/)) {
    const eq = token.indexOf('=');
    // Los ICMP de error incluyen entre corchetes el paquete original: solo vale el exterior.
    if (token.startsWith('[')) break;
    if (eq > 0 && !(token.slice(0, eq) in kv)) kv[token.slice(0, eq)] = token.slice(eq + 1);
  }
  if (!kv.SRC || !kv.PROTO) return null;
  const port = (v) => (/^\d{1,5}$/.test(v ?? '') && +v <= 65535 ? +v : 0);
  // Un reloj sin sincronizar tras arrancar daría fechas absurdas: en ese caso, hora de llegada.
  const drift = now - header.ts;
  const ts = drift < -300e3 || drift > 86400e3 ? now : header.ts;
  return {
    ts,
    headerTs: header.ts.getTime(),
    ktime: k ? parseFloat(k[1]) : null,
    src: kv.SRC,
    dst: kv.DST ?? null,
    proto: protoName(kv.PROTO),
    sport: port(kv.SPT),
    dport: port(kv.DPT),
  };
}

const PROTO_NUM = { 2: 'IGMP', 41: 'IPV6', 47: 'GRE', 50: 'ESP', 51: 'AH', 132: 'SCTP' };
function protoName(p) {
  return (Object.hasOwn(PROTO_NUM, p) ? PROTO_NUM[p] : String(p)).toUpperCase().slice(0, 12);
}

// logread reenvía todo su búfer cuando se reinicia. La marca del kernel siempre crece dentro
// de un mismo arranque, así que sirve para descartar lo ya visto.
export function isNew(ev, mark) {
  if (!mark || mark.ktime == null || ev.ktime == null) return true;
  if (ev.ktime > mark.ktime) return true;
  return ev.ktime < mark.ktime && ev.headerTs > mark.headerTs; // el router ha reiniciado
}

// Una marca con fecha futura haría descartar todo lo que llegue después: no se guarda ni se respeta.
export const saneMark = (mark, now = Date.now()) => (mark && mark.headerTs <= now + 300e3 ? mark : null);

// Un mismo intento TCP repite el SYN varias veces: se cuenta una vez por minuto.
export class Dedup {
  constructor(windowMs = 60e3, max = 100000) {
    this.windowMs = windowMs;
    this.max = max;
    this.seen = new Map();
  }
  isRepeat(ev) {
    const key = `${ev.src}|${ev.proto}|${ev.sport}|${ev.dport}`;
    const t = ev.ts.getTime();
    const prev = this.seen.get(key);
    if (prev !== undefined && t - prev < this.windowMs && t >= prev) return true;
    this.seen.delete(key);
    this.seen.set(key, t);
    if (this.seen.size > this.max) this.seen.delete(this.seen.keys().next().value);
    return false;
  }
  prune(now = Date.now()) {
    for (const [k, t] of this.seen) {
      if (now - t < this.windowMs) break;
      this.seen.delete(k);
    }
  }
}
