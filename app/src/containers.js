// Los contenedores de Radar: cuáles son, si funcionan y desde cuándo, y arrancarlos o pararlos.
// La web no habla con Docker: quien entrase en Radar mandaría en todo el servidor. Se lo pide al proceso principal
// (main.js), que solo admite tres órdenes. Si él no tiene Docker, cada pieza dice lo suyo y solo se puede reiniciar Radar.
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import { isIP } from 'node:net';
import { pool, getState, setState, inTurn } from './db.js';
import * as config from './config.js';
import { read, write, PREFIX } from './settings.js';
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

// --- Cuál es cada uno ---
// Radar ya sabe por dónde llega a CrowdSec, a la base de datos y a la consola: con eso se reconoce su contenedor.
const CONSOLE = 'crowdsec-web-ui';
const only = (list) => (list.length === 1 ? list[0].name : null); // con dos posibles no se elige a ciegas
export function identify(role, at, list, self, ips = []) {
  const me = list.find((c) => c.name === self);
  // Solo valen los que comparten red con Radar: uno que se llame igual en otra puede ser de otra instalación.
  const near = list.filter((c) => c !== me && (!me || c.nets.some((n) => me.nets.includes(n))));
  const signs = role === 'console'
    ? [(c) => c.name === CONSOLE, (c) => c.service === CONSOLE, (c) => c.image.replace(/[:@].*$/, '').endsWith(`/${CONSOLE}`), (c) => /^\d+$/.test(at) && c.ports.includes(+at)]
    : [(c) => c.name === at, (c) => c.service === at, (c) => c.ips.some((ip) => ip === at || ips.includes(ip))];
  for (const is of signs) if (near.some(is)) return only(near.filter(is));
  return null;
}
const hostIn = (url) => { try { return new URL(url).hostname.replace(/^\[|\]$/g, ''); } catch { return ''; } };
// Con la base de datos parada vale lo último que se leyó de ella: hace falta para volver a arrancarla.
let known = { picked: {}, console: { on: true, at: '' } };
async function places() {
  try {
    const [{ picked }, system] = await Promise.all([read('containers'), read('system')]);
    known = { picked, console: system.console };
  } catch { /* sin base de datos */ }
  return { crowdsec: hostIn(config.crowdsec().url), db: config.db().host, console: String(known.console.at ?? '') };
}
// Un nombre que no es el del contenedor ni el de su servicio puede ser otro apodo suyo en la red de Docker: se sigue hasta su dirección.
const found = new Map();
async function addresses(host) {
  if (!host || isIP(host)) return [];
  const old = found.get(host);
  if (old && Date.now() - old.at < 60e3) return old.ips;
  const ips = await Promise.race([dns.lookup(host, { all: true }).then((l) => l.map((x) => x.address), () => []), new Promise((done) => setTimeout(done, 2000, []))]);
  found.set(host, { at: Date.now(), ips });
  return ips;
}
// Parado, un contenedor no tiene dirección ni puertos: se recuerda cuál era.
const was = new Map();
// De cada pieza: por dónde se llega, su contenedor, y si hay que preguntarlo porque no hay forma de saberlo.
export async function pieces(s) {
  const at = await places();
  const names = s?.list?.map((c) => c.name) ?? [];
  return Object.fromEntries(await Promise.all(Object.entries(at).map(async ([role, host]) => {
    if (!s || s.error) return [role, { at: host, name: null, ask: false }];
    let name = identify(role, host, s.list, s.self) ?? (role === 'console' ? null : identify(role, host, s.list, s.self, await addresses(host)));
    if (name) was.set(role, { host, name });
    else if (was.get(role)?.host === host && names.includes(was.get(role).name)) name = was.get(role).name;
    const said = known.picked[role]?.at === host ? known.picked[role].name : null;
    if (!name && said && names.includes(said)) name = said;
    return [role, { at: host, name, ask: !name && said !== '' }];
  })));
}

// --- Lo que se le pide al proceso principal y lo que cuenta ---
let told = null; // lo último que ha contado
let sent = null; // los contenedores que ya sabe
if (enabled()) process.on('message', (m) => { if (m?.state) told = { ...m.state, at: Date.now() }; });
const say = (m) => new Promise((done, fail) => process.send(m, (e) => (e ? fail(e) : done())));
const reply = () => (told && Date.now() - told.at < FRESH ? told : null);
// Para lo demás que se le pide al proceso principal: actualizar Radar (version.js).
export const principal = {
  // Recién arrancado aún no ha contado nada: se le pregunta.
  state: async () => reply() ?? (await ask()).s, say };
const namesOf = (roles) => Object.values(roles).map((r) => r.name).filter(Boolean);
async function sync(names) {
  const text = JSON.stringify(names);
  if (sent === text) return;
  await say({ names });
  sent = text;
}
// Reconoce los contenedores y espera un instante a que se miren.
async function ask() {
  if (enabled()) {
    if (!sent) await sync([]);
    for (let i = 0; i < 12; i++) {
      const s = reply();
      if (s) {
        const roles = await pieces(s);
        await sync(namesOf(roles));
        if (s.error || namesOf(roles).every((n) => s.boxes[n])) return { s, roles };
      }
      await new Promise((done) => setTimeout(done, 250));
    }
  }
  const s = reply();
  return { s, roles: await pieces(s) };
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
  const name = (await ask()).roles.console.name ?? CONSOLE; // sin Docker, el de la instalación normal
  const ok = await answers(process.env.RADAR_CONSOLE_CHECK ?? `http://${name}:3000/api/health`);
  // Con la base de datos parada solo se pierde el desde cuándo.
  const old = (await getState(KEY).catch(() => null))?.value?.console;
  const next = follow(old, ok, Date.now());
  if (old || next) await setState(pool, KEY, { console: next }).catch(() => {});
  last = { at: Date.now(), ok, since: next?.since ?? null };
  return last;
}
// Lo que responde la pieza (ok) y lo que dice Docker de su contenedor (box), en una sola palabra.
export function stateOf(ok, box, now = Date.now()) {
  if (!box) return ok ? 'on' : 'mute'; // Docker no dice nada: Radar no tiene acceso, o no va en un contenedor de aquí
  if (box.state === 'restarting') return 'starting';
  if (box.state !== 'running') return 'off';
  return ok ? 'on' : now - new Date(box.since) < WARMUP ? 'starting' : 'mute';
}
// Sin Radar o sin su base de datos no hay desde dónde volver a arrancarlos: esos dos solo se reinician. Reiniciar uno parado lo arranca.
const KEEP_ON = { radar: 'Radar', db: 'La base de datos' };
export const actionsFor = (role, state) => (KEEP_ON[role] ? ['reiniciar'] : state === 'off' ? ['arrancar'] : ['reiniciar', 'parar']);

export async function view() {
  const [{ s, roles }, collector, db, crowdsec, ui, link] = await Promise.all([
    ask(),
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
    const { name, ask: unsure } = roles[role];
    const box = name ? s.boxes[name] : undefined;
    const state = stateOf(ok, box);
    return {
      role, name: name || { db: 'PostgreSQL', crowdsec: 'CrowdSec', console: 'Consola' }[role], what: ROLES[role], state, ok: state === 'on',
      since: state === 'off' ? box.ended : box?.since ?? since, least: role === 'console' && !box, can: box ? actionsFor(role, state) : [], ask: unsure,
    };
    // Quien no usa la consola no la tiene: entonces no falta nada.
  }).filter((x) => x.role !== 'console' || link || x.state !== 'mute');
  // Radar es este mismo contenedor. Con la base parada no se sabe nada del colector: lo que falla entonces es ella.
  const beat = !db || (!!collector && Date.now() - new Date(collector.updated) < 60e3);
  const state = stateOf(beat, { state: 'running', since: STARTED });
  list.unshift({
    role: 'radar', name: s?.self ?? 'radar', what: ROLES.radar, state, ok: state === 'on', since: STARTED, least: false, can: s && db ? actionsFor('radar', state) : [], ask: false,
    ...(state === 'mute' && { error: 'El colector no da señales: no se están guardando los registros.' }),
  });
  // Los que podrían ser la pieza que no se reconoce.
  const free = manage && list.some((x) => x.ask) ? s.all.filter((n) => n !== s.self && !namesOf(roles).includes(n)) : [];
  return { list, manage, free, doing: s?.doing ?? null, last: s?.last ?? null };
}

// --- Mandar ---
// Contesta en cuanto la orden está dada: puede que lo que se reinicie sea esta misma web. Quien la dio mira después cómo ha ido.
let asked = null; // lo último que se pidió desde aquí
const turn = inTurn(); // dos a la vez no se pisan
export const act = (role, action) => turn(async () => {
  if (!Object.hasOwn(ROLES, role) || !ACTIONS.includes(action)) throw new Invalid('Esa orden no existe.');
  if (KEEP_ON[role] && action !== 'reiniciar') throw new Invalid(`${KEEP_ON[role]} solo se puede reiniciar: sin eso no podrías volver a entrar en Radar.`);
  const { s, roles } = await ask();
  if (!s) throw new Invalid('Ahora no se puede: el proceso principal de Radar no responde.');
  // Sin base de datos Radar no se abre, y ya no se podría arrancar nada desde aquí.
  if (role === 'radar' && !(await pool.query('select 1').then(() => true, () => false))) throw new Invalid('Reinicia antes la base de datos: sin ella, Radar no volvería a abrirse.');
  let name = null; // Radar
  if (role !== 'radar') {
    if (s.error) throw new Invalid(s.error);
    ({ name } = roles[role]);
    if (!name || !s.all.includes(name)) throw new Invalid('Radar no encuentra ese contenedor. Recarga la página.');
  }
  if (s.update?.job) throw new Invalid('Radar se está actualizando. Espera a que acabe.');
  if (s.doing || (asked && asked.id !== reply()?.last?.id && Date.now() - asked.at < 100e3)) throw new Invalid('Todavía se está haciendo lo anterior. Espera unos segundos.');
  const id = crypto.randomBytes(8).toString('hex');
  asked = { id, at: Date.now() };
  console.log(`contenedores: ${action} ${name ?? 'Radar'}`);
  await say({ act: { id, action, name } });
  return { ok: true, id };
});

// --- Lo que no se puede saber ---
// Pasa si la conexión va por una dirección que no es de ningún contenedor. Quien lo instaló sí sabe cuál es, o si está en otro sitio.
const LABEL = { crowdsec: 'CrowdSec', db: 'la base de datos', console: 'la consola' };
export function check(role, name, roles, s) {
  if (!Object.hasOwn(LABEL, role) || typeof name !== 'string') throw new Invalid('Esa pieza no existe.');
  if (!s || s.error) throw new Invalid('Ahora Radar no ve los contenedores. Prueba dentro de un momento.');
  if (!roles[role].ask) throw new Invalid(`Radar ya sabe cuál es el contenedor de ${LABEL[role]}.`);
  if (name === '') return;
  if (name === s.self) throw new Invalid(`${name} es el contenedor de Radar.`);
  if (!s.all.includes(name)) throw new Invalid('Ese contenedor ya no existe. Elige otro.');
  const twin = Object.keys(roles).find((r) => r !== role && roles[r].name === name);
  if (twin) throw new Invalid(`${name} es el de ${LABEL[twin]}.`);
}
export async function verify(role, name) {
  const { s, roles } = await ask();
  check(role, name, roles, s);
  return roles[role].at;
}
export const pick = (role, name) => turn(async () => {
  const at = await verify(role, name);
  await write('containers', { picked: { ...(await read('containers')).picked, [role]: { at, name } } });
  last = null; // la consola puede ser otra
  console.log(`contenedores: ${role} es ${name || 'de otro sitio'}`);
});

export function start() {
  const go = () => watchConsole().catch((e) => console.error('contenedores:', e.message));
  go();
  setInterval(go, 60e3).unref();
  // Se reconocen ya: con la base de datos parada harían falta para arrancarla.
  if (enabled()) ask().catch((e) => console.error('contenedores:', e.message));
}
