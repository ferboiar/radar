// Copias de seguridad: hacerlas, cuándo toca, cuántas se guardan y recuperarlas. Una cosa cada vez.
//   backup-file.js    el fichero: comprimido, cifrado y con su huella
//   backup-data.js    qué lleva cada parte y cómo se vuelve a poner
//   backup-places.js  dónde se guarda
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as config from './config.js';
import { pool, getState, setState, inTurn } from './db.js';
import { read, write, PREFIX } from './settings.js';
import { VERSION, newer } from './releases.js';
import { writeCopy, readCopy, headOf } from './backup-file.js';
import * as data from './backup-data.js';
import * as places from './backup-places.js';
import { allowlist } from './publicip.js';
import { principal, act } from './containers.js';
import * as telegram from './telegram.js';

const { Invalid } = config;
const KEY = `${PREFIX}backup`;
const BEFORE = 'antes-de-recuperar.copia'; // lo que había justo antes de la última recuperación
const TRIES = 3;
const AGAIN = 30 * 60e3;
const turn = inTurn();
const saved = async () => (await getState(KEY))?.value ?? {};
const save = (change) => turn(async () => {
  const next = { ...(await saved()), ...change };
  await setState(pool, KEY, next);
  return next;
});
// Seis letras que distinguen esta instalación de otra que guarde en el mismo sitio.
const instance = async () => crypto.createHash('sha256').update(`${PREFIX}${(await getState('instance'))?.value ?? ''}`).digest('hex').slice(0, 6);

// --- Cuándo toca ---
const lastDay = (y, m) => new Date(y, m + 1, 0).getDate();
const fits = (d, plan) => (plan.every === 'week' ? plan.days.includes(d.getDay() || 7) : d.getDate() === Math.min(plan.day, lastDay(d.getFullYear(), d.getMonth())));
// La última vez que tocó y la siguiente, en la hora de Radar.
export function slots(plan, now = new Date()) {
  const [hour, minute] = plan.time.split(':').map(Number);
  const find = (step) => {
    for (let i = 0; i < 70; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i * step, hour, minute);
      if (fits(d, plan) && (step > 0 ? d > now : d <= now)) return d;
    }
    return null;
  };
  return { last: find(-1), next: find(1) };
}
// mark: la última que ya se ha hecho o se ha dado por perdida. Si Radar estaba apagado a esa hora, se hace al volver.
export function due(plan, st, now = new Date()) {
  if (!plan.on || !st.mark) return null;
  const { last } = slots(plan, now);
  if (!last || last <= new Date(st.mark)) return null;
  const failed = st.failed && +new Date(st.failed.slot) === +last ? st.failed : null;
  return failed && now - new Date(failed.at) < AGAIN ? null : last;
}

// --- Lo que se está haciendo ---
let job = null; // { id, kind, step, done, total, name }
let result = null; // cómo acabó lo último que se pidió desde la página: { id, ok, error, field, open }
let opened = null; // la copia que se ha traído y comprobado, lista para recuperar
const busy = () => { if (job) throw new Invalid(job.kind === 'copy' ? 'Se está haciendo una copia. Espera a que acabe.' : 'Se está trabajando con otra copia. Espera a que acabe.'); };
const temp = (name) => path.join(places.TEMP, name);
function work(kind, more, fn) {
  busy();
  const mine = (job = { id: crypto.randomBytes(6).toString('hex'), kind, step: '', done: 0, total: 0, ...more });
  const step = (name, total = 0) => Object.assign(mine, { step: name, done: 0, total });
  const count = (done, total = mine.total) => Object.assign(mine, { done, total });
  const run = (async () => {
    try {
      if (!(await places.writable())) throw new Invalid('Radar no puede escribir en su carpeta «backup», y la necesita para preparar las copias.');
      await fs.mkdir(places.TEMP, { recursive: true, mode: 0o700 });
      const r = await fn({ step, count });
      result = { id: mine.id, kind, ok: true, ...r };
    } catch (e) {
      const known = e.code === 'ENOSPC' ? new Invalid('No queda sitio en el disco del servidor.') : e;
      result = { id: mine.id, kind, ok: false, error: known.message, field: known.field };
      console.error(`copias: ${kind === 'copy' ? 'no se ha podido hacer' : kind === 'open' ? 'no se puede abrir' : 'no se ha podido recuperar'}: ${known.message}`);
    } finally {
      job = null;
    }
    return result;
  })();
  return { id: mine.id, run };
}

// --- Hacer una copia ---
const WHAT = { config: 'la configuración', blocks: 'los bloqueos', history: 'el historial' };
async function make(slot, { step, count }) {
  const from = Date.now();
  const p = places.place();
  if (!p) throw new Invalid('Elige antes dónde guardar las copias.');
  const [plan, mine] = await Promise.all([read('backup'), instance()]);
  const { password } = config.backup();
  const made = new Date();
  const name = places.nameOf(made, mine);
  const file = temp(name);
  const missing = [];
  try {
    step('leer');
    const lines = data.linesOf(plan.parts, { made, secrets: !!password, onRows: (n, total) => count(n, total), missing: (part, e) => { missing.push(part); console.error(`copias: sin ${WHAT[part]}: ${e.message}`); } });
    const { size } = await writeCopy(file, { head: { made, version: VERSION, instance: mine, parts: plan.parts, secrets: !!password && plan.parts.includes('config') }, gzip: plan.gzip, password, lines });
    if (missing.length === plan.parts.length) throw new Error('CrowdSec no responde: no se han podido leer los bloqueos.');
    // Se vuelve a leer entera: una copia que no se puede abrir no es una copia.
    step('comprobar');
    const { has } = await data.summary(readCopy(file, password));
    step('guardar', size);
    await places.put(p, file, name, count);
    const st = await saved();
    let gone = [];
    let warn = missing.length ? `Va sin ${missing.map((x) => WHAT[x]).join(' ni ')}: CrowdSec no respondía.` : null;
    try {
      step('ordenar');
      gone = places.extra((await places.list(p)).map((f) => f.name), mine, plan.keep);
      for (const old of gone) await places.remove(p, old);
    } catch (e) {
      gone = [];
      warn = [warn, `No se han podido borrar las antiguas: ${e.message}`].filter(Boolean).join(' ');
    }
    const info = { parts: plan.parts.filter((x) => !missing.includes(x)), locked: !!password, gzip: plan.gzip, version: VERSION, made, rows: has.history && Object.values(has.history).reduce((a, b) => a + b, 0) };
    const known = Object.fromEntries(Object.entries({ ...st.known, [name]: info }).filter(([n]) => !gone.includes(n)).slice(-40));
    const last = { at: new Date(), ok: true, name, size, ms: Date.now() - from, warn, auto: !!slot, place: p.kind };
    await save({ known, last, failed: null, ...(slot && { mark: slot }) });
    console.log(`copias: ${name}, ${(size / 1e6).toFixed(1)} MB en ${Math.round((Date.now() - from) / 1000)} s${gone.length ? `. Se borran ${gone.length} antiguas` : ''}${warn ? `. ${warn}` : ''}`);
    return { name, size, warn };
  } catch (e) {
    const st = await saved().catch(() => ({}));
    const n = slot && st.failed && +new Date(st.failed.slot) === +slot ? st.failed.n + 1 : 1;
    await save({ last: { at: new Date(), ok: false, error: e.code === 'ENOSPC' ? 'No queda sitio en el disco del servidor.' : e.message, auto: !!slot, place: p.kind, good: st.last?.ok ? st.last.at : st.last?.good ?? null },
      ...(slot && { failed: { slot, n, at: new Date() }, ...(n >= TRIES && { mark: slot }) }) }).catch(() => {});
    throw Object.assign(e, { tries: n });
  } finally {
    await fs.rm(file, { force: true });
  }
}
export const start = () => { opened = null; return work('copy', { auto: false }, (t) => make(null, t)).id; };

// Un fallo se cuenta por Telegram solo cuando ya no se va a volver a intentar.
async function tell(text) {
  try {
    if (telegram.configured() && (await read('alerts')).backup.on) await telegram.send(text);
  } catch (e) {
    console.error('copias: aviso:', e.message);
  }
}
async function tick() {
  try {
    if (job) return;
    const [plan, st] = await Promise.all([read('backup'), saved()]);
    if (plan.on && places.place() && !st.mark) return void (await save({ mark: new Date() })); // la programación ha venido en una copia
    const slot = places.place() && due(plan, st);
    if (!slot || job) return;
    const r = await work('copy', { auto: true }, (t) => make(slot, t)).run;
    if (r.ok) return r.warn && void (await tell(`🟠 <b>La copia de seguridad se ha hecho a medias</b>\n${telegram.esc(r.warn)}`));
    const { failed, last } = await saved();
    if (failed?.n >= TRIES) await tell(`🔴 <b>No se ha podido hacer la copia de seguridad</b>\n${telegram.esc(last.error)}\nSe ha intentado ${TRIES} veces. La próxima será cuando toque. Está en Ajustes, Sistema, Backup.`);
  } catch (e) {
    console.error('copias:', e.message);
  }
}
export function follow() {
  places.tidy();
  setTimeout(tick, 60e3).unref();
  setInterval(tick, 60e3).unref();
}

// --- Las que hay ---
const beforeFile = () => path.join(places.DIR, BEFORE);
async function before() {
  try {
    const [{ size }, h] = await Promise.all([fs.stat(beforeFile()), fs.open(beforeFile())]);
    try {
      const b = Buffer.alloc(4096);
      const head = headOf(b.subarray(0, (await h.read(b, 0, 4096, 0)).bytesRead));
      return head && { name: BEFORE, size, at: head.made, parts: head.parts, version: head.version, locked: false, before: true };
    } finally {
      await h.close();
    }
  } catch {
    return null;
  }
}
export async function copies() {
  const p = places.place();
  if (!p) return { list: [], before: await before() };
  const [files, st, mine] = await Promise.all([places.list(p), saved(), instance()]);
  const known = { ...st.known };
  let learned = false;
  // De las que no ha hecho este Radar se lee el principio, una sola vez.
  for (const f of files.filter((x) => !known[x.name]).slice(0, 20)) {
    const h = headOf(await places.peek(p, f.name).catch(() => Buffer.alloc(0)));
    if (h) learned = !!(known[f.name] = { parts: h.parts, locked: h.locked, gzip: h.gzip, version: h.version, made: h.made });
  }
  if (learned) await save({ known: Object.fromEntries(Object.entries(known).filter(([n]) => files.some((f) => f.name === n))) });
  return {
    list: files.map((f) => {
      const { at, instance: who } = places.parseName(f.name);
      const k = known[f.name];
      return { name: f.name, size: f.size, at: k?.made ?? at, parts: k?.parts ?? null, locked: k?.locked ?? null, version: k?.version ?? null, rows: k?.rows ?? null, own: who === mine };
    }),
    before: await before(),
  };
}
const exists = (name) => { if (!places.parseName(name)) throw new Invalid('Esa copia no existe.'); return name; };
export async function drop(name) {
  busy();
  if (name === BEFORE) return fs.rm(beforeFile(), { force: true });
  await places.remove(places.place() ?? { kind: 'local' }, exists(name));
  console.log(`copias: se borra ${name}`);
}
export const download = (name) => places.stream(places.place() ?? { kind: 'local' }, exists(name));

// --- Recuperar ---
// Primero se trae y se lee entera. Lo que se enseña después es lo que de verdad lleva.
export function open({ name, password }) {
  const own = name === BEFORE;
  if (!own) exists(name);
  if (password !== undefined && (typeof password !== 'string' || password.length > 200)) throw new Invalid('Esa contraseña no es válida.', 'password');
  busy();
  opened = null;
  return work('open', { name }, async ({ step, count }) => {
    const file = own ? beforeFile() : temp('abierta.copia');
    if (!own) {
      step('traer');
      await places.get(places.place() ?? { kind: 'local' }, name, file, count);
    }
    step('comprobar');
    // Si no se escribe otra, vale la de ahora: casi siempre es la misma.
    const { password: ours } = config.backup();
    const h = await fs.open(file);
    const b = Buffer.alloc(4096);
    let head;
    try { head = headOf(b.subarray(0, (await h.read(b, 0, 4096, 0)).bytesRead)); } finally { await h.close(); }
    if (head?.version && newer(head.version, VERSION)) throw new Invalid(`Esa copia es de Radar ${head.version}, más nuevo que este. Actualiza Radar antes de recuperarla.`);
    let key = password || (head?.locked ? ours : undefined);
    let seen;
    try {
      seen = await data.summary(readCopy(file, key));
    } catch (e) {
      if (e.field === 'password' && !password && head?.locked) throw new Invalid('Escribe la contraseña con la que se hizo esta copia.', 'password');
      throw e;
    }
    const parts = Object.keys(seen.has).filter((x) => seen.has[x]);
    if (!parts.length) throw new Invalid('Esa copia está vacía.');
    opened = { id: crypto.randomBytes(6).toString('hex'), name, file, key, parts, total: Object.values(seen.has.history ?? {}).reduce((a, n) => a + n, 0) };
    return { open: { id: opened.id, name, at: seen.head.made, version: seen.head.version, locked: seen.head.locked, has: seen.has } };
  }).id;
}
export function check({ id, parts }) {
  busy();
  if (!opened || opened.id !== id) throw new Invalid('Vuelve a elegir la copia.');
  const chosen = Array.isArray(parts) ? opened.parts.filter((x) => parts.includes(x)) : [];
  if (!chosen.length) throw new Invalid('Elige qué recuperar.');
  if (PREFIX && chosen.includes('history')) throw new Invalid('Es una copia de desarrollo: comparte la base de datos con el Radar de verdad y no puede cambiarla.');
  return chosen;
}
export function restore(asked) {
  const parts = check(asked);
  const { key, total, name } = opened;
  let { file } = opened;
  return work('restore', { name }, async ({ step, count }) => {
    const done = { at: new Date(), name, parts, blocks: null, wrong: [] };
    // Lo de ahora se guarda antes, para poder volver. Si la que se recupera es justo esa, no se pisa.
    step('guardar');
    const old = temp('antes.copia');
    const missing = [];
    await writeCopy(old, { head: { made: new Date(), version: VERSION, instance: await instance(), parts, secrets: parts.includes('config'), before: true }, gzip: true, mode: 0o600, lines: data.linesOf(parts, { secrets: true, onRows: count, missing: (x) => missing.push(x) }) });
    await data.summary(readCopy(old));
    if (missing.length) throw new Error('CrowdSec no responde, y sin él no se pueden recuperar los bloqueos. Prueba más tarde o quítalos de lo elegido.');
    if (name === BEFORE) await fs.copyFile(file, (file = temp('abierta.copia')));
    await fs.rename(old, beforeFile());
    // De más delicado a menos: el historial va en un solo paso y, si falla, no ha cambiado nada.
    if (parts.includes('history')) {
      step('historial', total);
      done.history = await data.restoreHistory(readCopy(file, key), { onRows: count, total });
    }
    const v = await data.pick(readCopy(file, key), parts);
    if (parts.includes('config')) {
      step('config');
      done.wrong = (await data.restoreConfig({ settings: v.settings, input: v.input, secrets: v.secrets })).wrong;
    }
    if (parts.includes('blocks')) {
      step('bloqueos');
      const { back, ...sum } = await data.restoreBlocks(v, await allowlist());
      done.blocks = sum;
    }
    await save({ restored: done });
    opened = null;
    await fs.rm(temp('abierta.copia'), { force: true });
    console.log(`copias: recuperado ${parts.map((x) => WHAT[x]).join(', ')} de ${name}`);
    // Con otra configuración u otro historial, Radar empieza de cero: así no queda nada de antes en memoria.
    const again = parts.some((x) => x !== 'blocks');
    if (again) setTimeout(() => act('radar', 'reiniciar').catch((e) => console.error('copias: no se ha podido reiniciar Radar:', e.message)), 1500);
    return { restored: done, restart: again };
  }).id;
}

// --- Lo que ve la página ---
export async function view() {
  const [plan, st, can, free, s] = await Promise.all([read('backup'), saved(), places.writable(), places.free(), principal.state().catch(() => null)]);
  const p = places.place();
  const { next } = slots(plan);
  const pending = plan.on && p && due(plan, st);
  return {
    place: p, folder: s?.folder ?? null, writable: can, free: can ? free : null, locked: !!config.backup().password, plan,
    next: plan.on && p ? (pending ? new Date() : st.failed && !(new Date(st.mark) >= new Date(st.failed.slot)) ? new Date(+new Date(st.failed.at) + AGAIN) : next) : null,
    last: st.last ?? null, restored: st.restored ?? null, job: job && { ...job }, result,
  };
}
export async function setPlan(v) {
  if (v?.on && !places.place()) throw new Invalid('Elige antes dónde guardar las copias.');
  if (!Array.isArray(v?.parts) || !v.parts.length) throw new Invalid('Elige al menos una cosa que guardar.', 'parts');
  if (v.every === 'week' && (!Array.isArray(v.days) || !v.days.length)) throw new Invalid('Elige al menos un día de la semana.', 'days');
  const was = await read('backup');
  const next = await write('backup', v);
  // Al cambiar los días o la hora se cuenta desde ahora: no se hace de golpe la que habría tocado ayer.
  const when = (x) => JSON.stringify([x.on, x.every, x.days, x.day, x.time]);
  if (when(was) !== when(next) || !(await saved()).mark) await save({ mark: new Date(), failed: null });
  return next;
}
export function setPassword(v) {
  const { password, ...rest } = config.backup();
  config.save('backup', v ? { ...rest, password: config.cleanBackupPassword(v) } : rest);
}
// Al cambiar de destino, lo apuntado de las copias del anterior ya no sirve.
export async function setPlace(fn) {
  busy();
  if (!(await places.writable())) throw new Invalid('Radar no puede escribir en su carpeta «backup», y la necesita para preparar las copias.');
  const p = await fn();
  opened = null;
  await save({ known: {} });
  console.log(`copias: destino ${p.kind}`);
  return p;
}
