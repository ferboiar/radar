// Las IP públicas propias, para no bloquearlas nunca. Casi siempre son dinámicas: se miran cada pocos minutos.
// Cada entrada dice de dónde sale la suya:
//   logs  de los registros de su router, que traen la dirección a la que iba cada intento. Se sabe al instante.
//   here  la de la conexión de este servidor: se pregunta a tres servicios, y tienen que coincidir dos.
//   name  la de un dominio que la sigue (DNS dinámico).
//   no    no se busca.
import dns from 'node:dns/promises';
import { pool, getState, setState } from './db.js';
import { parseTarget, isPrivate } from './net.js';
import { read, PREFIX } from './settings.js';
import { ipOf } from '../public/entries.js';

const KEY = `${PREFIX}publicip`;
const EVERY = 5 * 60e3;
const plain = (text) => text.trim();
// Por HTTPS y a una dirección IPv4: con una consulta DNS sin firmar, alguien en medio podría colar su propia IP en la lista.
const SERVICES = [
  ['https://1.1.1.1/cdn-cgi/trace', (text) => /^ip=(.+)$/m.exec(text)?.[1] ?? ''],
  ['https://checkip.amazonaws.com', plain],
  ['https://api.ipify.org', plain],
];
export const usableIp = (v) => {
  const t = parseTarget(v);
  return t && t.prefix === 32 && !isPrivate(t.ip) ? t.ip : null;
};
export async function askOutside(get = fetch) {
  const answers = await Promise.all(SERVICES.map(async ([url, pick]) => {
    try {
      const r = await get(url, { signal: AbortSignal.timeout(8000), redirect: 'error' });
      return r.ok ? usableIp(pick((await r.text()).slice(0, 2000))) : null;
    } catch {
      return null;
    }
  }));
  const good = answers.find((ip, i) => ip && answers.indexOf(ip) !== i);
  if (!good) throw new Error(answers.some(Boolean) ? 'los servicios consultados no coinciden' : 'no hay respuesta de Internet');
  return [good];
}
export async function askName(name, resolve = (n) => dns.resolve4(n)) {
  const ips = (await resolve(name).catch(() => [])).map(usableIp).filter(Boolean).sort().slice(0, 4); // un nombre con varias IP las da cada vez en otro orden
  if (!ips.length) throw new Error(`${name} no lleva a ninguna IP pública`);
  return ips;
}
// Lo que se sabía sigue valiendo si una consulta falla, salvo que ahora se mire de otra forma.
export function merge(old, { how, name }, found, error, now) {
  const kept = old?.how === how && old.name === name ? old : null;
  if (error) return { how, name, ips: kept?.ips ?? [], since: kept?.since ?? null, at: kept?.at ?? null, error };
  const same = kept && String(kept.ips) === String(found);
  return { how, name, ips: found, since: same ? kept.since : now, at: now, error: null };
}

export async function look(changed) {
  const [{ list }, old] = await Promise.all([read('entries'), getState(KEY)]);
  const before = old?.value ?? {};
  let here = null; // varias entradas en el mismo sitio comparten la pregunta
  const next = {};
  for (const e of list) {
    const { how, name } = ipOf(e, list);
    if (how !== 'here' && how !== 'name') continue;
    try {
      next[e.id] = merge(before[e.id], { how, name }, await (how === 'name' ? askName(name) : (here ??= askOutside())), null, new Date().toISOString());
    } catch (err) {
      next[e.id] = merge(before[e.id], { how, name }, null, err.message, null);
    }
    const [was, is] = [String(before[e.id]?.ips ?? ''), String(next[e.id].ips)];
    if (is && was !== is) console.log(`IP pública de ${e.name}: ${is}`);
  }
  await setState(pool, KEY, next);
  await changed?.();
  return next;
}
// Una fila por entrada: qué se sabe de su IP pública ahora.
export async function publicIps() {
  const [{ list }, known, home] = await Promise.all([read('entries'), getState(KEY), getState('home')]);
  return list.map((e) => {
    const { how, name } = ipOf(e, list);
    if (how === 'logs') {
      const ip = usableIp(home?.value?.ip);
      return { entry: e.id, name: e.name, how, ips: ip ? [ip] : [], at: null, error: null };
    }
    const k = known?.value?.[e.id];
    const valid = k?.how === how && k.name === name;
    return { entry: e.id, name: e.name, how, ips: valid ? k.ips : [], at: valid ? k.at : null, error: valid ? k.error : null };
  }).filter((x) => x.how !== 'no');
}
export async function allowlist() {
  const [{ list }, own] = await Promise.all([read('allow'), publicIps()]);
  return [...new Set([...list.map((x) => x.value), ...own.flatMap((x) => x.ips)])];
}

// De una en una: quien acaba de cambiar una entrada espera a que se mire con lo nuevo.
let turn = Promise.resolve();
export const refresh = (changed) => (turn = turn.then(() => look(changed)).catch((e) => console.error('IP pública:', e.message)));
export function start(changed) {
  refresh(changed);
  setInterval(() => refresh(changed), EVERY).unref();
}
