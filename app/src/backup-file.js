// El fichero de una copia. Una primera línea legible dice qué es; detrás van los datos, una cosa por línea, y al final la cuenta de
// lo que lleva y su huella. Los datos se comprimen y se cifran si se ha elegido: así se puede listar una copia sin abrirla entera.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { Transform, PassThrough } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import { Invalid } from './config.js';

export const FORMAT = 1;
export const PARTS = ['config', 'blocks', 'history'];
const TAG = 16;
const HEAD = 4096; // la primera línea nunca es más larga
const LINE = 64 * 1024 * 1024; // un fichero manipulado no llena la memoria
const scrypt = promisify(crypto.scrypt);
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
// Con la contraseña salen dos cosas: la clave y una seña para saber al momento si es la buena.
async function keyOf(password, salt) {
  const both = await scrypt(password, Buffer.from(salt, 'base64'), 64, COST);
  return { key: both.subarray(0, 32), check: crypto.createHash('sha256').update(both.subarray(32)).digest('base64') };
}
const damaged = () => new Invalid('La copia está dañada o incompleta. Prueba con otra.');

// lines: lo que va dentro, como objetos. Devuelve lo que ocupa.
export async function writeCopy(file, { head, gzip, password, lines, mode = 0o644, onBytes = () => {} }) {
  const info = { radar: FORMAT, ...head, gzip: !!gzip, lock: null };
  let key;
  if (password) {
    const salt = crypto.randomBytes(16).toString('base64');
    const k = await keyOf(password, salt);
    key = k.key;
    info.lock = { salt, iv: crypto.randomBytes(12).toString('base64'), check: k.check };
  }
  const first = Buffer.from(`${JSON.stringify(info)}\n`);
  if (first.length > HEAD) throw new Error('La cabecera de la copia es demasiado larga.');
  const out = fs.createWriteStream(file, { mode });
  let bytes = first.length;
  out.write(first);
  const steps = [];
  if (gzip) steps.push(zlib.createGzip({ level: 6 }));
  let cipher = null;
  if (key) {
    cipher = crypto.createCipheriv('aes-256-gcm', key, Buffer.from(info.lock.iv, 'base64'));
    cipher.setAAD(first);
    steps.push(cipher);
  }
  steps.push(new Transform({
    transform(d, _, done) { bytes += d.length; onBytes(bytes); done(null, d); },
    flush(done) { if (cipher) { bytes += TAG; this.push(cipher.getAuthTag()); } done(); },
  }));
  const source = new PassThrough();
  const written = pipeline(source, ...steps, out, { end: true });
  written.catch(() => {}); // se espera abajo; así no se queda sin dueño si falla antes la lectura
  try {
    const sha = crypto.createHash('sha256');
    for await (const x of lines) {
      const text = `${JSON.stringify(x)}\n`;
      sha.update(text);
      if (!source.write(text)) await Promise.race([once(source, 'drain'), written]);
    }
    source.end(`${JSON.stringify({ k: 'end', sha: sha.digest('hex') })}\n`);
    await written;
  } catch (e) {
    source.destroy(e);
    await written.catch((w) => { if (w.code) throw w; }); // el motivo de verdad es el del disco: sin espacio, sin permiso
    throw e;
  }
  const h = await fs.promises.open(file, 'r+');
  try { await h.sync(); } finally { await h.close(); }
  return { size: bytes, info };
}

// Solo la primera línea. Vale también con un trozo del principio, que es lo que se trae de un destino lejano.
export function headOf(start) {
  const end = start.indexOf(10);
  try {
    const h = JSON.parse(start.subarray(0, end < 0 ? 0 : end).toString('utf8'));
    if (!Number.isInteger(h.radar)) return null;
    return {
      format: h.radar, made: Number.isNaN(Date.parse(h.made)) ? null : new Date(h.made).toISOString(), version: String(h.version ?? '').slice(0, 20), instance: String(h.instance ?? '').slice(0, 40),
      parts: PARTS.filter((p) => Array.isArray(h.parts) && h.parts.includes(p)), secrets: h.secrets === true, gzip: h.gzip === true, locked: !!h.lock, before: h.before === true,
      lock: h.lock && ['salt', 'iv', 'check'].every((k) => typeof h.lock[k] === 'string') ? h.lock : null, length: end + 1,
    };
  } catch {
    return null;
  }
}
async function start(file) {
  const h = await fs.promises.open(file);
  try {
    const { size } = await h.stat();
    const buffer = Buffer.alloc(Math.min(size, HEAD));
    await h.read(buffer, 0, buffer.length, 0);
    return { size, buffer };
  } finally {
    await h.close();
  }
}

// Recorre la copia línea a línea. Si no llega al final, o la huella no es la misma, falla: por eso se lee entera antes de recuperar nada.
export async function* readCopy(file, password) {
  const { size, buffer } = await start(file);
  const head = headOf(buffer);
  if (!head) throw new Invalid('Ese fichero no es una copia de Radar.');
  if (head.format > FORMAT) throw new Invalid('Esa copia es de una versión más nueva de Radar. Actualiza Radar antes de recuperarla.');
  const steps = [];
  let last = size - 1;
  if (head.locked) {
    if (!head.lock) throw damaged();
    if (!password) throw new Invalid('Esta copia tiene contraseña.', 'password');
    const { key, check } = await keyOf(password, head.lock.salt);
    if (check !== head.lock.check) throw new Invalid('Esa no es la contraseña de esta copia.', 'password');
    last -= TAG;
    if (last < head.length) throw damaged();
    const h = await fs.promises.open(file);
    const tag = Buffer.alloc(TAG);
    try { await h.read(tag, 0, TAG, last + 1); } finally { await h.close(); }
    try {
      const open = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(head.lock.iv, 'base64'), { authTagLength: TAG });
      open.setAAD(buffer.subarray(0, head.length));
      open.setAuthTag(tag);
      steps.push(open);
    } catch {
      throw damaged();
    }
  }
  if (head.gzip) steps.push(zlib.createGunzip());
  if (last < head.length) throw damaged();
  yield { k: 'head', ...head };
  const out = new PassThrough();
  const read = pipeline(fs.createReadStream(file, { start: head.length, end: last }), ...steps, out);
  read.catch(() => {});
  const sha = crypto.createHash('sha256');
  let rest = [];
  let long = 0;
  let ended = false;
  try {
    for await (const d of out) {
      let from = 0;
      for (let at; (at = d.indexOf(10, from)) >= 0; from = at + 1) {
        const line = Buffer.concat([...rest, d.subarray(from, at)]);
        [rest, long] = [[], 0];
        if (ended) throw damaged();
        const x = JSON.parse(line.toString('utf8'));
        if (x?.k === 'end') {
          if (x.sha !== sha.digest('hex')) throw damaged();
          ended = true;
          continue;
        }
        sha.update(line).update('\n');
        yield x;
      }
      if (from < d.length) {
        rest.push(d.subarray(from));
        if ((long += d.length - from) > LINE) throw damaged();
      }
    }
    await read;
  } catch (e) {
    if (e instanceof Invalid || (e.code && !/^(Z_|ERR_)/.test(e.code))) throw e;
    if (e instanceof SyntaxError || /^(Z_|ERR_STREAM|ERR_OSSL|ERR_CRYPTO)/.test(e.code ?? '') || /unable to authenticate/i.test(e.message)) throw damaged();
    throw e;
  } finally {
    out.destroy();
  }
  if (!ended || long) throw damaged();
}
