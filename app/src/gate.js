// Puerta de entrada en un proxy inverso (nginx-pm/): Radar deja la lista en una carpeta que el proxy lee.
// Escribe en RADAR_GATE/lista y lee lo que el proxy responde en RADAR_GATE/estado.
// Van juntas las IP y rangos de CrowdSec, los países y operadores y las listas públicas que corten ahí, sin lo protegido.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import * as cs from './crowdsec.js';
import * as zones from './zones.js';
import { union, subtract, protectedRanges, parseTarget } from './net.js';
import { read, PREFIX } from './settings.js';
import { allowlist } from './publicip.js';
import { getState } from './db.js';
import { cuttingAt } from './lists.js';
import { gateEntry } from '../public/entries.js';

const DIR = process.env.RADAR_GATE ?? '';
export const enabled = () => !!DIR && !PREFIX;

export function compile(blocks, zoned, allow, listed = []) {
  const own = blocks.map((b) => parseTarget(b.value)).filter(Boolean).flatMap((t) => [[t.start, t.end]]);
  return subtract(union([...own, ...zoned.map((z) => z.ranges), ...listed.map((l) => l.ranges)]), protectedRanges(allow));
}
// Cabecera «RADAR1 tramos suma versión» y, detrás, cada tramo: primera y última dirección.
export function pack(ranges) {
  const body = Buffer.alloc(ranges.length * 4);
  ranges.forEach((n, i) => body.writeUInt32LE(n, i * 4));
  const version = crypto.createHash('sha256').update(body).digest('hex').slice(0, 12);
  return { version, count: ranges.length / 2, data: Buffer.concat([Buffer.from(`RADAR1 ${ranges.length / 2} ${zlib.crc32(body)} ${version}\n`), body]) };
}

const reply = () => fs.readFile(path.join(DIR, 'estado', 'estado.json'), 'utf8').then(JSON.parse).catch(() => null);
let want = null; // lo último que se ha dejado escrito
let error = null;
let busy = false;
// Con listas grandes, juntarlo todo cada 10 segundos sería trabajo perdido: solo se rehace si cambia algo.
let packed = { from: [] };
function packOnce(from, make) {
  if (from.length !== packed.from.length || from.some((x, i) => x !== packed.from[i])) packed = { from, next: make() };
  return packed.next;
}
export async function sync() {
  if (busy) return;
  busy = true;
  try {
    // Si CrowdSec no responde se queda la lista que había: nunca se vacía por un fallo.
    const [blocks, zoned, allow, { on }, { list }] = await Promise.all([cs.activeBlocks(), zones.active(), allowlist(), read('gate'), read('entries')]);
    const listed = await cuttingAt(gateEntry(list)?.id);
    if (on && zoned.some((z) => !z.ranges.length) && !(await getState('zones.build'))) throw new Error('las redes de los países aún se están preparando');
    const next = packOnce([on, blocks.map((b) => b.value).sort().join(), allow.join(), ...zoned.map((z) => z.ranges), ...listed.map((l) => l.ranges)], () => pack(on ? compile(blocks, zoned, allow, listed) : []));
    const file = path.join(DIR, 'lista', 'lista.bin');
    // Se reescribe si cambia, si falta o si el proxy dice que no puede usarla.
    if (next.version !== want?.version || !(await fs.stat(file).catch(() => null)) || (await reply())?.error) {
      await fs.writeFile(`${file}.tmp`, next.data);
      await fs.rename(`${file}.tmp`, file);
    }
    want = { version: next.version, count: next.count };
    error = null;
  } catch (e) {
    if (error !== e.message) console.error('puerta:', e.message);
    error = e.message;
  } finally {
    busy = false;
  }
}

// Los ficheros que van en el proxy, con los puertos elegidos en Ajustes. Radar no los instala: serían
// programas que ejecuta nginx, y quien entrase en Radar mandaría también en el proxy.
const FILES = ['radar-puerta.lua', 'http_top.conf'];
export const files = ({ early }) => (early ? [...FILES, 'stream.conf'] : FILES);
export async function file(name, { early, port, inner }) {
  if (!files({ early }).includes(name)) throw new Error('fichero desconocido');
  const text = await fs.readFile(new URL(`../gate/${name}`, import.meta.url), 'utf8');
  // Solo una de las dos partes informa a Radar.
  if (early && name === 'http_top.conf') return text.replace('vigilar(true)', 'vigilar(false)');
  // De una vez: si se cambiasen por turnos, un puerto podría pisar al otro.
  return text.replace(/\b(4443|4444)\b/g, (p) => (p === '4443' ? port : inner));
}
export function start() {
  sync();
  setInterval(sync, 10e3).unref();
}

// El proxy informa cada pocos segundos de la lista que tiene puesta: solo entonces se da por aplicada.
export function judge(wanted, state, now) {
  const at = state && Number.isFinite(state.at) ? new Date(state.at * 1000) : null;
  const fresh = !!at && Math.abs(now - at) < 60e3;
  return { ok: !!wanted && fresh && state.version === wanted.version, fresh, at, count: +state?.count || 0, cuts: +state?.cuts || 0, problem: typeof state?.error === 'string' ? state.error.slice(0, 80) : null };
}
// La carpeta del servidor que se comparte con el proxy, según el propio sistema. Se prefiere escrita como en Ajustes.
export function sharedFolder(mounts, dir, folder) {
  const root = mounts.split('\n').map((l) => l.split(' ')).find((c) => c[4] === `${dir}/lista`)?.[3]?.replace(/\/lista$/, '');
  if (!root) return null;
  const mine = folder && `${folder}/nginx/custom/radar`;
  // Al sistema le falta el volumen: /volume1/docker/npm sale como /@syno/docker/npm.
  return mine && (root === mine || (folder.split('/').length > 2 && root.endsWith(mine.slice(mine.indexOf('/', 1))))) ? mine : root;
}
export async function shared() {
  if (!enabled()) return null;
  const mounts = await fs.readFile('/proc/self/mountinfo', 'utf8').catch(() => '');
  return sharedFolder(mounts, DIR, (await read('gate')).folder);
}
export async function status() {
  if (!enabled()) return null;
  return { ...judge(want, await reply(), Date.now()), error };
}
