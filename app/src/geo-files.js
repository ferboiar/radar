// Las bases de geolocalización (DB-IP Lite): cuál hay puesta, cuál es la última y cómo se cambia una por otra.
// Se descargan al lado, se comprueban y solo entonces ocupan el sitio de las anteriores, de una vez.
import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';

const { parseMetadata } = createRequire(import.meta.url)('mmdb-lib/lib/metadata.js');
export const DIR = process.env.GEO_DIR ?? '/geo';
const BASE = process.env.RADAR_GEO_URL ?? 'https://download.db-ip.com/free'; // otra dirección, solo en las pruebas
export const KINDS = ['city', 'asn'];
const MAX = 1024 ** 3; // ya descomprimida, la mayor ocupa hoy 125 MB
const STALL = 60e3; // sin recibir nada
const fileOf = (dir, kind) => path.join(dir, `${kind}.mmdb`);
const tempOf = (dir, kind) => path.join(dir, `.${kind}.nueva`);

export const monthOf = (d) => new Date(d).toISOString().slice(0, 7);
export const before = (month) => monthOf(new Date(`${month}-01T00:00:00Z`) - 864e5);
// La de cada mes se prepara el día 1 o en las últimas horas del anterior.
export const editionOf = (build) => monthOf(+new Date(build) + 5 * 864e5);

// La ficha va al final del fichero: no hace falta leerlo entero.
async function cardOf(file) {
  const h = await fs.open(file);
  try {
    const { size } = await h.stat();
    const tail = Buffer.alloc(Math.min(size, 128 * 1024));
    await h.read(tail, 0, tail.length, size - tail.length);
    const { buildEpoch } = parseMetadata(tail);
    return { build: new Date(buildEpoch), edition: editionOf(buildEpoch), size };
  } finally {
    await h.close();
  }
}
// La que hay puesta. Si falta una de las dos o no se entiende, no hay base.
export async function installed(dir = DIR) {
  try {
    const [city, asn] = await Promise.all(KINDS.map((k) => cardOf(fileOf(dir, k))));
    const old = city.build < asn.build ? city : asn;
    return { edition: old.edition, build: old.build, size: city.size + asn.size };
  } catch {
    return null;
  }
}
export const writable = (dir = DIR) => fs.access(dir, fs.constants.W_OK | fs.constants.X_OK).then(() => true, () => false);
export const tidy = (dir = DIR) => Promise.all(KINDS.map((k) => fs.rm(tempOf(dir, k), { force: true }))).catch(() => {});

const urlOf = (kind, edition, base) => `${base}/dbip-${kind}-lite-${edition}.mmdb.gz`;
const unreachable = (e) => new Error(`No se ha podido llegar a DB-IP: ${e.name === 'TimeoutError' ? 'no contesta' : e.cause?.code ?? e.message}.`);
// La del mes, o la del anterior si aún no ha salido.
export async function latest({ base = BASE, now = new Date() } = {}) {
  const month = monthOf(now);
  for (const edition of [month, before(month)]) {
    const found = await Promise.all(KINDS.map((k) => fetch(urlOf(k, edition, base), { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(20e3) }).catch((e) => { throw unreachable(e); })));
    if (found.every((r) => r.ok)) return { edition, bytes: found.reduce((n, r) => n + (+r.headers.get('content-length') || 0), 0) };
    const odd = found.find((r) => !r.ok && r.status !== 404);
    if (odd) throw new Error(`DB-IP ha respondido con un error (${odd.status}). Prueba más tarde.`);
  }
  throw new Error('DB-IP no tiene publicada la base de este mes ni la del anterior.');
}

async function download(kind, edition, { base, dir, stall, onBytes }) {
  const stop = new AbortController();
  let timer;
  const alive = () => {
    clearTimeout(timer);
    timer = setTimeout(() => stop.abort(), stall);
  };
  alive();
  try {
    const r = await fetch(urlOf(kind, edition, base), { redirect: 'error', signal: stop.signal });
    if (!r.ok) throw new Error(`DB-IP ha respondido con un error (${r.status}). Prueba más tarde.`);
    const count = new Transform({ transform(b, _, done) { alive(); onBytes(b.length); done(null, b); } });
    let size = 0;
    const limit = new Transform({ transform(b, _, done) { size += b.length; done(size > MAX ? new Error('El fichero es mucho mayor de lo normal.') : null, b); } });
    await pipeline(Readable.fromWeb(r.body), count, createGunzip(), limit, createWriteStream(tempOf(dir, kind), { mode: 0o644 }), { signal: stop.signal });
  } catch (e) {
    if (stop.signal.aborted) throw new Error('La descarga se ha quedado parada. Prueba más tarde.');
    if (/^Z_/.test(e.code ?? '')) throw new Error('La descarga ha llegado incompleta o dañada. Prueba otra vez.');
    if (e.code === 'ENOSPC') throw new Error('No queda sitio en el disco.');
    throw e.name === 'TypeError' || e.code === 'UND_ERR_SOCKET' ? new Error('La descarga se ha cortado. Prueba otra vez.') : e;
  } finally {
    clearTimeout(timer);
  }
}
// Leerla entera ocupa memoria: se hace en un programa aparte.
const check = (kind, file) => new Promise((done, fail) => {
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'check-geo.js');
  execFile(process.execPath, [script, kind, file], { timeout: 120e3 }, (e, out) => (e ? fail(new Error('La base descargada no se entiende. Sigue puesta la anterior.')) : done(JSON.parse(out))));
});

const mb = (n) => `${Math.ceil(n / 1048576).toLocaleString('es-ES')} MB`;
// Devuelve la edición puesta, o null si ya estaba la última. «say» va contando por dónde va.
export async function update({ dir = DIR, base = BASE, now = new Date(), stall = STALL, say = () => {} } = {}) {
  if (!(await writable(dir))) throw new Error('Radar no puede escribir en su carpeta «geo».');
  say({ step: 'mirar' });
  const [have, last] = await Promise.all([installed(dir), latest({ base, now })]);
  if (have && have.edition >= last.edition) return null;
  const disk = await fs.statfs(dir);
  if (disk.bavail * disk.bsize < last.bytes * 4) throw new Error(`No hay sitio en el disco: hacen falta ${mb(last.bytes * 4)}.`);
  try {
    let done = 0;
    for (const kind of KINDS) await download(kind, last.edition, { base, dir, stall, onBytes: (n) => say({ step: 'descargar', done: (done += n), total: last.bytes }) });
    say({ step: 'comprobar' });
    for (const kind of KINDS) {
      const { build } = await check(kind, tempOf(dir, kind));
      if (have && new Date(build) < have.build) throw new Error('La base descargada es más antigua que la que hay puesta. Sigue puesta la anterior.');
    }
    for (const kind of KINDS) await fs.rename(tempOf(dir, kind), fileOf(dir, kind));
  } finally {
    await tidy(dir);
  }
  return last.edition;
}
