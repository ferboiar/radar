// El mapa y el análisis de una entrada que no es el router del colector. De ella no hay intentos sueltos:
// se cuentan las detecciones de CrowdSec, con las mismas respuestas que usan las páginas.
import { pool } from './db.js';
import { read } from './settings.js';
import { ZONE } from './zone.js';
import { entryOf, mainEntry } from '../public/entries.js';

// Un número que no cabe en la base de datos no es de ningún operador.
export const asnOf = (v) => (+v <= 2147483647 ? +v : -1);

const SPANS = { '1h': '1 hour', '24h': '24 hours', '7d': '7 days', '30d': '30 days', all: null };

// La entrada pedida, o null si es la del colector (o no existe).
export async function otherEntry(id) {
  if (typeof id !== 'string' || !id) return null;
  const { list } = await read('entries');
  const e = list.find((x) => x.id === id);
  return e && e !== mainEntry(list) ? e : null;
}

// De qué registros sale una entrada, entre los que han dado alguna detección.
export async function sourcesOf(e, list) {
  const { rows } = await pool.query("select distinct coalesce(source,'') s from detections");
  return rows.map((r) => r.s).filter((s) => entryOf(s, list).id === e.id);
}
async function base(e, span, { cc, asn, port } = {}) {
  const { list } = await read('entries');
  const args = [await sourcesOf(e, list)];
  const cond = ["coalesce(d.source,'') = any($1::text[])"];
  if (span) cond.push(`d.created > now() - interval '${span}'`);
  const since = cond[0];
  if (/^[A-Z]{2}$/.test(cc ?? '')) cond.push(`coalesce(i.cc,d.cc) = $${args.push(cc)}`);
  if (/^\d{1,10}$/.test(asn ?? '')) cond.push(`coalesce(i.asn,d.asn) = $${args.push(asnOf(asn))}`);
  if (/^\d{1,5}$/.test(port ?? '')) cond.push(`$${args.push(+port)} = any(d.ports)`);
  const from = `from (select d.id, d.created, d.ip, d.scenario, d.ports, d.targets, coalesce(i.cc,d.cc) cc, coalesce(i.asn,d.asn) asn, coalesce(i.org,d.org) org,
    coalesce(i.lat,d.lat) lat, coalesce(i.lon,d.lon) lon, i.city from detections d left join ips i using (ip) where ${cond.join(' and ')}) x`;
  const q = (sql, more = {}) => pool.query({ text: sql, values: args, ...more }).then((r) => r.rows);
  return { q, from, first: async () => (await pool.query(`select min(created) since from detections d where ${since}`, [args[0]])).rows[0].since };
}
const open = (e, query) => base(e, Object.hasOwn(SPANS, query.range) ? SPANS[query.range] : SPANS['24h'], query);

export async function points(e, query, max) {
  const { q, from } = await open(e, query);
  return q(`select host(ip) ip, max(lat) lat, max(lon) lon, max(cc) cc, count(*)::int n ${from} group by ip order by n desc limit ${max}`, { rowMode: 'array' });
}

export async function summary(e, query) {
  const { q, from, first } = await open(e, query);
  const bucket = { '1h': "date_bin('5 minutes', created, '2000-01-01')", '7d': 0, '30d': 0, all: 0 }[query.range];
  const t = bucket || (bucket === 0 ? `(created at time zone '${ZONE}')::date::text` : "date_trunc('hour', created)");
  const [totals, countries, ports, targets, orgs, ips, timeline, since] = await Promise.all([
    q(`select count(*)::int n, count(distinct ip)::int ips, count(distinct cc)::int countries ${from}`),
    q(`select cc, count(*)::int n, count(distinct ip)::int ips ${from} group by 1 order by n desc limit 10`),
    q(`select 'TCP' proto, p dport, count(*)::int n, count(distinct ip)::int ips ${from}, unnest(ports) p group by 2 order by n desc, 2 limit 10`),
    q(`select t target, count(*)::int n, count(distinct ip)::int ips ${from}, unnest(targets) t group by 1 order by n desc, 1 limit 10`),
    q(`select asn, max(org) org, count(*)::int n, count(distinct ip)::int ips ${from} group by 1 order by n desc limit 10`),
    q(`select host(ip) ip, max(cc) cc, count(*)::int n, max(created) as last ${from} group by ip order by n desc, last desc limit 10`),
    q(`select ${t} t, count(*)::int n ${from} group by 1 order by 1`),
    first(),
  ]);
  return { since, totals: totals[0], countries, ports, targets, orgs, ips, timeline };
}

export async function recent(e, query) {
  const { q, from } = await open(e, query);
  return q(`select id, created ts, host(ip) ip, scenario, ports[1:3] ports, targets[1:2] targets, cc, org ${from} order by created desc limit 30`);
}

export async function last(e) {
  const { q, from } = await base(e, null);
  return (await q(`select max(created) t ${from}`))[0].t;
}

export async function patterns(e, days) {
  const { q, from, first } = await base(e, `${days} days`);
  const [hours, since] = await Promise.all([
    q(`select date_trunc('hour', created) t, count(*)::int n, count(distinct ip)::int ips ${from} group by 1 order by 1`, { rowMode: 'array' }),
    first(),
  ]);
  return { since: since && new Date(Math.max(+since, Date.now() - days * 86400e3)), hours };
}
