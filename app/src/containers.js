// Los contenedores de Radar: cómo se llaman, si funcionan y desde cuándo, y arrancarlos o pararlos.
// La web no habla con Docker: quien entrase en Radar mandaría en todo el servidor. Se lo pide al proceso principal
// (main.js), que solo admite tres órdenes. Si él no tiene Docker, cada pieza dice lo suyo y solo se puede reiniciar Radar.
import crypto from 'node:crypto';
import { pool, getState, setState, inTurn } from './db.js';
import * as config from './config.js';
import { read, write, PREFIX, BOX_NAME } from './settings.js';
import { startedAt, alive } from './crowdsec.js';

// La copia de desarrollo no manda en los contenedores de verdad.
const enabled = () => !!process.send && (!PREFIX || process.env.RADAR_CONTROL_DEV === '1');
const KEY = `${PREFIX}containers`;
const STARTED = new Date(Date.now() - process.uptime() * 1000).toISOString();
const FRESH = 60e3; // el proceso principal da señales cada 20 segundos
export const WARMUP = 2 * 60e3; // lo que puede tardar una pieza en responder después de arrancar
export const ROLES = {
  radar: 'La web y el colector de registros', crowdsec: 'Detecta los ataques', db: 'Base de datos', console: 'Consola de CrowdSec',
};
export const ACTIONS = ['arrancar', 'parar', 'reiniciar'];
const { Invalid } = config;

// --- Los nombres ---
// Con la base de datos parada valen los últimos: hacen falta para volver a arrancarla.
let known = null;
export async function names() {
  try {
    known = (await read('containers')).names;
  } catch (e) {
    if (!known) throw e;
  }
  return known;
}

// --- Lo que se le pide al proceso principal y lo que cuenta ---
let told = null; // lo último que ha contado
let sent = null; // los nombres que ya sabe
if (enabled()) process.on('message', (m) => { if (m?.state) told = { ...m.state, at: Date.now() }; });
const say = (m) => new Promise((done, fail) => process.send(m, (e) => (e ? fail(e) : done())));
const reply = () => (told && Date.now() - told.at < FRESH ? told : null);
async function sync(roles) {
  const text = JSON.stringify(roles);
  if (sent === text) return;
  await say({ names: Object.values(roles).filter(Boolean) });
  sent = text;
}
// Da los nombres y espera un instante a que se miren esos contenedores.
const lacks = (s, roles) => !s || (!s.error && Object.values(roles).some((n) => n && s.all.includes(n) && !s.boxes[n]));
async function ask(roles) {
  if (!enabled()) return null;
  await sync(roles);
  for (let i = 0; i < 12 && lacks(reply(), roles); i++) await new Promise((done) => setTimeout(done, 250));
  return reply();
}

// --- Cómo está cada uno ---
// La consola no dice cuándo arrancó: se apunta desde cuándo responde sin fallos.
export function follow(old, ok, now, gap = 3 * 60e3) {
  if (!ok) return null;
  return { since: old && now - new Date(old.seen) < gap ? old.since : new Date(now).toISOString(), seen: new Date(now).toISOString() };
}
const answers = (url) => fetch(url, { signal: AbortSignal.timeout(4000) }).then((r) => r.ok, () => false);
let last = null; // la comprobación de cada minuto: quien abre Estado no espera a una consola parada
export async function watchConsole() {
  const name = (await names()).console;
  const url = process.env.RADAR_CONSOLE_CHECK ?? (name && `http://${name}:3000/api/health`);
  const ok = !!url && (await answers(url));
  // Con la base de datos parada solo se pierde el desde cuándo.
  const old = (await getState(KEY).catch(() => null))?.value?.console;
  const next = follow(old, ok, Date.now());
  if (old || next) await setState(pool, KEY, { console: next }).catch(() => {});
  last = { at: Date.now(), ok, since: next?.since ?? null };
  return last;
}
// Lo que responde la pieza (ok) y lo que dice Docker de su contenedor (box), en una sola palabra.
export function stateOf(ok, box, now = Date.now()) {
  if (box === undefined) return ok ? 'on' : 'mute'; // Docker no dice nada: Radar no tiene acceso, o no va en un contenedor
  if (box === null) return ok ? 'on' : 'missing'; // no hay ninguno con ese nombre
  if (box.state === 'restarting') return 'starting';
  if (box.state !== 'running') return 'off';
  return ok ? 'on' : now - new Date(box.since) < WARMUP ? 'starting' : 'mute';
}
// Sin Radar o sin su base de datos no hay desde dónde volver a arrancarlos: esos dos solo se reinician. Reiniciar uno parado lo arranca.
const KEEP_ON = { radar: 'Radar', db: 'La base de datos' };
export const actionsFor = (role, state) => (KEEP_ON[role] ? ['reiniciar'] : state === 'off' ? ['arrancar'] : ['reiniciar', 'parar']);

export async function view() {
  const roles = await names();
  const [s, collector, db, crowdsec, ui, link] = await Promise.all([
    ask(roles).catch(() => null),
    getState('collector').catch(() => null),
    pool.query('select pg_postmaster_start_time() at').then((r) => r.rows[0].at, () => null),
    startedAt().catch(() => null),
    last && Date.now() - last.at < 90e3 ? last : watchConsole().catch(() => ({ ok: false, since: null })),
    read('system').then((v) => v.console.on, () => false),
  ]);
  const probe = { crowdsec: [!!crowdsec || (await alive()), crowdsec], db: [!!db, db], console: [ui.ok, ui.since] };
  const manage = !!s && !s.error;
  const list = Object.keys(roles).map((role) => {
    const [ok, since] = probe[role];
    const name = roles[role];
    const box = manage && name ? s.boxes[name] ?? (s.all.includes(name) ? undefined : null) : undefined;
    const state = stateOf(ok, box);
    return {
      role, name: name || { db: 'PostgreSQL', crowdsec: 'CrowdSec', console: 'Consola' }[role], what: ROLES[role], state, ok: state === 'on',
      since: state === 'off' ? box.ended : box?.since ?? since, least: role === 'console' && !box, can: box ? actionsFor(role, state) : [], lost: box === null,
    };
    // Quien no usa la consola no la tiene: entonces no falta nada.
  }).filter((x) => x.role !== 'console' || link || !['mute', 'missing'].includes(x.state));
  // Radar es este mismo contenedor. Con la base parada no se sabe nada del colector: lo que falla entonces es ella.
  const beat = !db || (!!collector && Date.now() - new Date(collector.updated) < 60e3);
  const state = stateOf(beat, { state: 'running', since: STARTED });
  list.unshift({
    role: 'radar', name: s?.self ?? 'radar', what: ROLES.radar, state, ok: state === 'on', since: STARTED, least: false, can: s && db ? actionsFor('radar', state) : [], lost: false,
    ...(state === 'mute' && { error: 'El colector no da señales: no se están guardando los registros.' }),
  });
  return { list, names: roles, manage, all: manage ? s.all.filter((n) => n !== s.self) : [], doing: s?.doing ?? null, last: s?.last ?? null };
}

// --- Mandar ---
// Contesta en cuanto la orden está dada: puede que lo que se reinicie sea esta misma web. Quien la dio mira después cómo ha ido.
let asked = null; // lo último que se pidió desde aquí
const turn = inTurn(); // dos a la vez no se pisan
export const act = (role, action) => turn(async () => {
  if (!Object.hasOwn(ROLES, role) || !ACTIONS.includes(action)) throw new Invalid('Esa orden no existe.');
  if (KEEP_ON[role] && action !== 'reiniciar') throw new Invalid(`${KEEP_ON[role]} solo se puede reiniciar: sin eso no podrías volver a entrar en Radar.`);
  const roles = await names();
  const s = await ask(roles);
  if (!s) throw new Invalid('Ahora no se puede: el proceso principal de Radar no responde.');
  // Sin base de datos Radar no se abre, y ya no se podría arrancar nada desde aquí.
  if (role === 'radar' && !(await pool.query('select 1').then(() => true, () => false))) throw new Invalid('Reinicia antes la base de datos: sin ella, Radar no volvería a abrirse.');
  let name = null; // Radar
  if (role !== 'radar') {
    if (s.error) throw new Invalid(s.error);
    name = roles[role];
    if (!name || !s.all.includes(name)) throw new Invalid('Ese contenedor no existe. Revisa su nombre en Ajustes, Estado, Contenedores.');
  }
  if (s.doing || (asked && asked.id !== reply()?.last?.id && Date.now() - asked.at < 100e3)) throw new Invalid('Todavía se está haciendo lo anterior. Espera unos segundos.');
  const id = crypto.randomBytes(8).toString('hex');
  asked = { id, at: Date.now() };
  console.log(`contenedores: ${action} ${name ?? 'Radar'}`);
  await say({ act: { id, action, name } });
  return { ok: true, id };
});

// --- Cambiar los nombres ---
const LABEL = { crowdsec: 'CrowdSec', db: 'la base de datos', console: 'la consola' };
export function check(v, { all = null, self = null } = {}) {
  const out = {};
  for (const role of Object.keys(LABEL)) {
    const name = String(v?.[role] ?? '').trim();
    if (name && !BOX_NAME.test(name)) throw new Invalid(`«${name.slice(0, 40)}» no vale como nombre de contenedor. Solo lleva letras, números, puntos y guiones.`, role);
    if (name && name === self) throw new Invalid(`${name} es el contenedor de Radar.`, role);
    if (name && all && !all.includes(name)) throw new Invalid(`No hay ningún contenedor llamado ${name}.`, role);
    const twin = name && Object.keys(out).find((r) => out[r] === name);
    if (twin) throw new Invalid(`${name} ya está puesto en ${LABEL[twin]}.`, role);
    out[role] = name;
  }
  return out;
}
export function valid(v) {
  const s = reply();
  return check(v, s && !s.error ? { all: s.all, self: s.self } : {});
}
export async function rename(v) {
  const next = valid(v);
  known = (await write('containers', { names: next })).names;
  last = null; // la consola puede ser otra
  await ask(known);
  console.log(`contenedores: nombres ${Object.values(known).filter(Boolean).join(', ')}`);
}

export function start() {
  const go = () => watchConsole().catch((e) => console.error('contenedores:', e.message));
  go();
  setInterval(go, 60e3).unref();
  // Los nombres se dan ya: con la base de datos parada no se podrían leer.
  if (enabled()) names().then(sync).catch((e) => console.error('contenedores:', e.message));
}
