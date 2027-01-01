// Detecciones de CrowdSec. Pedírselas cada vez es lento (incluyen todos los registros que las causaron),
// así que se copia lo justo a la base de datos, cada minuto, y la lista se saca de ahí.
import { pool } from './db.js';
import { parseTarget } from './net.js';
import { newest } from './crowdsec.js';
import { read } from './settings.js';
import { asnOf } from './entryview.js';
import { entryOf, MAIN, UNKNOWN } from '../public/entries.js';

const FIRST = 100;
// Puertos que CrowdSec apunta en la alerta: [{ key: 'dst_port', value: '["tcp:22","tcp:23"]' }].
export function ports(meta) {
  const list = (Array.isArray(meta) ? meta : []).filter((m) => m?.key === 'dst_port').flatMap((m) => {
    try {
      return JSON.parse(m.value);
    } catch {
      return [];
    }
  });
  return [...new Set(list.map((p) => +String(p).split(':').pop()).filter((p) => Number.isInteger(p) && p > 0 && p < 65536))].slice(0, 100);
}
export function row(a) {
  const t = parseTarget(a.value);
  if (!t || t.prefix !== 32 || !Number.isInteger(a.id) || !a.created) return null;
  return { id: a.id, created: a.created, ip: a.value, scenario: String(a.scenario).slice(0, 120), events: Math.max(1, Math.min(2e9, Math.round(+a.events) || 1)), ports: a.ports, source: a.source ?? '', targets: a.targets ?? [], cc: a.cc ?? null, asn: a.asn ?? null, org: a.org ?? null, lat: a.lat ?? null, lon: a.lon ?? null };
}
async function store(list) {
  const rows = list.map(row).filter(Boolean);
  if (!rows.length) return 0;
  // El número de alerta vuelve a empezar si se reinstala CrowdSec: por eso la clave lleva también la fecha.
  const { rowCount } = await pool.query(
    `insert into detections(id,created,ip,scenario,events,ports,source,targets,cc,asn,org,lat,lon)
     select id,created,ip::inet,scenario,events,array(select jsonb_array_elements_text(ports)::int),source,array(select jsonb_array_elements_text(targets)),cc,asn,org,lat,lon
     from jsonb_to_recordset($1::jsonb) x(id bigint, created timestamptz, ip text, scenario text, events int, ports jsonb, source text, targets jsonb, cc text, asn int, org text, lat real, lon real)
     on conflict (id,created) do update set source=excluded.source, targets=excluded.targets, cc=excluded.cc, asn=excluded.asn, org=excluded.org, lat=excluded.lat, lon=excluded.lon
       where detections.source is null`, [JSON.stringify(rows)]);
  return rowCount;
}
export async function sync() {
  const last = await newest(FIRST);
  const added = await store(last.filter((a) => a.detected));
  // Si no había ninguna conocida, puede faltar algo entre medias: la primera vez, o tras un corte largo.
  if (last.length < FIRST || added < last.filter((a) => a.detected).length) return added;
  return added + await store((await newest(5000)).filter((a) => a.detected));
}

// Las de las últimas 24 horas, para el bloqueo automático.
export const lastDay = () => pool.query("select host(ip) as value, scenario, created, source from detections where created > now()-interval '24 hours'").then((r) => r.rows);

const SPANS = { '24h': '24 hours', '7d': '7 days', '30d': '30 days', all: null };
const tally = (list) => {
  const n = new Map();
  for (const x of list) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
};
// Todos los registros de los que ha llegado algo, con su entrada.
export async function sources() {
  const { rows } = await pool.query('select source, count(*)::int n, max(created) as last from detections group by 1 order by 3 desc limit 200');
  const entries = (await read('entries')).list;
  return { main: entryOf(MAIN, entries).id, sources: rows.map((r) => ({ ...r, entry: entryOf(r.source, entries).id })) };
}

// show: 'free' solo las IP que aún pueden entrar, 'held' solo las bloqueadas. held dice si una IP lo está.
export async function detections({ range, scenario, entry, by, sort, q, limit, show = 'all', held = () => false }) {
  const entries = (await read('entries')).list;
  const args = [];
  const add = (v) => `$${args.push(v)}`;
  const cond = [];
  if (SPANS[range]) cond.push(`d.created > now() - ${add(SPANS[range])}::interval`);
  if (/^AS\d{1,10}$/i.test(q ?? '')) cond.push(`coalesce(i.asn,d.asn) = ${add(asnOf(q.slice(2)))}`);
  else if (q) {
    const like = q.replace(/[\\%_]/g, '\\$&');
    cond.push(`(host(d.ip) like ${add(`${like}%`)} or coalesce(i.org,d.org) ilike ${add(`%${like}%`)})`);
  }
  const from = (list) => `from detections d left join ips i using (ip) ${list.length ? `where ${list.join(' and ')}` : ''}`;
  // Se cuentan con los demás filtros puestos, para saber qué hay al otro lado de cada opción.
  const { rows: each } = await pool.query(`select host(d.ip) ip, d.source, d.scenario, count(*)::int n ${from(cond)} group by 1,2,3`, [...args]);
  const state = new Map();
  for (const { ip } of each) if (!state.has(ip)) state.set(ip, !!held(ip));
  const split = { free: { n: 0, ips: new Set() }, held: { n: 0, ips: new Set() } };
  for (const r of each) {
    if ((entry && entryOf(r.source, entries).id !== entry) || (scenario && r.scenario !== scenario)) continue;
    const s = split[state.get(r.ip) ? 'held' : 'free'];
    s.n += r.n;
    s.ips.add(r.ip);
  }
  if (show !== 'all') cond.push(`d.ip = any(${add([...state].filter(([, h]) => h === (show === 'held')).map(([ip]) => ip))}::inet[])`);
  const bySource = (await pool.query(`select d.source, count(*)::int n ${from(cond)} group by 1`, [...args])).rows;
  const count = new Map();
  for (const r of bySource) count.set(entryOf(r.source, entries).id, (count.get(entryOf(r.source, entries).id) ?? 0) + r.n);
  if (entry) cond.push(`coalesce(d.source,'') = any(${add(bySource.filter((r) => entryOf(r.source, entries).id === entry).map((r) => r.source ?? ''))}::text[])`);
  const types = pool.query(`select d.scenario, count(*)::int n, count(distinct d.ip)::int ips ${from(cond)} group by 1 order by 2 desc`, [...args]);
  if (scenario) cond.push(`d.scenario = ${add(scenario)}`);
  const total = pool.query(`select count(*)::int n, count(distinct d.ip)::int ips, count(distinct coalesce(i.asn,d.asn))::int orgs ${from(cond)}`, [...args]);
  if (by === 'asn') cond.push('coalesce(i.asn,d.asn) is not null');
  const group = by === 'asn' ? 'coalesce(i.asn,d.asn)' : 'd.ip';
  const rows = pool.query(
    `select ${by === 'asn' ? 'coalesce(i.asn,d.asn) asn, max(coalesce(i.org,d.org)) org, count(distinct d.ip)::int ips' : 'host(d.ip) ip, max(coalesce(i.cc,d.cc)) cc, max(coalesce(i.org,d.org)) org, max(coalesce(i.asn,d.asn)) asn'},
       count(*)::int n, max(d.created) as last, array_agg(d.scenario) scenarios, jsonb_agg(d.ports) ports, jsonb_agg(d.targets) targets, array_agg(distinct d.source) sources
     ${from(cond)} group by ${group} order by ${sort === 'n' ? 'n desc, last desc' : 'last desc'} limit ${add(limit + 1)}`, args);
  const [t, c, r] = await Promise.all([types, total, rows]);
  return {
    ...c.rows[0], split: { free: { n: split.free.n, ips: split.free.ips.size }, held: { n: split.held.n, ips: split.held.ips.size } }, entries: [...entries, UNKNOWN].map((e) => ({ ...e, n: count.get(e.id) ?? 0 })).filter((e) => e.n || e.id !== UNKNOWN.id), types: t.rows, more: r.rows.length > limit,
    rows: r.rows.slice(0, limit).map(({ scenarios, ports: p, targets, sources: from, ...x }) => {
      const urls = tally(targets.flat());
      const all = tally(p.flat());
      return { ...x, types: tally(scenarios), ports: all.slice(0, 4).map(([port]) => port), portCount: all.length, targets: urls.slice(0, 2).map(([u]) => u), targetCount: urls.length, entries: [...new Set(from.map((s) => entryOf(s, entries).id))] };
    }),
  };
}
