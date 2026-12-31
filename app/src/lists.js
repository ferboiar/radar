// Listas públicas de bloqueo: se bajan solas, se cuenta lo que cada una habría cortado y, donde se elija, cortan. Quien aplica el
// corte es zones.js en el router y gate.js en el proxy: aquí solo se dice qué redes son.
// Se cuenta cuando llega cada intento, con la lista que hay en ese momento: mirar hacia atrás engaña, porque muchas IP entran en
// las listas después de atacar.
import crypto from 'node:crypto';
import { pool, getState, inTurn } from './db.js';
import { get } from './outside.js';
import { Invalid } from './config.js';
import { parseTarget, union, subtract, contains, toCidrs, protectedRanges, ipNumber, reservedRanges } from './net.js';
import { PREFIX, read, write } from './settings.js';
import { allowlist } from './publicip.js';
import { exposedSql } from './exposure.js';
import { ZONE } from './zone.js';
import { CATALOG, cleanUrl, merged, MAX_OWN } from './lists-catalog.js';
import { entryOf, mainEntry, gateEntry } from '../public/entries.js';

const EVERY = 12 * 3600e3;
const RETRY = 3600e3;
const ODD = 48 * 3600e3; // si una lista cambia mucho de golpe, se espera a que siga así dos días
const MAX_NETS = 250000;
const MAX_IPS = 4e8; // una décima parte de Internet: ninguna lista seria llega ahí
const JUST = 10 * 60e3; // recién descargada: no se vuelve a pedir, por no abusar de quien la publica
const KEEP = 30; // días que se guarda lo contado
const NOBODY = '0.0.0.0'; // en esta fila va el total de intentos, no los de una IP
const MARK = `${PREFIX}lists.mark`;
const keyOf = (id) => PREFIX + id; // la copia de desarrollo comparte las tablas
const nf = (n) => n.toLocaleString('es-ES');

// --- Leer una lista ---
// Una IP, una red o un tramo (primera y última) al principio de cada línea; detrás puede haber más cosas. Lo que no es IPv4 se
// salta, pero si casi nada lo es, no es una lista: suele ser una página de error.
const IP = '\\d{1,3}(?:\\.\\d{1,3}){3}';
const NET = new RegExp(`^(${IP}(?:/\\d+)?)(?=[\\s,;:#"|-]|$)`);
const SPAN = new RegExp(`^(${IP})(\\s*-\\s*|\\s+)(${IP})(?=[\\s,;#"|]|$)`);
function rangeOf(line) {
  const span = SPAN.exec(line);
  const [a, b] = span ? [parseTarget(span[1]), parseTarget(span[3])] : [parseTarget(NET.exec(line)?.[1])];
  if (!a || (span && !b)) return null;
  if (!b) return [a.start, a.end];
  if (span[2].includes('-')) return b.start < a.start ? null : [a.start, b.start];
  // Dos direcciones en columnas: una red con su máscara (255.255.255.0), o su primera y su última. Si no cuadra, la segunda es otro dato.
  const size = b.start >= 0xff000000 ? 2 ** 32 - b.start : b.start - a.start + 1;
  return size > 0 && Number.isInteger(Math.log2(size)) && a.start % size === 0 ? [a.start, a.start + size - 1] : [a.start, a.start];
}
export function parse(text) {
  const out = [];
  let odd = 0;
  let lines = 0;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line[0] === '#' || line[0] === ';' || line.startsWith('//')) continue;
    lines++;
    const bare = line.replace(/^\{?"(?:(?:cidr|ip|network)"\s*:\s*")?/i, ''); // entre comillas, o JSON con una por línea
    const t = rangeOf(bare);
    // Nadie serio mete en una línea más de un /8, salvo lo que no es de Internet.
    if (t && (t[1] - t[0] < 2 ** 24 || !subtract(t, reservedRanges).length)) out.push(t);
    else if (!/^[\da-f]*:[\da-f:]+/i.test(bare)) odd++;
  }
  if (!out.length || odd > 5 + lines * 0.02) throw new Error('Lo descargado no es una lista de IP.');
  const ranges = subtract(union(out), reservedRanges);
  const nets = toCidrs(ranges).length;
  let ips = 0;
  for (let i = 0; i < ranges.length; i += 2) ips += ranges[i + 1] - ranges[i] + 1;
  if (!nets) throw new Error('La lista ha llegado vacía.');
  if (nets > MAX_NETS || ips > MAX_IPS) throw new Error(`La lista es demasiado grande: ${nf(nets)} redes.`);
  return { ranges, nets, ips };
}
// Menos de la mitad o más del triple que la anterior: puede haberse estropeado en origen.
export const suspicious = (before, now) => before >= 100 && (now < before / 2 || now > before * 3);

const pack = (ranges) => {
  const b = Buffer.alloc(ranges.length * 4);
  ranges.forEach((n, i) => b.writeUInt32BE(n, i * 4));
  return b;
};
const unpack = (b) => Array.from({ length: b.length / 4 }, (_, i) => b.readUInt32BE(i * 4));

// --- Las que se observan ---
const loaded = new Map(); // id → { ranges, at }
const busy = new Set();
const queue = new Set(); // las que esperan su turno en «Actualizar ahora»
const enabled = async () => (await read('lists')).on;
const catalog = async () => merged(await read('lists'));
export const isList = async (id) => (await catalog()).some((l) => l.id === id);
async function load() {
  const on = await enabled();
  for (const id of loaded.keys()) if (!on.includes(id)) loaded.delete(id);
  const missing = on.filter((id) => !loaded.has(id));
  if (!missing.length) return on;
  const { rows } = await pool.query('select key, at, nets, ranges from lists where key = any($1) and ranges is not null', [missing.map(keyOf)]);
  for (const r of rows) loaded.set(r.key.slice(PREFIX.length), { ranges: unpack(r.ranges), at: +r.at, nets: r.nets });
  return on;
}

// Lo que habría cortado en los 7 días anteriores. Es un máximo: solo sirve mientras no hay medida propia.
async function guess(ranges) {
  const safe = protectedRanges(await allowlist());
  const { rows } = await pool.query("select host(ip) ip, count(*)::int n from events where ts > now() - interval '7 days' group by 1");
  const out = { hits: 0, ips: 0, total: 0 };
  for (const { ip, n } of rows) {
    const x = ipNumber(ip);
    out.total += n;
    if (contains(ranges, x) && !contains(safe, x)) [out.hits, out.ips] = [out.hits + n, out.ips + 1];
  }
  return out;
}
async function download(url, ms = 90e3) {
  const text = await get(url, { text: true, ms, max: 25e6, strict: true });
  if (text === null) throw new Error('Ya no está donde estaba: su autor la ha quitado o la ha movido.');
  return parse(text);
}
const why = (e) => (/^[A-ZÁÉÍÓÚÑ]/.test(e.message) && !e.code ? e.message : `No se ha podido descargar: ${e.message}.`);
async function store(id, next, guessed) {
  const at = new Date();
  await pool.query(`insert into lists(key,at,tried,nets,ips,ranges,guess) values($1,$6,$6,$2,$3,$4,$5)
    on conflict (key) do update set at=excluded.at, tried=excluded.tried, nets=excluded.nets, ips=excluded.ips, ranges=excluded.ranges, guess=excluded.guess, error=null, odd=null`, [keyOf(id), next.nets, next.ips, pack(next.ranges), guessed ?? await guess(next.ranges), at]);
  loaded.set(id, { ranges: next.ranges, at: +at, nets: next.nets });
  renew();
}
// force: la acaba de cambiar el usuario, así que otro tamaño no es sospechoso.
export async function refresh(id, force = false) {
  while (busy.has(id)) {
    if (!force) return;
    await new Promise((done) => setTimeout(done, 300)); // esa descarga es de la dirección anterior
  }
  busy.add(id);
  const list = (await catalog()).find((l) => l.id === id);
  if (!list) return void busy.delete(id);
  const key = keyOf(id);
  // La han quitado o cambiado mientras bajaba: lo descargado ya no vale.
  const same = async () => (await enabled()).includes(id) && (await catalog()).find((l) => l.id === id)?.url === list.url;
  try {
    const { rows: [old] } = await pool.query('select nets, odd, guess from lists where key=$1', [key]);
    try {
      const next = await download(list.url);
      if (!force && suspicious(old?.nets, next.nets) && !(old.odd && Date.now() - old.odd > ODD)) {
        const error = `Ha pasado de golpe de ${nf(old.nets)} a ${nf(next.nets)} redes. Sigue la anterior por si es un fallo; si no se arregla en dos días, se pondrá la nueva.`;
        return void await pool.query('update lists set tried=now(), odd=coalesce(odd,now()), error=$2 where key=$1', [key, error]);
      }
      const first = (!force && old?.guess) || await guess(next.ranges);
      await turn(async () => {
        if (await same()) await store(id, next, first);
      });
      if (!old?.nets) console.log(`listas: ${list.name}, ${next.nets} redes`);
    } catch (e) {
      console.error(`listas: ${list.name}: ${e.message}`);
      await turn(async () => {
        if (await same()) await pool.query('insert into lists(key,tried,error) values($1,now(),$2) on conflict (key) do update set tried=now(), error=excluded.error', [key, why(e)]);
      });
    }
  } finally {
    busy.delete(id);
  }
}
export const due = (row, now) => !row?.tried || now - row.tried > (row.error ? RETRY : EVERY);
async function update() {
  const { on, auto } = await read('lists');
  const { rows } = await pool.query('select key, at, tried, error from lists where key = any($1)', [on.map(keyOf)]);
  // De una en una: no hay prisa, y las grandes ocupan memoria. Una recién activada se descarga siempre: sin eso no hace nada.
  for (const id of on) {
    const r = rows.find((x) => x.key === keyOf(id));
    if ((auto || !r?.at) && due(r, Date.now())) await refresh(id);
  }
  await pool.query(`delete from lists_seen where day < (now() at time zone '${ZONE}')::date - $1::int`, [KEEP]);
}

// «Actualizar ahora»: todas las activas, o solo una. Contesta enseguida; la página pregunta cómo va.
export async function updateNow(id) {
  const on = await enabled();
  if (id !== undefined && !on.includes(id)) throw new Invalid('Activa antes la lista.');
  const { rows } = await pool.query('select key, at, error from lists where key = any($1)', [on.map(keyOf)]);
  const recent = (x) => rows.some((r) => r.key === keyOf(x) && !r.error && Date.now() - r.at < JUST);
  const want = (id ? [id] : on).filter((x) => !busy.has(x) && !queue.has(x) && !recent(x));
  for (const x of want) queue.add(x);
  void (async () => {
    for (const x of want) {
      await refresh(x).catch((e) => console.error('listas:', e.message));
      queue.delete(x);
    }
  })();
  return want.length;
}
export const setAuto = (auto) => turn(() => change(() => ({ auto })));

const turn = inTurn(); // dos cambios a la vez no se pisan
const change = async (fn) => {
  const v = await read('lists');
  const next = fn(v);
  if (next) await write('lists', { ...v, ...next });
  renew();
  return v;
};
const later = (id, force) => void refresh(id, force).catch((e) => console.error('listas:', e.message)); // sin esperar: la página va preguntando
const without = (o, id) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== id));
const forget = async (id) => {
  loaded.delete(id);
  await pool.query('delete from lists where key=$1', [keyOf(id)]);
};
export const choose = (id, want) => turn(async () => {
  const { on } = await change((v) => v.on.includes(id) !== want && { on: want ? [...v.on, id] : v.on.filter((x) => x !== id) });
  if (on.includes(id) === want) return;
  if (want) later(id);
  else await forget(id);
});

// --- Cambiarlas y añadir otras ---
const bad = (message, field) => new Invalid(message, field);
async function fields(v, id) {
  const text = (x) => (typeof x === 'string' ? x.trim() : '');
  const name = text(v?.name);
  const url = cleanUrl(v?.url);
  if (!name || name.length > 40) throw bad('Ponle un nombre de hasta 40 letras.', 'name');
  if (!url) throw bad('Escribe una dirección completa que empiece por https:// y lleve a un servidor de Internet.', 'url');
  const others = (await catalog()).filter((l) => l.id !== id);
  if (others.some((l) => l.name.toLowerCase() === name.toLowerCase())) throw bad('Ya hay otra lista con ese nombre.', 'name');
  const twin = others.find((l) => l.url === url);
  if (twin) throw bad(`Esa dirección ya es la de ${twin.name}.`, 'url');
  return { name, url, what: text(v?.what).slice(0, 160) };
}
let trying = false;
async function attempt(url) {
  if (trying) throw bad('Ya se está comprobando otra lista. Espera a que termine.', 'url');
  trying = true;
  try {
    return await download(url, 40e3);
  } catch (e) {
    throw bad(why(e), 'url');
  } finally {
    trying = false;
  }
}
// Se comprueba antes de guardarla. Queda en observación: cortar se decide aparte.
export async function add(v) {
  const full = () => bad(`El máximo son ${MAX_OWN} listas propias.`);
  if ((await read('lists')).own.length >= MAX_OWN) throw full();
  const f = await fields(v);
  const next = await attempt(f.url);
  const id = `own-${crypto.randomBytes(4).toString('hex')}`;
  await turn(async () => {
    await fields(v);
    const { own } = await change((x) => x.own.length < MAX_OWN && { own: [...x.own, { id, ...f }], on: [...x.on, id] });
    if (own.length >= MAX_OWN) throw full();
    await store(id, next);
  });
  return { id, nets: next.nets };
}
export async function edit(id, v) {
  const now = (await catalog()).find((l) => l.id === id);
  if (!now) throw bad('Esa lista no existe.');
  const f = await fields(v, id);
  const next = f.url !== now.url && await attempt(f.url);
  await turn(async () => {
    await fields(v, id);
    const { on } = await change((x) => (now.own ? { own: x.own.map((o) => (o.id === id ? { id, ...f } : o)) } : { edits: { ...x.edits, [id]: f } }));
    if (next && on.includes(id)) await store(id, next);
  });
  return { id, nets: next?.nets ?? null };
}
// Se puede quitar cualquiera. Las propias se borran; las de serie quedan apuntadas para poder recuperarlas.
export const drop = (id) => turn(async () => {
  const list = (await catalog()).find((l) => l.id === id);
  if (!list) throw bad('Esa lista no existe.');
  await change((v) => ({ on: v.on.filter((x) => x !== id), ...(list.own ? { own: v.own.filter((o) => o.id !== id) } : { gone: [...v.gone, id], edits: without(v.edits, id) }) }));
  await forget(id);
  return list;
});
// Una de serie cambiada vuelve a ser la original.
export const original = (id) => turn(async () => {
  const list = (await catalog()).find((l) => l.id === id);
  if (!list?.edited) throw bad('Esa lista ya es la original.');
  const { on } = await change((v) => ({ edits: without(v.edits, id) }));
  if (on.includes(id) && (await catalog()).find((l) => l.id === id).url !== list.url) later(id, true);
});
// Vuelven apagadas las de serie que se quitaron.
export const recover = () => turn(() => change(() => ({ gone: [] })));
export async function sources() {
  const [v, { lists: { days } }, { rows }] = await Promise.all([read('lists'), read('alerts'), pool.query('select key, at, tried, nets, error from lists where key = any($1)', [(await enabled()).map(keyOf)])]);
  return merged(v).map(({ id, name, what, url, site, own, edited }) => {
    const { key, ...r } = rows.find((x) => x.key === keyOf(id)) ?? {};
    return { id, name, what, url, site, own, edited, on: v.on.includes(id), cut: v.cut[id] ?? [], busy: busy.has(id) || queue.has(id), ...r, stale: isStale(r.at, days) };
  });
}
export async function panel() {
  const { auto, gone } = await read('lists');
  return { auto, gone: CATALOG.filter((l) => gone.includes(l.id)).map((l) => l.name), lists: await sources() };
}

// --- Cortar ---
// Sin actualizarse estos días ya no dice quién ataca hoy. Se eligen en Avisos.
export const isStale = (at, days) => !!at && Date.now() - at > days * 24 * 3600e3;
// Solo dos sitios saben cortar: el router que lleva las reglas de Radar y el proxy que lleva su filtro.
export const cutters = (entries) => [...new Set([mainEntry(entries), gateEntry(entries)])].filter(Boolean);
export const setCut = (id, want) => turn(async () => {
  const able = cutters((await read('entries')).list).map((e) => e.id);
  if (!Array.isArray(want) || !want.every((e) => able.includes(e))) throw bad('En esa entrada no se puede bloquear con listas.');
  const { on, cut } = await read('lists');
  if (!on.includes(id)) throw bad('Activa antes la lista.');
  await load();
  if (want.length && !loaded.has(id)) throw bad('Esta lista aún no se ha descargado. Espera a que termine.');
  await change((v) => ({ cut: { ...without(v.cut, id), ...(want.length && { [id]: want }) } }));
  const before = cut[id] ?? [];
  return { added: want.filter((e) => !before.includes(e)), removed: before.filter((e) => !want.includes(e)) };
});
// Las que cortan ahora: ranges es la lista entera; cut, sin lo protegido. Una que aún no se ha descargado no corta.
let cuts = { at: 0, key: '', items: [] };
let asking = null; // varias preguntas a la vez comparten la respuesta
let changes = 0;
const renew = () => {
  cuts.at = 0;
  changes++;
};
export async function cutting() {
  if (Date.now() - cuts.at < 5000) return cuts.items;
  return (asking ??= gather().finally(() => (asking = null)));
}
async function gather() {
  const [at, from] = [Date.now(), changes];
  const [v, { list }, allow] = await Promise.all([read('lists'), read('entries'), allowlist()]);
  const able = cutters(list);
  const want = merged(v).filter((l) => v.cut[l.id]).map((l) => ({ id: l.id, name: l.name, entries: able.filter((e) => v.cut[l.id].includes(e.id)).map(({ id, name }) => ({ id, name })) })).filter((l) => l.entries.length);
  if (want.length) await load();
  const key = JSON.stringify([allow, want.map((l) => [l, loaded.get(l.id)?.at])]);
  let { items } = cuts;
  if (key !== cuts.key) {
    const safe = protectedRanges(allow);
    items = want.filter((l) => loaded.has(l.id)).map((l) => ({ ...l, ...loaded.get(l.id), cut: subtract(loaded.get(l.id).ranges, safe) }));
  }
  cuts = { at: from === changes ? at : 0, key, items };
  return items;
}
export const cuttingAt = async (entry) => (entry ? (await cutting()).filter((l) => l.entries.some((e) => e.id === entry)) : []);
// Las listas que cortan esa IP.
export function holding(ip, items) {
  if (!items.length || !parseTarget(ip)) return [];
  const n = ipNumber(ip);
  return items.filter((l) => contains(l.cut, n));
}

// --- Contar ---
// rows: { day, entry, ip, n, open }. Devuelve lo que se suma: una fila por IP que esté en alguna lista, y el total de cada día.
export function tally(rows, lists, safe) {
  const all = Object.keys(lists).sort();
  const out = new Map();
  const add = (r, ip, keys) => {
    const k = [r.day, r.entry, ip].join();
    const x = out.get(k) ?? { day: r.day, entry: r.entry, ip, keys, hits: 0, open: 0 };
    x.hits += r.n;
    x.open += r.open;
    out.set(k, x);
  };
  for (const r of rows) {
    add(r, NOBODY, all);
    const n = ipNumber(r.ip);
    if (contains(safe, n)) continue; // lo protegido no se cortaría
    const keys = all.filter((k) => contains(lists[k], n));
    if (keys.length) add(r, r.ip, keys);
  }
  return [...out.values()];
}
let counting = false;
export async function count() {
  if (counting) return;
  counting = true;
  try {
    await load();
    const mark = (await getState(MARK))?.value;
    if (!loaded.size && !mark) return;
    const { rows: [top] } = await pool.query("select coalesce((select max(id) from events),0)::bigint event, now() - interval '3 minutes' detection");
    let sums = [];
    if (loaded.size && mark) {
      const { list } = await read('entries');
      const main = mainEntry(list)?.id;
      const { ports = [] } = (await getState('exposure'))?.value ?? {};
      const day = (c) => `(${c} at time zone '${ZONE}')::date::text`;
      const [events, found] = await Promise.all([
        main ? pool.query(`select ${day('e.ts')} "day", host(e.ip) ip, count(*)::int n, count(*) filter (where ${exposedSql(ports, 'e')})::int open from events e where e.id > $1 and e.id <= $2 group by 1,2`, [mark.event, top.event]) : { rows: [] },
        // De las otras entradas solo se sabe lo que ha detectado CrowdSec. Tarda un poco en llegar: de ahí los 3 minutos.
        pool.query(`select ${day('created')} "day", host(ip) ip, coalesce(source,'') source, count(*)::int n from detections where created > $1 and created <= $2 group by 1,2,3`, [mark.detection, top.detection]),
      ]);
      const others = found.rows.map((r) => ({ ...r, open: 0, entry: entryOf(r.source, list).id })).filter((r) => r.entry !== main && r.entry !== '-');
      sums = tally([...events.rows.map((r) => ({ ...r, entry: main })), ...others], Object.fromEntries([...loaded].map(([id, l]) => [keyOf(id), l.ranges])), protectedRanges(await allowlist()));
    }
    // Lo contado y hasta dónde se ha llegado van juntos: así nada se cuenta dos veces.
    const c = await pool.connect();
    try {
      await c.query('begin');
      if (sums.length) {
        await c.query(`insert into lists_seen(day,entry,ip,keys,hits,open)
          select day, entry, ip::inet, array(select jsonb_array_elements_text(keys)), hits, open from jsonb_to_recordset($1::jsonb) x(day date, entry text, ip text, keys jsonb, hits int, open int)
          on conflict (day,entry,ip,keys) do update set hits = lists_seen.hits + excluded.hits, open = lists_seen.open + excluded.open`, [JSON.stringify(sums)]);
      }
      if (loaded.size) await c.query('insert into state(key,value,updated) values($1,$2,now()) on conflict (key) do update set value=excluded.value, updated=now()', [MARK, JSON.stringify({ event: +top.event, detection: top.detection })]);
      else await c.query('delete from state where key=$1', [MARK]); // sin listas no se cuenta: al volver se empieza desde ese momento
      await c.query('commit');
    } catch (e) {
      await c.query('rollback').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  } finally {
    counting = false;
  }
}

// --- Lo que se enseña ---
const WEEK = `day > (now() at time zone '${ZONE}')::date - 7`;
export async function view() {
  const v = await read('lists');
  const { on } = v;
  const keys = on.map(keyOf);
  const [{ rows }, seen, together, { list }, { lists: { days } }] = await Promise.all([
    pool.query('select key, at, nets, ips, error, guess from lists where key = any($1)', [keys]),
    pool.query(`select k as key, entry, sum(hits) filter (where ip <> $2)::int hits, count(distinct ip) filter (where ip <> $2)::int ips, sum(open) filter (where ip <> $2)::int open,
        sum(hits) filter (where ip <> $2 and cardinality(keys) = 1)::int only, sum(hits) filter (where ip = $2)::int total
      from lists_seen, unnest(keys) k where ${WEEK} and k = any($1) group by 1,2`, [keys, NOBODY]),
    pool.query(`select entry, sum(hits) filter (where ip <> $2)::int hits, count(distinct ip) filter (where ip <> $2)::int ips, sum(open) filter (where ip <> $2)::int open, sum(hits) filter (where ip = $2)::int total, min(day)::text since
      from lists_seen where ${WEEK} and keys && $1 group by 1`, [keys, NOBODY]),
    read('entries'), read('alerts'),
  ]);
  const main = mainEntry(list)?.id;
  const rank = (r) => list.findIndex((e) => e.id === r.entry);
  const tidy = (xs) => xs.filter((r) => rank(r) >= 0).sort((a, b) => rank(a) - rank(b)).map(({ key, ...r }) => ({ ...r, hits: r.hits ?? 0, open: r.open ?? 0, only: r.only ?? 0, total: r.total ?? 0, name: list[rank(r)].name, main: r.entry === main }));
  return {
    lists: merged(v).map(({ url, ...l }) => {
      const { key, ips, ...r } = rows.find((x) => x.key === keyOf(l.id)) ?? {};
      return { ...l, host: new URL(url).hostname, on: on.includes(l.id), cut: v.cut[l.id] ?? [], busy: busy.has(l.id) || queue.has(l.id), ...r, stale: isStale(r.at, days), ...(ips && { ips: +ips }), seen: tidy(seen.rows.filter((x) => x.key === keyOf(l.id))) };
    }),
    together: tidy(together.rows),
  };
}
// A quién habría cortado más veces.
export async function who(id) {
  const { rows } = await pool.query(`select host(s.ip) ip, sum(s.hits)::int hits, sum(s.open)::int open, max(i.cc) cc, max(i.org) org
    from lists_seen s left join ips i on i.ip = s.ip where s.${WEEK} and s.keys @> array[$1::text] and s.ip <> $2 group by s.ip order by 2 desc, 1 limit 8`, [keyOf(id), NOBODY]);
  return rows;
}
export async function check(ip) {
  const t = parseTarget(ip);
  if (!t || t.prefix !== 32) return null;
  const on = await load();
  return {
    ip: t.ip, safe: contains(protectedRanges(await allowlist()), t.start),
    lists: (await catalog()).filter((l) => loaded.has(l.id) && contains(loaded.get(l.id).ranges, t.start)).map((l) => l.name), checked: on.filter((id) => loaded.has(id)).length,
  };
}

const quiet = (fn) => () => fn().catch((e) => console.error('listas:', e.message));
export function start() {
  setTimeout(quiet(update), 20e3).unref();
  setInterval(quiet(update), 10 * 60e3).unref();
  setInterval(quiet(count), 60e3).unref();
}
