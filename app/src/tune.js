// Lo que se ajusta de CrowdSec desde Radar: cuándo salta cada regla propia, qué registros lee de cada entrada y
// cuánto guarda sus alertas. Radar solo escribe números y nombres en RADAR_CROWDSEC/orden; dentro del contenedor de
// CrowdSec, crowdsec/vigilar.sh los revisa, los prueba, recarga y responde en RADAR_CROWDSEC/estado.
// Lo que no se haya elegido vale lo que digan los ficheros con los que se instaló.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pool, getState, setState } from './db.js';
import { Invalid } from './config.js';
import { read, write, PREFIX } from './settings.js';
import { SOFTWARE, entryOf, mainEntry } from '../public/entries.js';

const DIR = process.env.RADAR_CROWDSEC ?? '';
// La copia de desarrollo no manda en el CrowdSec de verdad: solo si se le da una carpeta propia y lo dice.
export const enabled = () => !!DIR && (!PREFIX || process.env.RADAR_CROWDSEC_DEV === '1');
const KEY = `${PREFIX}settings.tune`;
export const RULES = { lento: 'radar/escaneo-lento', insistencia: 'radar/insistencia-puerto', sensible: 'radar/puerto-sensible' };
const FRESH = 90e3; // informa cada 20 segundos

// --- Lo elegido ---
const whole = (v, min, max) => (/^\d{1,7}$/.test(String(v ?? '').trim()) && +v >= min && +v <= max ? +v : null);
export function cleanRules(v) {
  const out = {};
  for (const id of Object.keys(RULES)) {
    const r = v?.[id] ?? {};
    const capacity = whole(r.capacity, 1, 1000);
    const leak = whole(r.leak, 1, 1440);
    if (!capacity) throw new Invalid('Escribe un número entero, de 1 a 1.000.', `${id}-capacity`);
    if (!leak) throw new Invalid('Escribe los minutos, de 1 a 1.440 (un día).', `${id}-leak`);
    out[id] = { capacity, leak };
    if (id !== 'sensible') continue;
    const list = (Array.isArray(r.ports) ? r.ports : String(r.ports ?? '').split(/[\s,;]+/)).map((p) => String(p).trim()).filter(Boolean);
    const bad = list.find((p) => !whole(p, 1, 65535));
    if (bad) throw new Invalid(`«${bad.slice(0, 20)}» no es un puerto. Van de 1 a 65535, separados por comas.`, 'sensible-ports');
    if (!list.length) throw new Invalid('Escribe al menos un puerto.', 'sensible-ports');
    out[id].ports = [...new Set(list.map(Number))].sort((a, b) => a - b);
    if (out[id].ports.length > 100) throw new Invalid('Son demasiados puertos: el máximo son 100.', 'sensible-ports');
  }
  return out;
}
export const DAYS = [30, 90, 180, 400];
export const ITEMS = [10000, 50000, 200000];
export function cleanKeep(v) {
  const days = whole(v?.days, 1, 3650);
  const items = whole(v?.items, 1000, 1000000);
  if (!days || !items) throw new Invalid('Elige cuánto tiempo y cuántas alertas se guardan.', 'keep');
  return { days, items };
}
const FOLDER = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,60}$/;
const FILE = /^[A-Za-z0-9_*][A-Za-z0-9_.*-]*(\/[A-Za-z0-9_*][A-Za-z0-9_.*-]*)?$/;
export function cleanLogs(v, entry) {
  if (!FOLDER.test(v?.folder ?? '')) throw new Invalid('Elige la carpeta de sus registros.', 'folder');
  if (v.on === false) return { folder: v.folder, files: [] };
  if (!SOFTWARE[entry.software]?.type) throw new Invalid('Elige antes, en Datos, qué programa escribe estos registros.', 'files');
  const files = [...new Set((Array.isArray(v.files) ? v.files : String(v.files ?? '').split('\n')).map((f) => String(f).trim()).filter(Boolean))];
  if (!files.length) throw new Invalid('Escribe qué ficheros se leen, por ejemplo *.log.', 'files');
  const bad = files.find((f) => !FILE.test(f) || f.length > 120);
  if (bad) throw new Invalid(`«${bad.slice(0, 40)}» no vale. Escribe solo el nombre dentro de la carpeta, por ejemplo *.log.`, 'files');
  if (files.length > 10) throw new Invalid('Son demasiados: el máximo son 10.', 'files');
  return { folder: v.folder, files };
}
// Lo guardado que ya no valga se toma como no elegido.
const safe = (fn) => { try { return fn(); } catch { return null; } };
async function stored() {
  const v = (await getState(KEY))?.value ?? {};
  return {
    rules: v.rules ? safe(() => cleanRules(v.rules)) : null,
    keep: v.keep ? safe(() => cleanKeep(v.keep)) : null,
    logs: Object.fromEntries(Object.entries(v.logs ?? {}).filter(([id, l]) => /^[a-z0-9]{1,16}$/.test(id) && FOLDER.test(l?.folder ?? '') && Array.isArray(l.files) && l.files.every((f) => FILE.test(f)))),
  };
}

// --- La orden: lo que lee vigilar.sh ---
export function order({ rules, keep, logs }, entries) {
  const mine = entries.filter((e) => logs[e.id] && e !== mainEntry(entries)).map((e) => ({ s: SOFTWARE[e.software], ...logs[e.id] }))
    .filter((l, i, a) => a.findIndex((x) => x.folder === l.folder) === i && (l.s.type || !l.files.length));
  return {
    ...(rules && { rules: Object.fromEntries(Object.entries(rules).map(([id, r]) => [RULES[id], r])) }),
    ...(keep && { keep }),
    ...(mine.length && { logs: mine.map((l) => ({ name: l.folder, type: l.s.type ?? 'syslog', files: l.files })) }),
    ...(mine.some((l) => l.files.length) && { collections: [...new Set(mine.filter((l) => l.files.length).map((l) => l.s.collection))] }),
  };
}
const FILE_AT = () => path.join(DIR, 'orden', 'orden.json');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const written = () => fs.readFile(FILE_AT(), 'utf8').then((t) => { const { id, ...body } = JSON.parse(t); return { id, body }; }).catch(() => null);
async function put(body) {
  const id = crypto.randomBytes(8).toString('hex');
  const tmp = `${FILE_AT()}.tmp`;
  try {
    await fs.writeFile(tmp, JSON.stringify({ id, ...body }));
    await fs.rename(tmp, FILE_AT());
  } catch (e) {
    console.error('crowdsec: orden:', e.message);
    throw new Invalid('Radar no puede escribir en la carpeta que comparte con CrowdSec. Revisa sus permisos.');
  }
  return id;
}

// --- Lo que responde ---
const minutes = (d) => Math.round([...String(d ?? '').matchAll(/([\d.]+)(h|m|s)/g)].reduce((n, [, v, u]) => n + v * { h: 60, m: 1, s: 1 / 60 }[u], 0));
const days = (d) => { const m = /^(\d+)d$/.exec(d ?? ''); return m ? +m[1] : Math.round(minutes(d) / 1440); };
// Los valores de los ficheros con los que se instaló, con la misma forma que lo elegido.
export function baseOf(s) {
  const rules = {};
  for (const [id, name] of Object.entries(RULES)) {
    const r = (Array.isArray(s?.rules) ? s.rules : []).find((x) => x?.name === name);
    if (!r) continue;
    rules[id] = { capacity: +r.capacity || 1, leak: minutes(r.leakspeed) || 1 };
    if (id === 'sensible') rules[id].ports = [...(/dst_port in \[([^\]]*)\]/.exec(r.filter ?? '')?.[1] ?? '').matchAll(/\d+/g)].map(([p]) => +p);
  }
  const logs = (Array.isArray(s?.logs) ? s.logs : []).map((l) => ({ name: String(l.file ?? '').replace(/\.ya?ml$/, ''), type: String(l.type ?? ''), files: (Array.isArray(l.files) ? l.files : []).map(String) }));
  return { rules, keep: { days: days(s?.keep?.max_age) || 7, items: +s?.keep?.max_items || 5000 }, logs };
}
// Las carpetas que ve CrowdSec y unos cuantos ficheros de cada una.
export function foldersOf(lines) {
  const out = new Map();
  for (const l of Array.isArray(lines) ? lines : []) {
    const [, kind, name, rest] = /^([df]) ([^/]+)(?:\/(.+))?$/.exec(String(l)) ?? [];
    if (!name || !FOLDER.test(name)) continue;
    if (!out.has(name)) out.set(name, []);
    if (kind === 'f' && rest) out.get(name).push(rest);
  }
  return [...out].map(([name, files]) => ({ name, count: files.length, files: files.sort().slice(0, 12) })).sort((a, b) => a.name.localeCompare(b.name, 'es'));
}
const reply = () => fs.readFile(path.join(DIR, 'estado', 'estado.json'), 'utf8').then(JSON.parse).catch(() => null);
const fresh = (s) => !!s && Math.abs(Date.now() - s.at * 1000) < FRESH;

export async function view() {
  if (!enabled()) return { on: false };
  const [s, now, file, { list }] = await Promise.all([reply(), stored(), written(), read('entries')]);
  const base = baseOf(s);
  const logs = {};
  for (const e of list) {
    if (e === mainEntry(list)) continue;
    const chosen = now.logs[e.id];
    // Sin elegir nada, lo que diga el fichero de su carpeta.
    const hand = !chosen && base.logs.find((l) => l.files.length && l.files.every((f) => entryOf(f, list) === e || entryOf(f.replaceAll('*', 'x'), list) === e));
    logs[e.id] = chosen ? { ...chosen, own: true } : hand ? { folder: hand.name, files: hand.files.map((f) => f.replace(`/entradas/${hand.name}/`, '')), own: false } : null;
  }
  return {
    on: true, ok: fresh(s), at: s ? new Date(s.at * 1000) : null, error: s?.error ? String(s.error).slice(0, 400) : null,
    waiting: !!file && fresh(s) && file.id !== s.id,
    rules: now.rules ?? base.rules, keep: now.keep ?? base.keep, own: { rules: !!now.rules, keep: !!now.keep },
    base: { rules: base.rules, keep: base.keep }, logs, folders: foldersOf(s?.files), days: DAYS, items: ITEMS,
  };
}

// --- Cambiar ---
// Se pide, se espera a que CrowdSec lo acepte y entonces se guarda. Si no lo acepta, se vuelve a pedir lo de antes.
let queue = Promise.resolve();
const inTurn = (fn) => (queue = queue.then(fn, fn));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function outcome(id, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(500)) {
    const s = await reply();
    if (s?.id === id) return { ok: !s.error, error: s.error };
  }
  return { ok: false, error: 'CrowdSec no ha contestado a tiempo. No se ha cambiado nada: prueba otra vez en unos minutos.' };
}
export const change = (fn) => inTurn(async () => {
  if (!enabled()) throw new Invalid('Falta la carpeta que Radar comparte con CrowdSec. En el manual, en Actualizar, se explica cómo añadirla.');
  const [now, { list }] = await Promise.all([stored(), read('entries')]);
  const next = fn(now, list);
  const [before, body] = [order(now, list), order(next, list)];
  if (!same(before, body) || !same((await written())?.body ?? {}, body)) {
    if (!fresh(await reply())) throw new Invalid('CrowdSec no responde, así que ahora no se puede cambiar. Mira Ajustes, Sistema, Estado.');
    const r = await outcome(await put(body), 100e3);
    if (!r.ok) {
      await put(before);
      throw new Invalid(String(r.error).slice(0, 400));
    }
  }
  await setState(pool, KEY, next);
});
export const setRules = (v) => { const rules = v ? cleanRules(v) : null; return change((now) => ({ ...now, rules })); };
export const setKeep = (v) => { const keep = v ? cleanKeep(v) : null; return change((now) => ({ ...now, keep })); };
export async function setLogs(id, v) {
  const { list } = await read('entries');
  const entry = list.find((e) => e.id === id);
  if (!entry || entry === mainEntry(list)) throw new Invalid('Esa entrada ya no existe.');
  const logs = v ? cleanLogs(v, entry) : null;
  if (logs) {
    const other = Object.entries((await view()).logs ?? {}).find(([k, l]) => k !== id && l?.folder === logs.folder && l.files.length);
    if (other) throw new Invalid(`Esa carpeta ya se lee para ${list.find((e) => e.id === other[0]).name}.`, 'folder');
  }
  await change((now) => {
    const { [id]: _, ...rest } = now.logs;
    return { ...now, logs: logs ? { ...rest, [id]: logs } : rest };
  });
  // Lo que se lee tiene que contar para esta entrada.
  if (logs?.files.length && logs.files.some((f) => entryOf(`/entradas/${logs.folder}/${f}`, list) !== entry)) {
    const now = (await read('entries')).list;
    await write('entries', { list: now.map((e) => (e.id === id ? { ...e, match: [...new Set([...e.match.slice(0, 9), `/entradas/${logs.folder}/*`])] } : e)) });
  }
}

// Si cambia una entrada, la base de datos o se borra la carpeta, la orden se escribe otra vez.
let last = null;
export const sync = () => inTurn(async () => {
  try {
    const [now, { list }] = await Promise.all([stored(), read('entries')]);
    const body = order(now, list);
    const file = await written();
    if (!same(file?.body ?? {}, body)) await put(body);
    last = null;
  } catch (e) {
    if (last !== e.message) console.error('crowdsec: ajustes:', e.message);
    last = e.message;
  }
});
export function start() {
  sync();
  setInterval(sync, 30e3).unref();
}
