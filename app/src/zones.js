// Bloqueo de países y operadores enteros, y de las listas públicas que cortan. Son decenas de miles de redes: no pasan por CrowdSec, sino por
// una lista propia que el router recoge de aquí cada minuto (router/zones.sh) y cambia de una sola vez.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { pool, getState, setState, inTurn } from './db.js';
import { union, subtract, contains, toCidrs, protectedRanges, ipNumber } from './net.js';
import { PREFIX, DURATIONS, read } from './settings.js';
import { cuttingAt } from './lists.js';
import { mainEntry } from '../public/entries.js';
import { allowlist } from './publicip.js';

const KEY = `${PREFIX}zones`;
const GEO_DIR = process.env.GEO_DIR ?? '/geo';
export const MAX_NETS = 500000; // cabida de la lista del router
export const ZONE_DURATIONS = { ...DURATIONS, siempre: null };
export const isKey = (kind, key) => (kind === 'cc' ? /^[A-Z]{2}$/ : kind === 'asn' ? /^\d{1,10}$/ : /$^/).test(key);
export const targetOf = (z) => `${z.kind === 'cc' ? 'país' : 'operador'}:${z.key}`;

// --- Redes de cada zona ---
let building = null;
export function prepare() {
  return (building ??= (async () => {
    let stamp;
    try {
      stamp = ['city', 'asn'].map((f) => fs.statSync(path.join(GEO_DIR, `${f}.mmdb`))).map((s) => `${s.size}.${Math.round(s.mtimeMs)}`).join('-');
    } catch {
      return; // copia de desarrollo, sin las bases
    }
    if ((await getState('zones.build'))?.value.stamp === stamp) return;
    const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'build-zones.js');
    await new Promise((done, fail) => execFile(process.execPath, [script, GEO_DIR, stamp], { timeout: 300e3 }, (e, out) => {
      if (e) return fail(new Error(`no se han podido preparar las zonas: ${e.message.slice(0, 200)}`));
      console.log(out.trim());
      done();
    }));
    cache.clear();
    live.at = 0; // la siguiente vez se lee de nuevo
    built++;
  })().catch((e) => console.error(e.message)).finally(() => (building = null)));
}
const cache = new Map();
async function rangesOf({ kind, key }) {
  const id = `${kind}:${key}`;
  if (!cache.has(id)) {
    const { rows: [r] } = await pool.query('select ranges from zones where kind=$1 and key=$2', [kind, key]);
    if (!r) return []; // aún sin preparar: no se recuerda
    cache.set(id, Array.from({ length: r.ranges.length / 4 }, (_, i) => r.ranges.readUInt32BE(i * 4)));
  }
  return cache.get(id);
}
export async function sizes(kind, keys) {
  const { rows } = await pool.query('select key, nets, ips from zones where kind=$1 and ($2::text[] is null or key = any($2))', [kind, keys ?? null]);
  return new Map(rows.map((r) => [r.key, r]));
}

// --- Zonas bloqueadas ---
export async function list() {
  const now = Date.now();
  return ((await getState(KEY))?.value.list ?? []).filter((z) => !z.until || new Date(z.until) > now);
}
let live = { at: 0, items: [] };
export async function active(force = false) {
  if (force || Date.now() - live.at > 5000) {
    const safe = protectedRanges(await allowlist());
    // «cut» es lo que de verdad se corta: la zona sin lo protegido.
    const items = await Promise.all((await list()).map(async (z) => {
      const ranges = await rangesOf(z);
      return { ...z, ranges, cut: subtract(ranges, safe) };
    }));
    live = { at: Date.now(), items };
  }
  return live.items;
}
export const find = (ip, items) => {
  if (!items.length) return null;
  const n = ipNumber(ip);
  return items.find((z) => contains(z.cut ?? z.ranges, n)) ?? null;
};
const change = inTurn(); // dos cambios a la vez no se pisan
export const add = (items, duration) => change(async () => {
  const ms = DURATIONS[duration] ? parseInt(DURATIONS[duration], 10) * 3600e3 : null;
  const fresh = items.map((z) => ({ ...z, since: new Date(), until: ms ? new Date(Date.now() + ms) : null, duration }));
  const same = (a, b) => a.kind === b.kind && a.key === b.key;
  const next = [...(await list()).filter((z) => !fresh.some((f) => same(z, f))), ...fresh];
  const total = toCidrs(union([...await Promise.all(next.map(rangesOf)), ...(await listed()).map((l) => l.ranges)])).length;
  if (total > MAX_NETS) throw Object.assign(new Error(`Son demasiadas redes para el router: ${total.toLocaleString('es-ES')} de un máximo de ${MAX_NETS.toLocaleString('es-ES')}.`), { status: 400 });
  await setState(pool, KEY, { list: next });
  await active(true);
});
// Las de una copia: entran las que falten y sigan vigentes, hasta la misma fecha que tenían.
export const bring = (old) => change(async () => {
  const now = await list();
  const taken = new Set(now.map((z) => `${z.kind}:${z.key}`));
  const text = (v, max) => String(v ?? '').replace(/[\0-\x1f\x7f]/g, ' ').trim().slice(0, max);
  const fresh = [];
  for (const z of Array.isArray(old) ? old : []) {
    const id = `${z?.kind}:${z?.key}`;
    if (!isKey(z?.kind, String(z?.key)) || taken.has(id) || (z.until && !(Date.parse(z.until) > Date.now()))) continue;
    taken.add(id);
    fresh.push({ kind: z.kind, key: String(z.key), name: text(z.name, 200) || String(z.key), reason: text(z.reason, 200) || null, since: Date.parse(z.since) ? new Date(z.since) : new Date(), until: z.until ? new Date(z.until) : null, duration: z.until && Object.hasOwn(DURATIONS, z.duration ?? '') ? z.duration : z.until ? '30d' : 'siempre' });
  }
  if (!fresh.length) return 0;
  const next = [...now, ...fresh];
  if (toCidrs(union([...await Promise.all(next.map(rangesOf)), ...(await listed()).map((l) => l.ranges)])).length > MAX_NETS) throw Object.assign(new Error('Los países y operadores de la copia, con los de ahora, son demasiadas redes para el router.'), { status: 400 });
  await setState(pool, KEY, { list: next });
  await active(true);
  return fresh.length;
});
export const remove = (kind, keys) => change(async () => {
  const now = await list();
  const gone = now.filter((z) => z.kind === kind && keys.includes(z.key));
  if (gone.length) await setState(pool, KEY, { list: now.filter((z) => !gone.includes(z)) });
  await active(true);
  return gone;
});

// Lo que recibe el router: todas las redes juntas, sin las protegidas. La versión identifica el contenido.
let built = 0; // cuántas veces se han preparado las zonas: con la misma lista, las redes pueden ser otras
let compiled = { key: '' };
const listed = async () => cuttingAt(mainEntry((await read('entries')).list)?.id);
// Las listas crecen solas: si un día no cupiese todo, se deja fuera la más grande y lo demás sigue cortando.
export function fit(fixed, lists, safe, max = MAX_NETS) {
  const inside = [...lists].sort((a, b) => a.ranges.length - b.ranges.length);
  const left = [];
  for (;;) {
    const nets = toCidrs(subtract(union([...fixed, ...inside.map((l) => l.ranges)]), safe));
    if (nets.length <= max || !inside.length) return { nets, left };
    left.push(inside.pop().name);
  }
}
export async function forRouter() {
  const [items, lists, allow] = await Promise.all([active(), listed(), allowlist()]);
  const key = JSON.stringify([built, items.map((z) => [z.kind, z.key, z.ranges.length, z.ranges[0]]), lists.map((l) => [l.id, l.at]), allow]);
  if (compiled.key !== key) {
    const { nets, left } = fit(items.map((z) => z.ranges), lists, protectedRanges(allow));
    if (left.length) console.error(`listas: no caben en el router: ${left.join(', ')}`);
    const version = nets.length ? crypto.createHash('sha256').update(nets.join()).digest('hex').slice(0, 12) : 'vacia';
    compiled = { key, version, left, count: nets.length, body: gzipSync(`# ${version} ${nets.length}\n${nets.map((n) => n + '\n').join('')}# fin\n`) };
  }
  return compiled;
}
// El router informa de la versión que tiene puesta: solo entonces se da por aplicada.
export async function applied() {
  const [want, state] = await Promise.all([forRouter(), getState('router.zones')]);
  const s = state?.value;
  const complete = (await active()).every((z) => z.ranges.length);
  return { version: want.version, left: want.left, count: want.count, ok: complete && !!s && s.version === want.version && Date.now() - new Date(s.at) < 12 * 60e3, at: s?.at ?? null };
}
