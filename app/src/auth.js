import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { pool, getState, setState } from './db.js';
import { PREFIX } from './settings.js';

const TABLE = `${PREFIX}sessions`;
const KEY = `${PREFIX}auth`;
const DAYS = 7;
export const SESSION_S = DAYS * 86400;
const scrypt = promisify(crypto.scrypt);
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest();
const FIRST = `${PREFIX}first`; // la huella del código del primer acceso, mientras no haya contraseña

export const setup = (p = pool) => p.query(
  `create table if not exists ${TABLE} (id text primary key, created timestamptz not null default now(), seen timestamptz not null default now(), agent text)`);

// --- Contraseña ---
export async function checkPassword(password) {
  const saved = (await getState(KEY))?.value;
  if (!saved) return false;
  const hash = Buffer.from(saved.hash, 'base64');
  return crypto.timingSafeEqual(hash, await scrypt(String(password), Buffer.from(saved.salt, 'base64'), hash.length, COST));
}
async function sealed(password, changed) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64, COST);
  return { salt: salt.toString('base64'), hash: hash.toString('base64'), changed };
}
export const setPassword = async (password) => setState(pool, KEY, await sealed(password, new Date()));
// Solo si aún no hay ninguna: dos a la vez no se pisan.
const setFirst = async (password, changed) => (await pool.query('insert into state(key,value) values($1,$2) on conflict (key) do nothing', [KEY, JSON.stringify(await sealed(password, changed))])).rowCount > 0;

// --- Primer acceso: la contraseña la elige quien pueda leer el registro del contenedor ---
export const pending = async () => !(await getState(KEY));
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin las que se confunden
export async function newCode() {
  const code = Array.from({ length: 12 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
  await setState(pool, FIRST, { hash: sha(code).toString('base64') });
  return code.match(/.{4}/g).join('-');
}
export async function checkCode(code) {
  const saved = (await getState(FIRST))?.value;
  return !!saved && crypto.timingSafeEqual(Buffer.from(saved.hash, 'base64'), sha(String(code).toUpperCase().replace(/[^A-Z0-9]/g, '')));
}
export async function choose(password) {
  const done = await setFirst(password, new Date());
  await pool.query('delete from state where key=$1', [FIRST]);
  return done;
}
// Al arrancar. Quien viene de una versión con RADAR_PASSWORD en .env sigue entrando con la misma.
export async function prepare() {
  if (!(await pending())) return;
  if (process.env.RADAR_PASSWORD && !(await getState(FIRST))) {
    await setFirst(process.env.RADAR_PASSWORD, null);
    return console.log('contraseña: copiada de .env');
  }
  console.log(`\n  Radar aún no tiene contraseña. Ábrelo y elígela con este código: ${await newCode()}\n`);
}
export const passwordChanged = async () => (await getState(KEY))?.value.changed ?? null;
export async function resetPassword() {
  await pool.query('delete from state where key=$1', [KEY]);
  await pool.query(`delete from ${TABLE}`);
}

// --- Sesiones: la cookie lleva un secreto al azar y aquí solo se guarda su huella ---
const idOf = (token) => sha(token).toString('hex');
export async function openSession(agent) {
  const token = crypto.randomBytes(32).toString('base64url');
  await pool.query(`delete from ${TABLE} where created < now() - make_interval(days => ${DAYS})`);
  await pool.query(`insert into ${TABLE}(id,agent) values($1,$2)`, [idOf(token), String(agent ?? '').slice(0, 300)]);
  return token;
}
// Las que se han dado por buenas hace poco. Con la base de datos parada no hay dónde mirar, y sin esto no se podría volver a arrancar.
const good = new Map();
const GOOD_MS = 12 * 3600e3;
export const remembered = (token) => (token && Date.now() - (good.get(idOf(token)) ?? 0) < GOOD_MS ? idOf(token) : null);
export async function findSession(token) {
  if (!token) return null;
  const { rows } = await pool.query(`select id, seen from ${TABLE} where id=$1 and created > now() - make_interval(days => ${DAYS})`, [idOf(token)]);
  if (rows[0] && Date.now() - rows[0].seen > 5 * 60e3) await pool.query(`update ${TABLE} set seen=now() where id=$1`, [rows[0].id]);
  if (rows[0]) good.set(rows[0].id, Date.now());
  else good.delete(idOf(token));
  if (good.size > 500) good.delete(good.keys().next().value);
  return rows[0]?.id ?? null;
}
export async function carryOver(to) {
  const saved = (await getState(KEY))?.value;
  if (saved) await setState(to, KEY, saved);
  else await to.query('delete from state where key=$1', [KEY]);
  await to.query(`delete from ${TABLE}`);
}
export async function copySession(id, to) {
  const { rows: [s] } = await pool.query(`select id, created, agent from ${TABLE} where id=$1`, [id]);
  if (s) await to.query(`insert into ${TABLE}(id,created,agent) values($1,$2,$3) on conflict (id) do nothing`, [s.id, s.created, s.agent]);
}
export const listSessions = async (current) => (await pool.query(`select id, created, seen, agent from ${TABLE} where created > now() - make_interval(days => ${DAYS}) order by seen desc`))
  .rows.map(({ id, ...s }) => ({ ...s, id: id.slice(0, 16), current: id === current }));
export const closeSession = async (shortId) => (good.clear(), await pool.query(`delete from ${TABLE} where left(id,16)=$1`, [shortId])).rowCount;
export const closeOthers = async (current) => (good.clear(), await pool.query(`delete from ${TABLE} where id<>$1`, [current])).rowCount;
export const dropSession = (token) => {
  good.delete(idOf(token));
  return pool.query(`delete from ${TABLE} where id=$1`, [idOf(token)]);
};
