// «Nunca bloquear»: IP, rangos y nombres de DNS, con caducidad si se quiere.
// De un nombre se protege la IP que tenga en cada momento. Quien controla el nombre decide cuál es, así que se acota:
// solo direcciones sueltas, de Internet y unas pocas. Si el DNS falla, vale la última conocida.
import dns from 'node:dns/promises';
import { pool, getState, setState } from './db.js';
import { parseTarget, formatTarget, usableIp } from './net.js';
import { read, write, hostName, noteOf, PREFIX } from './settings.js';

const KEY = `${PREFIX}allow-names`;
export const MAX_IPS = 4;
const DAYS = { '1d': 1, '7d': 7, '30d': 30 };
export const isName = (value) => !parseTarget(value);
export const alive = (x, now = Date.now()) => !x.until || Date.parse(x.until) > now;

// Lo que se escribe en el formulario. «same» conserva la caducidad que tenía.
export function parse(body, old = null, now = Date.now()) {
  const t = parseTarget(body?.value);
  const value = t ? formatTarget(t) : hostName(body?.value);
  if (!value) return { error: 'No es válido. Escribe una IP, un rango o un nombre, como casa.ejemplo.net (solo IPv4).' };
  if (t && t.prefix < 8) return { error: 'El rango es demasiado amplio: el máximo es /8.' };
  const how = body.for ?? (old ? 'same' : 'always');
  let until = null;
  if (how === 'same') until = old?.until ?? null;
  else if (how === 'until') until = Number.isFinite(Date.parse(body.until)) ? new Date(body.until).toISOString() : null; // al deshacer
  else if (Object.hasOwn(DAYS, how)) until = new Date(now + DAYS[how] * 86400e3).toISOString();
  else if (how !== 'always') return { error: 'Elige hasta cuándo.', field: 'for' };
  if (how === 'until' && !until) return { error: 'Elige hasta cuándo.', field: 'for' };
  if (until && !alive({ until }, now)) return { error: 'Ya ha caducado. Elige hasta cuándo.', field: 'for' };
  return { item: { value, note: noteOf(body.note), ...(until && { until }) } };
}

const resolver = new dns.Resolver({ timeout: 3000, tries: 2 });
export async function askName(name, resolve = (n) => resolver.resolve4(n)) {
  let all;
  try {
    all = [...new Set(await resolve(name))];
  } catch (e) {
    throw new Error(['ENOTFOUND', 'ENODATA'].includes(e.code) ? 'el nombre no existe o no tiene IPv4' : 'el DNS no responde');
  }
  if (all.length > MAX_IPS) throw new Error(`lleva a ${all.length} direcciones, y el máximo es ${MAX_IPS}: parece un servicio compartido`);
  const ips = all.map(usableIp).filter(Boolean).sort();
  if (!ips.length) throw new Error('no lleva a ninguna dirección de Internet');
  return ips;
}
// El mismo fallo repetido no cambia nada de lo que ya se sabía.
export function merge(old, { ips, error }, now) {
  if (error) return { ips: old?.ips ?? [], at: old?.at ?? null, error };
  return { ips, at: now, error: null };
}
export async function lookUp(names, ask = askName) {
  const found = {};
  const todo = [...names];
  await Promise.all(Array.from({ length: 10 }, async () => {
    for (let n; (n = todo.shift());) found[n] = await ask(n).then((ips) => ({ ips }), (e) => ({ error: e.message }));
  }));
  return found;
}
const known = async () => (await getState(KEY))?.value ?? {};
export async function followed() {
  return (await read('allow')).list.filter((x) => isName(x.value) && alive(x)).map((x) => x.value);
}
const note = (action, target, reason, items) => pool.query("insert into audit(actor,action,target,reason,items) values('automático',$1,$2,$3,$4)", [action, target, reason, items]);
// Apunta lo que ha dicho el DNS. Lo que ya no está en la lista se olvida.
export async function record(found) {
  const [{ list }, old] = await Promise.all([read('allow'), known()]);
  const next = {};
  for (const { value } of list.filter((x) => isName(x.value))) {
    const was = old[value];
    const is = found[value] ? merge(was, found[value], new Date().toISOString()) : was;
    if (!is) continue;
    next[value] = is;
    if (was?.ips.length && String(was.ips) !== String(is.ips)) await note('proteger', value, `Ahora es ${is.ips.join(', ')}. Antes, ${was.ips.join(', ')}`, [...new Set([...was.ips, ...is.ips])]);
  }
  await setState(pool, KEY, next);
}
// Al añadir un nombre tiene que existir, salvo que se acabe de quitar y se recupere.
export async function check(name, ask = askName) {
  const r = (await lookUp([name], ask))[name];
  const old = (await known())[name];
  return r.error && !old?.ips.length ? { error: `${name}: ${r.error}.` } : { found: { [name]: r }, ips: r.ips ?? old.ips };
}
export async function expire(now = Date.now()) {
  const { list } = await read('allow');
  const over = list.filter((x) => !alive(x, now));
  if (!over.length) return;
  const names = await known();
  await save(list.filter((x) => alive(x, now)));
  for (const x of over) await note('caducar', x.value, x.note || null, isName(x.value) ? names[x.value]?.ips ?? [] : null);
}
export const save = (list) => write('allow', { seeded: true, nets: true, list });

// Lo que está en vigor: cada entrada con sus direcciones.
export async function view(now = Date.now()) {
  const [{ list }, names] = await Promise.all([read('allow'), known()]);
  return list.filter((x) => alive(x, now)).map((x) => (isName(x.value) ? { ...x, ips: [], at: null, error: null, ...names[x.value] } : x));
}
export const targets = (view) => view.flatMap((x) => x.ips ?? [x.value]);
export const nameOf = (view) => Object.fromEntries(view.flatMap((x) => (x.ips ?? []).map((ip) => [ip, x.value])));
