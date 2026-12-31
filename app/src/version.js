// Las versiones nuevas de Radar, en la web: buscarlas cada día, avisar y pedir al proceso principal que ponga la última.
import crypto from 'node:crypto';
import { pool, getState, setState, inTurn } from './db.js';
import { Invalid } from './config.js';
import { read, PREFIX } from './settings.js';
import { VERSION, newer, published } from './releases.js';
import { principal } from './containers.js';

const KEY = `${PREFIX}version`;
const DAY = 24 * 3600e3;
const turn = inTurn(); // buscar y cerrar el aviso a la vez no se pisan
const saved = async () => (await getState(KEY))?.value ?? {};
const save = (change) => turn(async () => {
  const next = { ...(await saved()), ...change };
  await setState(pool, KEY, next);
  return next;
});
// Si GitHub no contesta, se vuelve a probar a la hora siguiente.
export const due = (now, { auto, tried, error }) => auto && (!tried || now - new Date(tried) >= (error ? DAY / 25 : DAY));

export async function check() {
  const tried = new Date();
  try {
    return await save({ list: (await published()).slice(0, 30), tried, checked: tried, error: null });
  } catch (e) {
    await save({ tried, error: e.message });
    throw e;
  }
}
// Las que se han publicado después de la que hay puesta. Se guardan todas: tras actualizar, la cuenta sale sola.
export const pendingOf = (list, version = VERSION) => (Array.isArray(list) ? list : []).filter((r) => newer(r.v, version));
export async function news() {
  return pendingOf((await saved()).list);
}
export async function view() {
  const [st, { auto }] = await Promise.all([saved(), read('update')]);
  const u = (await principal.state())?.update ?? null;
  // El proceso principal solo recuerda cómo acabó la última hasta que se reinicia.
  if (u?.last && u.last.id !== st.last?.id) await save({ last: u.last });
  const list = pendingOf(st.list);
  return {
    now: VERSION, auto, checked: st.checked ?? null, error: st.error ?? null, list, hidden: !!list[0] && st.hidden === list[0].v,
    can: !!u?.can, why: u ? u.why : 'mute', job: u?.job ?? null, last: u?.last ?? st.last ?? null,
  };
}
export const hide = (v) => save({ hidden: String(v ?? '').slice(0, 20) });

// Solo se pide «actualiza»: qué versión es y de dónde sale lo decide el proceso principal.
export async function ready() {
  const u = (await principal.state())?.update;
  if (!u) throw new Invalid('Ahora no se puede: el proceso principal de Radar no responde.');
  if (!u.can) throw new Invalid('Este Radar no se puede actualizar desde aquí. En Ajustes, Sistema, General dice por qué.');
  if (u.job) throw new Invalid('Ya se está actualizando.');
  if (!(await news()).length) throw new Invalid('Ya tienes la última versión.');
}
export async function run() {
  const id = crypto.randomBytes(8).toString('hex');
  console.log('versión: se pide actualizar');
  await principal.say({ update: { id } });
  return { ok: true, id };
}

async function tick() {
  try {
    const [st, { auto }] = await Promise.all([saved(), read('update')]);
    if (due(Date.now(), { auto, tried: st.tried, error: st.error })) await check();
  } catch (e) {
    console.error('versión:', e.message);
  }
}
export function start() {
  setTimeout(tick, 30e3).unref();
  setInterval(tick, 3600e3).unref();
}
