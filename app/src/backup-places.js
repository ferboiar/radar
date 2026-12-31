// Dónde se guardan las copias. En la carpeta de Radar se escribe directamente; de los demás sitios se encarga rclone, que habla con
// todos ellos (https://rclone.org). Aquí está todo lo que Radar sabe de él.
// La conexión va en /config/rclone.conf, que solo lee Radar. La página nunca recibe las claves.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import * as config from './config.js';

const { Invalid } = config;
export const DIR = process.env.BACKUP_DIR ?? '/backup';
export const TEMP = path.join(DIR, '.tmp'); // donde se prepara una copia antes de llevarla a su sitio
const CONF = path.join(config.DIR, 'rclone.conf');
const [RCLONE, ...FIRST] = (process.env.RADAR_RCLONE ?? 'rclone').split(' '); // otro, solo en las pruebas
const NAME = 'destino';
export const CLOUDS = { onedrive: 'OneDrive', drive: 'Google Drive', box: 'Box' };
export const KINDS = ['local', 'smb', 'webdav', ...Object.keys(CLOUDS)];

// --- Los nombres de las copias ---
// Radar solo mira, y solo borra, lo que se llama así. Las seis letras son de esta instalación: dos Radar pueden compartir carpeta.
const COPY = /^radar_(\d{4})-(\d\d)-(\d\d)_(\d\d)-(\d\d)-(\d\d)_([0-9a-f]{6})\.copia$/;
const two = (n) => String(n).padStart(2, '0');
export const nameOf = (d, instance) => `radar_${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}_${two(d.getHours())}-${two(d.getMinutes())}-${two(d.getSeconds())}_${instance}.copia`;
export function parseName(name) {
  const m = COPY.exec(name ?? '');
  return m && { name, at: new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).toISOString(), instance: m[7] };
}
// Las que sobran: las más antiguas de esta instalación a partir de la que hace N.
export const extra = (names, instance, keep) => names.map(parseName).filter((c) => c?.instance === instance).sort((a, b) => (a.name < b.name ? 1 : -1)).slice(Math.max(1, keep)).map((c) => c.name);

// --- Lo que se escribe en el formulario ---
const text = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const odd = (v) => /[\0-\x1f\x7f]/.test(v) || /^["`]/.test(v); // no caben en el fichero de rclone
function folderOf(v, empty = 'Radar') {
  const parts = text(v).split(/[\\/]+/).filter(Boolean);
  if (parts.some((p) => p === '.' || p === '..') || odd(v ?? '')) throw new Invalid('Esa carpeta no es válida.', 'folder');
  return parts.join('/') || empty;
}
// Se admite pegar la dirección entera: \\nas\copias\radar o smb://nas/copias/radar.
function smb(v) {
  const m = /^(?:smb:\/\/|cifs:\/\/|\\\\|\/\/)([^\\/]+)(?:[\\/]+([^\\/]+))?(?:[\\/]+(.*))?$/i.exec(text(v.host));
  const host = (m ? m[1] : text(v.host)).replace(/^.*@/, '');
  const share = text(v.share) || m?.[2] || '';
  if (!/^[\w.-]{1,253}$/.test(host)) throw new Invalid('Escribe la IP o el nombre del equipo, como 192.168.1.10 o nas.', 'host');
  if (!share || /[\\/:*?"<>|\0-\x1f]/.test(share)) throw new Invalid('Escribe el nombre de la carpeta compartida, sin barras.', 'share');
  const user = text(v.user, 100);
  if (!user || odd(user)) throw new Invalid('Escribe el usuario.', 'user');
  // El dominio va aparte o delante del usuario: CASA\ana.
  const [, d, u] = /^([^\\]+)\\(.+)$/.exec(user) ?? [null, text(v.domain, 100), user];
  if (odd(d)) throw new Invalid('Ese dominio no es válido.', 'domain');
  return { kind: 'smb', host, share, folder: folderOf(text(v.folder) || m?.[3], ''), user: u, domain: d };
}
function webdav(v) {
  let u;
  try { u = new URL(text(v.url)); } catch { /* se dice abajo */ }
  if (!u || !/^https?:$/.test(u.protocol) || u.username || u.password || u.search || u.hash) throw new Invalid('Escribe la dirección completa, como https://nube.ejemplo.net/remote.php/dav/files/ana.', 'url');
  const user = text(v.user, 100);
  if (odd(user)) throw new Invalid('Ese usuario no es válido.', 'user');
  return { kind: 'webdav', url: u.href.replace(/\/+$/, ''), user, folder: folderOf(v.folder) };
}
// Lo que se puede enseñar de un destino. Las claves van aparte.
export function cleanPlace(v = {}) {
  if (v.kind === 'local') return { kind: 'local' };
  if (v.kind === 'smb') return smb(v);
  if (v.kind === 'webdav') return webdav(v);
  if (Object.hasOwn(CLOUDS, v.kind ?? '')) return { kind: v.kind, folder: folderOf(v.folder), account: text(v.account, 200) };
  throw new Invalid('Elige dónde guardar las copias.');
}
export const place = () => config.backup().place ?? null;

// --- rclone ---
const conf = (o) => `[${NAME}]\n${Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k} = ${v}`).join('\n')}\n`;
const parse = (t) => Object.fromEntries(String(t).split(/\r?\n/).map((l) => /^(\w+)\s*=\s*(.*)$/.exec(l)).filter(Boolean).map((m) => [m[1], m[2]]));
export const at = (p, name) => `${NAME}:${[p.share, p.folder, name].filter(Boolean).join('/')}`;
export function explain(out) {
  const t = String(out);
  const say = [
    [/invalid_grant|token (has )?expired|couldn't fetch token|empty token|refresh token/i, 'El permiso de la cuenta ha caducado o se ha retirado. Vuelve a conectarla.'],
    [/no such host|server misbehaving/i, 'No se encuentra ese equipo en la red. Prueba con su IP.', 'host'],
    [/connection refused/i, 'Ese equipo no acepta la conexión. ¿Tiene activado el servicio?', 'host'],
    [/i\/o timeout|no route to host|deadline exceeded|network is unreachable|connection timed out/i, 'No responde. Revisa la dirección y que un cortafuegos no lo impida.', 'host'],
    [/x509|certificate/i, 'El certificado de ese servidor no se puede comprobar.', 'host'],
    [/bad network name|share name cannot be found|network name cannot be found/i, 'En ese equipo no hay ninguna carpeta compartida con ese nombre.', 'share'],
    [/logon (is invalid|failure)|bad password|user name or|STATUS_LOGON|\b401\b|unauthorized|invalid credentials/i, 'El usuario o la contraseña no son correctos.', 'password'],
    [/insufficient (storage|quota)|storage.?quota|quota.*exceeded|\b507\b|no space left|storage_limit|disk (is )?full/i, 'No queda sitio en el destino.'],
    [/access is denied|permission denied|\b403\b|forbidden|read-only/i, 'Se entra, pero no se puede escribir en esa carpeta.', 'folder'],
    [/directory not found|object not found|\b404\b|no such file/i, 'No se encuentra en el destino.', 'folder'],
    [/\b429\b|rate.?limit/i, 'El servicio pide ir más despacio. Prueba dentro de unos minutos.'],
    [/\b50[0234]\b|internal server error|bad gateway/i, 'El servidor del destino ha contestado con un error suyo. Mira sus registros o prueba más tarde.'],
  ].find(([re]) => re.test(t));
  if (say) return new Invalid(say[1], say[2]);
  const line = t.trim().split('\n').at(-1)?.replace(/^\S+ \S+ (ERROR|NOTICE|CRITICAL)\s*:\s*/, '').slice(0, 200);
  return new Error(line || 'El destino no contesta como se esperaba.');
}
// Solo recibe lo suyo: ni la contraseña de la base de datos ni nada más de Radar.
const ENV = Object.fromEntries(['PATH', 'SystemRoot', 'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'RADAR_FAKE_CLOUD', 'RADAR_FAKE_SLOW'].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
const launch = (args, stdio = ['pipe', 'pipe', 'pipe']) => spawn(RCLONE, [...FIRST, ...args], { stdio, env: { ...ENV, HOME: '/tmp' }, windowsHide: true });
function rclone(args, { input, ms = 60e3, max = 4e6, file = CONF, progress } = {}) {
  return new Promise((done, fail) => {
    const p = launch([...args, '--config', file, '--contimeout', '15s', '--timeout', '60s', '--retries', '2', '--low-level-retries', '3', ...(progress ? ['--use-json-log', '--stats', '1s', '--stats-log-level', 'NOTICE'] : [])]);
    let out = Buffer.alloc(0);
    let err = '';
    const timer = setTimeout(() => { err += '\ni/o timeout'; p.kill('SIGKILL'); }, ms);
    p.stdout.on('data', (d) => { if (out.length < max) out = Buffer.concat([out, d]); });
    let rest = '';
    p.stderr.setEncoding('utf8').on('data', (d) => {
      if (!progress) return void (err = (err + d).slice(-8000));
      const lines = (rest + d).split('\n');
      rest = lines.pop();
      for (const l of lines) {
        try {
          const x = JSON.parse(l);
          if (x.stats) progress(x.stats.bytes ?? 0, x.stats.totalBytes ?? 0);
          else err = `${err}\n${x.msg ?? ''}`.slice(-8000);
        } catch { err = `${err}\n${l}`.slice(-8000); }
      }
    });
    p.on('error', (e) => { clearTimeout(timer); fail(e.code === 'ENOENT' ? new Error('Falta rclone en este Radar: sin él solo se puede usar la carpeta de Radar.') : e); });
    p.on('close', (code) => { clearTimeout(timer); code === 0 ? done(out) : fail(explain(err)); });
    p.stdin.on('error', () => {}).end(input);
  });
}
const fsError = (e) => (e.code === 'ENOSPC' ? new Invalid('No queda sitio en el disco.') : ['EACCES', 'EPERM', 'EROFS'].includes(e.code) ? new Invalid('Radar no puede escribir en su carpeta «backup».') : e.code === 'ENOENT' ? new Invalid('Esa copia ya no está.') : e);
const local = async (fn) => { try { return await fn(); } catch (e) { throw fsError(e); } };

// --- Lo que se hace en un destino ---
export const writable = () => fs.access(DIR, fs.constants.W_OK | fs.constants.X_OK).then(() => true, () => false);
export const free = () => fs.statfs(DIR).then((s) => s.bavail * s.bsize, () => null);
export async function list(p) {
  if (p.kind === 'local') {
    return local(async () => {
      const names = (await fs.readdir(DIR)).filter(parseName);
      return (await Promise.all(names.map(async (name) => ({ name, size: (await fs.stat(path.join(DIR, name))).size })))).sort((a, b) => (a.name < b.name ? 1 : -1));
    });
  }
  let all = [];
  try {
    all = JSON.parse(await rclone(['lsjson', at(p), '--files-only', '--no-modtime', '--no-mimetype']));
  } catch (e) {
    if (e.field !== 'folder' || !/No se encuentra/.test(e.message)) throw e; // la carpeta se crea con la primera copia
  }
  return all.filter((f) => parseName(f.Name)).map((f) => ({ name: f.Name, size: f.Size })).sort((a, b) => (a.name < b.name ? 1 : -1));
}
// El fichero ya está entero en el disco. Se lleva y se comprueba que ha llegado todo.
export async function put(p, file, name, progress = () => {}) {
  const { size } = await fs.stat(file);
  if (p.kind === 'local') return local(() => fs.rename(file, path.join(DIR, name)));
  await rclone(['copyto', file, at(p, name)], { ms: 12 * 3600e3, progress: (done) => progress(Math.min(done, size), size) });
  const there = (await list(p)).find((f) => f.name === name);
  if (there?.size !== size) throw new Error('La copia no ha llegado entera al destino.');
}
export async function get(p, name, file, progress = () => {}) {
  if (p.kind === 'local') return local(() => fs.copyFile(path.join(DIR, name), file));
  await rclone(['copyto', at(p, name), file], { ms: 12 * 3600e3, progress });
}
// El principio basta para saber qué lleva.
export async function peek(p, name, bytes = 4096) {
  if (p.kind !== 'local') return rclone(['cat', at(p, name), '--head', String(bytes)], { ms: 30e3 });
  return local(async () => {
    const h = await fs.open(path.join(DIR, name));
    try {
      const b = Buffer.alloc(bytes);
      return b.subarray(0, (await h.read(b, 0, bytes, 0)).bytesRead);
    } finally {
      await h.close();
    }
  });
}
export const remove = (p, name) => (p.kind === 'local' ? local(() => fs.rm(path.join(DIR, name))) : rclone(['deletefile', at(p, name)]));
export function stream(p, name) {
  if (p.kind === 'local') return createReadStream(path.join(DIR, name));
  const child = launch(['cat', at(p, name), '--config', CONF], ['ignore', 'pipe', 'ignore']);
  child.on('error', (e) => child.stdout.destroy(e)).on('close', (code) => code && child.stdout.destroy(new Error('cortado')));
  child.stdout.on('close', () => child.kill());
  return child.stdout;
}

// Escribe un fichero, lo vuelve a leer y lo borra: es lo único que asegura que las copias podrán guardarse y recuperarse.
async function tryOut(p, file) {
  const mark = crypto.randomBytes(8).toString('hex');
  const name = `radar_prueba_${mark}.txt`;
  if (p.kind === 'local') {
    return local(async () => {
      await fs.writeFile(path.join(DIR, name), mark);
      await fs.rm(path.join(DIR, name));
    });
  }
  const here = path.join(config.DIR, `.${name}`);
  await fs.writeFile(here, mark, { mode: 0o600 });
  try {
    await rclone(['copyto', here, at(p, name)], { file });
    if (String(await rclone(['cat', at(p, name)], { file })) !== mark) throw new Error('El destino ha devuelto algo distinto de lo que se guardó.');
    await rclone(['deletefile', at(p, name)], { file });
  } finally {
    await fs.rm(here, { force: true });
  }
}
const saved = async () => parse(await fs.readFile(CONF, 'utf8').catch(() => ''));
const obscure = async (password) => String(await rclone(['obscure', '-'], { input: `${password}\n` })).trim();
async function settle(p, options) {
  const next = `${CONF}.nuevo`;
  try {
    if (options) await fs.writeFile(next, conf(options), { mode: 0o600 });
    await tryOut(p, next);
    if (options) await fs.rename(next, CONF);
    else await fs.rm(CONF, { force: true });
  } catch (e) {
    // El campo que falla, con el nombre que tiene en ese formulario.
    if (e instanceof Invalid && p.kind === 'webdav' && e.field === 'host') e.field = 'url';
    else if (e instanceof Invalid && !(e.field in p) && !(e.field === 'password' && ['smb', 'webdav'].includes(p.kind))) e.field = undefined;
    throw e;
  } finally {
    await fs.rm(next, { force: true });
  }
  config.save('backup', { ...config.backup(), place: p });
  return p;
}
// Comprueba el destino y, si funciona, se queda con él.
export async function choose(v) {
  const p = cleanPlace(v);
  if (p.kind === 'local') return settle(p, null);
  if (CLOUDS[p.kind]) {
    // La cuenta ya está conectada: solo cambia la carpeta.
    if (place()?.kind !== p.kind) throw new Invalid('Conecta antes la cuenta.');
    return settle({ ...p, account: place().account }, await saved());
  }
  const password = typeof v.password === 'string' ? v.password : '';
  if (password.length > 500 || /[\r\n\0]/.test(password)) throw new Invalid('Esa contraseña no es válida.', 'password');
  let pass = password && (await obscure(password));
  if (!password) {
    // La guardada no se manda a otro servidor ni con otro usuario.
    const now = place();
    const same = now?.kind === p.kind && ['host', 'url', 'user', 'domain'].every((k) => (now[k] ?? '') === (p[k] ?? ''));
    if (same) ({ pass = '' } = await saved());
    else if (p.kind === 'smb' || p.user) throw new Invalid('Escribe la contraseña.', 'password');
  }
  return settle(p, p.kind === 'smb' ? { type: 'smb', host: p.host, user: p.user, domain: p.domain, pass }
    : { type: 'webdav', url: p.url, vendor: /\/remote\.php\//.test(p.url) ? 'nextcloud' : 'other', user: p.user, pass });
}
export const samePlace = (v) => { try { const a = cleanPlace(v); const b = place(); return !!b && ['kind', 'host', 'share', 'folder', 'user', 'domain', 'url'].every((k) => (a[k] ?? '') === (b[k] ?? '')); } catch { return false; } };

// --- Conectar una cuenta ---
// El servicio devuelve a quien acepta a una dirección de este mismo programa (127.0.0.1:53682), que en el navegador de otro equipo no
// existe. Por eso se pide que se pegue aquí esa dirección: Radar se la da a rclone, que la cambia por el permiso.
const BACK = 'http://127.0.0.1:53682';
let linking = null;
export function cancel() {
  linking?.child.kill();
  clearTimeout(linking?.timer);
  linking = null;
}
export async function connect({ kind, id, secret }) {
  if (!Object.hasOwn(CLOUDS, kind ?? '')) throw new Invalid('Elige una cuenta.');
  const own = {};
  if (kind === 'drive') {
    // Con el programa propio, Radar solo puede ver los ficheros que él crea.
    own.scope = 'drive.file';
    own.client_id = text(id, 200);
    own.client_secret = text(secret, 200);
    if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(own.client_id)) throw new Invalid('El ID de cliente termina en .apps.googleusercontent.com.', 'id');
    if (!/^[\w-]{10,}$/.test(own.client_secret)) throw new Invalid('Pega el secreto de cliente que da Google con el ID.', 'secret');
  }
  cancel();
  const args = ['authorize', kind, ...(kind === 'drive' ? [Buffer.from(JSON.stringify(own)).toString('base64url')] : []), '--auth-no-open-browser', '--config', path.join(config.DIR, 'rclone.vacio')];
  const child = launch(args);
  const mine = (linking = { kind, own, child, out: '', err: '', used: false, timer: setTimeout(cancel, 15 * 60e3) });
  mine.timer.unref();
  child.stdin.end();
  child.stdout.setEncoding('utf8').on('data', (d) => (mine.out = (mine.out + d).slice(-20000)));
  child.stderr.setEncoding('utf8').on('data', (d) => (mine.err = (mine.err + d).slice(-8000)));
  mine.ended = new Promise((done) => child.on('close', done).on('error', done));
  const link = await new Promise((done, fail) => {
    const from = Date.now();
    const look = setInterval(() => {
      const m = new RegExp(`${BACK}/auth\\?state=[\\w-]+`).exec(mine.err + mine.out);
      if (m) done(m[0]);
      else if (child.exitCode !== null || child.signalCode || Date.now() - from > 15e3) fail(explain(mine.err || 'No se ha podido preparar la conexión.'));
      else return;
      clearInterval(look);
    }, 100);
  }).catch((e) => { cancel(); throw e; });
  // Ese enlace solo sirve dentro del contenedor: lo que hace falta es a dónde lleva.
  const r = await fetch(link, { redirect: 'manual', signal: AbortSignal.timeout(5000) });
  const url = r.headers.get('location');
  if (!/^https:\/\//.test(url ?? '')) { cancel(); throw new Error('No se ha podido preparar la conexión.'); }
  return { url };
}
export function checkBack(address) {
  if (!linking) throw new Invalid('Ha pasado demasiado tiempo. Empieza otra vez.', 'address');
  let u;
  try { u = new URL(text(address, 6000)); } catch { /* se dice abajo */ }
  if (!u || !['127.0.0.1', 'localhost'].includes(u.hostname) || u.port !== '53682') throw new Invalid('Esa no es la dirección. Copia la de la página que no se ha podido abrir: empieza por http://localhost:53682/', 'address');
  if (u.searchParams.get('error')) throw new Invalid('Has cancelado el permiso. Empieza otra vez.', 'address');
  if (!u.searchParams.get('code') || !u.searchParams.get('state')) throw new Invalid('A esa dirección le falta un trozo. Cópiala entera.', 'address');
  return new URLSearchParams({ state: u.searchParams.get('state'), code: u.searchParams.get('code') });
}
export async function finish({ address, folder }) {
  const query = checkBack(address);
  const mine = linking;
  const p = cleanPlace({ kind: mine.kind, folder });
  try {
    await fetch(`${BACK}/?${query}`, { signal: AbortSignal.timeout(60e3) }).then((r) => r.text());
    await Promise.race([mine.ended, new Promise((done) => setTimeout(done, 20e3).unref())]);
    const token = tokenIn(mine.out);
    if (!token) throw /state|auth/i.test(mine.err) || mine.child.exitCode ? new Invalid('El servicio no ha dado el permiso. Empieza otra vez: cada dirección sirve una sola vez y durante unos minutos.', 'address') : new Error('El servicio no ha contestado.');
    const options = { type: mine.kind, ...mine.own, token: JSON.stringify(token) };
    if (mine.kind === 'onedrive') {
      const d = await driveOf(token);
      Object.assign(options, { drive_id: d.id, drive_type: d.driveType });
      p.account = text(d.owner?.user?.email ?? d.owner?.user?.displayName, 200);
    }
    return await settle(p, options);
  } finally {
    if (linking === mine) cancel();
  }
}
// rclone da el permiso tal cual o, según cómo se le pida, dentro de otro paquete.
export function tokenIn(out) {
  const body = /--->\s*([\s\S]+?)\s*<---/.exec(out)?.[1];
  for (const read of [(b) => JSON.parse(b), (b) => JSON.parse(JSON.parse(Buffer.from(b, 'base64').toString('utf8')).token)]) {
    try {
      const t = read(body);
      if (t?.access_token) return t;
    } catch { /* la otra forma */ }
  }
  return null;
}
async function driveOf(token) {
  const r = await fetch(`${process.env.RADAR_GRAPH ?? 'https://graph.microsoft.com'}/v1.0/me/drive`, { headers: { authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(20e3) });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.id) throw new Error('La cuenta se ha conectado, pero no tiene OneDrive.');
  return d;
}
export const tidy = () => fs.rm(TEMP, { recursive: true, force: true }).catch(() => {});
