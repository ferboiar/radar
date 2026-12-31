// Lo que no puede vivir en la base de datos: cómo conectarse a ella y a CrowdSec, el bot de Telegram, la clave del
// router y de dónde llegan los registros. Se guarda en un fichero que comparten la web y el colector. Ambos
// procesos lo vigilan y aplican los cambios sin reiniciarse.
import fs from 'node:fs';
import path from 'node:path';
import { X509Certificate, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { BASE, validZone } from './zone.js';
import { parseTarget, formatTarget } from './net.js';

const env = process.env;
export const DIR = env.CONFIG_DIR ?? '/config';
const FILE = path.join(DIR, 'config.json');
let data = {};
let stamp = '';
let said = '';
let broken = false; // está, pero no se entiende o no se puede leer: no se pisa sin que nadie lo pida

function load() {
  try {
    const s = fs.statSync(FILE);
    const now = `${s.ino}:${s.mtimeMs}:${s.size}`;
    if (now === stamp) return false;
    data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    stamp = now;
    broken = false;
    said = '';
    return true;
  } catch (e) {
    broken = e.code !== 'ENOENT';
    if (broken) {
      if (said !== e.message) console.error('configuración:', said = e.message); // se mira cada 3 segundos: basta con decirlo una vez
      return false;
    }
    const had = stamp !== '';
    data = {};
    stamp = '';
    return had;
  }
}
load();

const listeners = [];
export function onChange(fn) {
  if (!listeners.length) setInterval(() => load() && listeners.forEach((f) => f()), 3000).unref();
  listeners.push(fn);
}
export function writable() {
  try {
    fs.accessSync(DIR, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
// La web y el colector pueden escribir a la vez, sobre todo al arrancar: cada uno espera su turno para no perder lo del otro.
const LOCK = `${FILE}.lock`;
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function update(change) {
  for (let i = 0; ; i++) {
    try {
      fs.closeSync(fs.openSync(LOCK, 'wx'));
      break;
    } catch (e) {
      if (!['EEXIST', 'EPERM'].includes(e.code) || i > 150) throw e;
      // Un proceso muerto a medias no deja el fichero cerrado para siempre.
      if (Date.now() - (fs.statSync(LOCK, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 5000) fs.rmSync(LOCK, { force: true });
      else pause(20);
    }
  }
  try {
    load();
    const next = change({ ...data });
    const tmp = `${FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 }); // solo su dueño puede leerlo
    for (let i = 0; ; i++) {
      try {
        fs.renameSync(tmp, FILE);
        break;
      } catch (e) {
        if (e.code !== 'EPERM' || i > 50) throw e; // Windows no deja mientras otro lo esté leyendo
        pause(10);
      }
    }
    load();
  } finally {
    fs.rmSync(LOCK, { force: true });
  }
  listeners.forEach((f) => f());
}
// Con null se borra el apartado y vuelve a valer lo inicial.
export const save = (section, value) => update((next) => {
  if (value) next[section] = value;
  else delete next[section];
  return next;
});

export class Invalid extends Error {
  constructor(message, field) {
    super(message);
    this.field = field;
  }
}
const text = (v) => (typeof v === 'string' ? v.trim() : '');
const words = (v) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);

// --- Lo que venía de .env ---
// Se copia aquí una sola vez, al arrancar. Desde entonces manda lo de Ajustes: quitarlo allí es quitarlo de verdad,
// aunque la línea siga en .env.
const ENV = {
  telegram: env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID ? { token: env.TELEGRAM_BOT_TOKEN, chat: env.TELEGRAM_CHAT_ID, thread: null, quiet: false } : null,
  crowdsec: env.CROWDSEC_PASSWORD ? { url: env.CROWDSEC_URL ?? 'http://crowdsec:8080', login: env.CROWDSEC_LOGIN ?? 'radar-web', password: env.CROWDSEC_PASSWORD, metrics: env.CROWDSEC_METRICS ?? '' } : null,
  router: env.ROUTER_KEY ? { key: env.ROUTER_KEY } : null,
  senders: words(env.SYSLOG_ALLOW).length ? { list: words(env.SYSLOG_ALLOW).filter((x) => parseTarget(x) || console.error(`SYSLOG_ALLOW: «${x}» no es válido`)).map((x) => formatTarget(parseTarget(x))) } : null,
};
const copied = (s) => !!data.copied?.includes(s);
const part = (s, empty) => data[s] ?? (copied(s) ? null : ENV[s]) ?? empty;
export function copyEnv(sections) {
  const take = sections.filter((s) => ENV[s] && !copied(s));
  if (!take.length) return;
  if (broken) return console.error('configuración: no se ha copiado nada de .env porque config.json no se puede leer');
  try {
    update((next) => {
      for (const s of take) next[s] ??= ENV[s];
      return { ...next, copied: [...new Set([...(next.copied ?? []), ...take])] };
    });
    console.log(`configuración: copiado de .env a Ajustes: ${take.join(', ')}`);
  } catch (e) {
    console.error('configuración: no se ha podido copiar lo de .env:', e.message); // sigue valiendo lo de .env
  }
}

// --- Base de datos ---
export const SSL = ['no', 'require', 'verify'];
const envDb = { host: env.PGHOST ?? 'localhost', port: +(env.PGPORT ?? 5432), database: env.PGDATABASE ?? 'radar', user: env.PGUSER ?? 'radar', password: env.PGPASSWORD ?? '', ssl: 'no', ca: '', max: 6 };
export const db = () => data.db ?? envDb;
export const dbFrom = () => (data.db ? 'file' : 'env');
export const defaultDb = () => envDb;
export function cleanDb(v = {}) {
  const now = db();
  const out = { host: text(v.host), port: +v.port, database: text(v.database), user: text(v.user), password: typeof v.password === 'string' ? v.password : '', ssl: SSL.includes(v.ssl) ? v.ssl : 'no', ca: '', max: Math.round(+v.max) || 6 };
  if (!/^[A-Za-z0-9._:-]{1,253}$/.test(out.host)) throw new Invalid('Escribe una IP o un nombre de host, sin http:// ni puerto.', 'host');
  if (!Number.isInteger(out.port) || out.port < 1 || out.port > 65535) throw new Invalid('El puerto va de 1 a 65535. El habitual es 5432.', 'port');
  for (const [k, name] of [['database', 'el nombre de la base de datos'], ['user', 'el usuario']]) if (!out[k] || out[k].length > 63 || /[\0-\x1f]/.test(out[k])) throw new Invalid(`Escribe ${name} (63 caracteres como máximo).`, k);
  if (out.password.length > 500) throw new Invalid('La contraseña es demasiado larga.', 'password');
  if (out.max < 2 || out.max > 20) throw new Invalid('Las conexiones van de 2 a 20.', 'max');
  // La autoridad propia que firma el certificado del servidor. Es pública: no es ninguna clave.
  if (out.ssl === 'verify' && text(v.ca)) {
    out.ca = text(v.ca);
    const certs = out.ca.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
    try {
      if (!certs.length || /PRIVATE KEY/.test(out.ca) || out.ca.length > 20000) throw new Error();
      for (const c of certs) new X509Certificate(c);
    } catch {
      throw new Invalid('Eso no es un certificado válido. Empieza por -----BEGIN CERTIFICATE----- y no lleva ninguna clave privada.', 'ca');
    }
    out.ca = certs.join('\n');
  }
  if (!out.password) {
    // La contraseña guardada no se manda a otro servidor ni con otro usuario.
    if (['host', 'port', 'user'].some((k) => out[k] !== now[k]) || SSL.indexOf(out.ssl) < SSL.indexOf(now.ssl) || (now.ssl === 'verify' && out.ca !== (now.ca ?? ''))) throw new Invalid('Al cambiar de servidor, de usuario, de certificado o bajar el cifrado hay que escribir la contraseña.', 'password');
    out.password = now.password;
  }
  return out;
}

// --- Telegram ---
export const telegram = () => part('telegram', { token: '', chat: '', thread: null, quiet: false });
export const telegramFrom = () => (data.telegram ? 'file' : telegram().token ? 'env' : null);
export function cleanToken(v) {
  const token = text(v) || telegram().token;
  if (!token) throw new Invalid('Escribe el token que te dio @BotFather.', 'token');
  if (!/^\d{5,15}:[A-Za-z0-9_-]{30,60}$/.test(token)) throw new Invalid('Ese token no tiene la forma correcta. Es un número, dos puntos y una clave larga.', 'token');
  return token;
}
export function cleanTelegram(v = {}) {
  const token = cleanToken(v.token);
  const chat = text(v.chat);
  if (!/^(-?\d{3,20}|@[A-Za-z]\w{3,31})$/.test(chat)) throw new Invalid('El chat es un número, como 123456789 o -1001234567890, o el @nombre de un canal.', 'chat');
  const thread = text(String(v.thread ?? ''));
  if (thread && !/^\d{1,12}$/.test(thread)) throw new Invalid('El tema es un número.', 'thread');
  return { token, chat, thread: thread ? +thread : null, quiet: !!v.quiet };
}

// --- Claves para consultar la reputación de una IP ---
export const REPUTATION = ['abuseipdb', 'virustotal'];
export const reputation = () => data.reputation ?? {};
export function cleanKey(v, name) {
  const key = text(v);
  if (!/^[A-Za-z0-9]{32,200}$/.test(key)) throw new Invalid('Esa clave no tiene la forma correcta: solo lleva letras y números, y es larga.', name);
  return key;
}

// --- Copias de seguridad ---
// place: el destino, sin claves (esas van en rclone.conf). password: con la que se cifran las copias.
export const backup = () => data.backup ?? {};
export function cleanBackupPassword(v) {
  if (typeof v !== 'string' || v.length < 8 || v.length > 200) throw new Invalid('La contraseña de las copias debe tener entre 8 y 200 caracteres.', 'next');
  return v;
}

// --- CrowdSec ---
export const crowdsec = () => part('crowdsec', { url: env.CROWDSEC_URL ?? 'http://crowdsec:8080', login: env.CROWDSEC_LOGIN ?? 'radar-web', password: '', metrics: env.CROWDSEC_METRICS ?? '' });
// Sin dirección propia, las métricas están en el puerto 6060 del mismo equipo.
export function metricsUrl(c = crowdsec()) {
  if (c.metrics) return c.metrics;
  const u = new URL(c.url);
  return `http://${u.hostname}:6060/metrics`;
}
const web = (v) => {
  try {
    const u = new URL(v);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password && !u.search && !u.hash && v.length <= 300 ? u : null;
  } catch {
    return null;
  }
};
export function cleanCrowdsec(v = {}) {
  const now = crowdsec();
  const url = web(text(v.url));
  if (!url) throw new Invalid('Escribe la dirección completa, como http://crowdsec:8080.', 'url');
  const out = { url: `${url.origin}${url.pathname}`.replace(/\/+(v1\/*)?$/, ''), login: text(v.login), password: typeof v.password === 'string' ? v.password : '', metrics: '' };
  if (!/^[\x21-\x7e]{1,128}$/.test(out.login)) throw new Invalid('Escribe el nombre con el que Radar está dado de alta en CrowdSec, sin espacios.', 'login');
  if (out.password.length > 500) throw new Invalid('La contraseña es demasiado larga.', 'password');
  if (text(v.metrics)) {
    const m = web(text(v.metrics));
    if (!m) throw new Invalid('Escribe la dirección completa, como http://crowdsec:6060/metrics, o déjala vacía.', 'metrics');
    out.metrics = m.href;
  }
  if (!out.password) {
    // La guardada no se manda a otro servidor ni con otro usuario.
    if (!now.password) throw new Invalid('Escribe la contraseña.', 'password');
    if (out.url !== now.url || out.login !== now.login) throw new Invalid('Al cambiar de dirección o de usuario hay que escribir la contraseña.', 'password');
    out.password = now.password;
  }
  return out;
}

// --- Clave con la que el router recoge la lista de países y operadores ---
// Al cambiarla valen las dos hasta que el router use la nueva: mientras tanto no se queda sin lista.
export const router = () => part('router', { key: '' });
export function newRouterKey() {
  const key = randomBytes(24).toString('hex');
  const now = router().key;
  save('router', now ? { key: now, next: key } : { key });
  return key;
}
const same = (a, b) => !!a && !!b && timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
export function routerAllowed(given) {
  const { key, next } = router();
  if (same(given, next)) {
    try {
      save('router', { key: next });
      console.log('ajustes: el router ya usa la clave nueva; la anterior deja de valer');
    } catch (e) {
      console.error('ajustes: no se ha podido retirar la clave anterior del router:', e.message); // el router no se queda sin lista por eso
    }
    return true;
  }
  return same(given, key);
}

// --- Quién puede enviar registros por la red. Vacía, cualquiera. ---
export const senders = () => part('senders', { list: [] }).list;
export function cleanSenders(v) {
  const list = (Array.isArray(v) ? v : []).map((x) => {
    const t = parseTarget(text(x));
    if (!t) throw new Invalid('La IP o el rango no es válido (solo IPv4).', 'value');
    return formatTarget(t);
  });
  if (list.length > 50) throw new Invalid('La lista está llena: el máximo son 50.', 'value');
  return { list: [...new Set(list)] };
}

// --- Origen de los registros ---
export const INPUT_DIR = env.INPUT_DIR ?? '/entrada';
const defaults = { mode: 'syslog', proto: 'tcp', file: '', prefix: 'RADAR-IN', tz: '' };
// Sin zona elegida vale la de arranque, no la que se use para enseñar las horas.
export const source = () => { const s = data.source ?? defaults; return { ...s, tz: s.tz || BASE }; };
export const sourceFrom = () => (data.source ? 'file' : 'env');
export function cleanSource(v = {}) {
  const out = { mode: v.mode === 'file' ? 'file' : 'syslog', proto: v.proto === 'udp' ? 'udp' : 'tcp', file: text(v.file), prefix: text(v.prefix), tz: text(v.tz) };
  if (out.mode === 'file' && (!out.file || out.file.length > 200 || out.file.includes('\0') || path.isAbsolute(out.file) || out.file.split(/[\\/]/).includes('..')))
    throw new Invalid('Elige un fichero de la carpeta «entrada».', 'file');
  // La marca acaba dentro de una orden que se pega en el router: sin comillas ni símbolos de shell.
  if (!/^[A-Za-z0-9._:[\]-]([A-Za-z0-9 ._:[\]-]{0,27}[A-Za-z0-9._:[\]-])?$/.test(out.prefix)) throw new Invalid('La marca tiene de 1 a 29 letras, números o . _ : - [ ]', 'prefix');
  if (out.tz && !validZone(out.tz)) throw new Invalid('Esa zona horaria no existe. Prueba con Europe/Madrid o UTC.', 'tz');
  return out;
}
// Ficheros de la carpeta de entrada, hasta dos niveles, los más recientes primero.
export function inputFiles() {
  const found = [];
  const walk = (dir, depth) => {
    let list = [];
    try {
      list = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const f of list) {
      if (f.name.startsWith('.') || f.name.startsWith('@') || found.length >= 200) continue;
      const p = path.join(dir, f.name);
      if (f.isDirectory() && depth < 2) walk(p, depth + 1);
      else if (f.isFile()) {
        try {
          const s = fs.statSync(p);
          found.push({ name: path.relative(INPUT_DIR, p).replaceAll('\\', '/'), size: s.size, changed: s.mtime });
        } catch { /* ha desaparecido entre medias */ }
      }
    }
  };
  walk(INPUT_DIR, 0);
  return found.sort((a, b) => b.changed - a.changed).slice(0, 50);
}
