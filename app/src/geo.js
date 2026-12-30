// Actualizar la base de geolocalización desde Radar: con un botón o sola, cuando sale la de cada mes.
import { pool, getState, setState } from './db.js';
import { read, PREFIX } from './settings.js';
import { installed, writable, tidy, update, monthOf } from './geo-files.js';
import * as zones from './zones.js';

const KEY = `${PREFIX}geo`;
const JOBS = process.env.RADAR_JOBS === 'on';
let job = null; // por dónde va la que está en marcha

export const due = (now, { auto, edition, tried }) => auto && (!edition || edition < monthOf(now)) && (!tried || now - new Date(tried) > 20 * 3600e3);

export async function view() {
  const [now, can, state, { auto }] = await Promise.all([installed(), writable(), getState(KEY), read('geo')]);
  return { now, writable: can, auto, job, last: state?.value ?? null };
}
// Empieza y no espera: la página va preguntando.
export function run() {
  if (job) return;
  job = { step: 'mirar' };
  (async () => {
    const result = { at: new Date(), ok: false, edition: null };
    try {
      result.edition = await update({ say: (s) => (job = s) });
      result.ok = true;
      if (result.edition) console.log(`base de geolocalización: puesta la de ${result.edition}`);
    } catch (e) {
      result.error = e.message;
      console.error(`base de geolocalización: ${e.message}`);
    }
    await setState(pool, KEY, result).catch((e) => console.error('base de geolocalización:', e.message));
    job = null;
    // Las redes de cada país salen de aquí. La copia de desarrollo comparte esa tabla y no la toca.
    // Dos veces: si ya se estaban preparando, la primera solo espera a que acaben con la base anterior.
    if (JOBS && result.edition) await zones.prepare().then(zones.prepare);
  })();
}
async function tick() {
  try {
    const { auto, now, last } = await view();
    if (due(new Date(), { auto, edition: now?.edition, tried: last?.at })) run();
  } catch (e) {
    console.error('base de geolocalización:', e.message);
  }
}
export function start() {
  tidy();
  setTimeout(tick, 60e3).unref();
  setInterval(tick, 3600e3).unref();
}
