// Las cuentas de los intentos por periodo que piden el mapa, el resumen y las listas para bloquear.
// Primero se suma por IP y solo después se cruza con sus datos: con meses guardados, cruzar cada fila suelta
// (una por día, IP y puerto) tarda diez veces más.
import { pool } from './db.js';
import { ZONE } from './zone.js';

export const RANGES = { '1h': '1 hour', '24h': '24 hours', '7d': 7, '30d': 30, all: null };
// De dónde salen: la última hora y el último día, de los intentos sueltos; lo demás, de los totales por día o de siempre.
function table(range) {
  const r = RANGES[range];
  if (typeof r === 'string') return { from: 'events x', n: '1', last: 'x.ts', time: `x.ts > now()-interval '${r}'` };
  if (typeof r === 'number') return { from: 'daily x', n: 'x.total', last: 'x.last_seen', time: `x.day > (now() at time zone '${ZONE}')::date-${r}` };
  return { from: 'ip_ports x', n: 'x.total', last: 'x.last_seen', time: null };
}
// cond: { ip: condiciones sobre los datos de la IP, con el nombre i; hit: sobre el intento, con el nombre x }.
function scan(range, { ip, hit }, from = table(range)) {
  const all = [from.time, ...hit, ...ip].filter(Boolean);
  return `from ${from.from} ${ip.length ? 'join ips i using (ip)' : ''} ${all.length ? `where ${all.join(' and ')}` : ''}`;
}
// Una fila por IP, con sus datos: ip, n, last, lat, lon, cc, asn, org.
export function perIp(range, cond) {
  const t = table(range);
  return `s as materialized (select x.ip, sum(${t.n})::bigint n, max(${t.last}) as last ${scan(range, cond, t)} group by x.ip),
    j as materialized (select s.ip, s.n, s.last, i.lat, i.lon, i.cc, i.asn, i.org from s join ips i using (ip))`;
}

const rows = (sql) => `(select coalesce(json_agg(t),'[]') from (${sql}) t)`;
// Todo lo que enseña el mapa de una vez: una sola pasada por la tabla. Los puntos van en listas [ip, lat, lon, país, n].
export async function overview(range, cond, args, max) {
  const t = table(range);
  const bucket = { '1h': "date_bin('5 minutes', x.ts, '2000-01-01')", '24h': "date_trunc('hour', x.ts)" }[range];
  const days = bucket ? null : { ...t, from: 'daily x', n: 'x.total', time: RANGES[range] ? t.time : null };
  const [{ rows: [r] }, ports, timeline] = await Promise.all([
    pool.query(`with ${perIp(range, cond)}
      select (select json_build_object('n', coalesce(sum(n),0), 'ips', count(*), 'countries', count(distinct cc)) from j) totals,
        ${rows('select cc, sum(n)::bigint n, count(*)::int ips from j group by 1 order by n desc, 1 limit 10')} countries,
        ${rows('select asn, org, sum(n)::bigint n, count(*)::int ips from j group by 1,2 order by n desc, 1 limit 10')} orgs,
        ${rows('select host(ip) ip, cc, n, last from j order by n desc, last desc limit 10')} ips,
        (select coalesce(json_agg(p),'[]') from (select json_build_array(host(ip), lat, lon, cc, n) p from j order by n desc limit ${max + 1}) t) points`, args),
    pool.query(`select x.proto, x.dport, sum(${t.n})::bigint n ${scan(range, cond, t)} group by 1,2 order by n desc, 2 limit 10`, args),
    pool.query(`select ${bucket ?? 'x.day::text'} t, sum(${bucket ? 1 : 'x.total'})::bigint n ${scan(range, cond, days ?? t)} group by 1 order by 1`, args),
  ]);
  const more = r.points.length > max;
  if (more) r.points.pop();
  return { ...r, more, ports: ports.rows, timeline: timeline.rows };
}

const KINDS = {
  ip: 'select host(ip) as key, cc, org, n from j order by n desc limit 200',
  cc: 'select cc as key, sum(n)::bigint n, count(*)::int ips from j where cc is not null group by 1 order by n desc',
  asn: 'select asn::text as key, max(org) name, sum(n)::bigint n, count(*)::int ips from j where asn is not null group by 1 order by n desc limit 300',
};
export async function top(kind, range, cond, args) {
  const { rows: [r] } = await pool.query(`with ${perIp(range, cond)} select (select coalesce(sum(n),0)::bigint from j) total, ${rows(KINDS[kind])} list`, args);
  return { total: r.total, rows: r.list };
}

// Cuántos intentos iban a cada puerto abierto. tests: una condición por puerto, con el nombre x; any, la de todos.
export async function toPorts(range, cond, args, tests, any) {
  const t = table(range);
  const sum = (test) => `coalesce(sum(${t.n}) filter (where ${test}),0)::bigint`;
  const cols = tests.map((c, i) => `, ${sum(c)} n${i}, count(distinct x.ip) filter (where ${c})::int i${i}`).join('');
  const { rows: [r] } = await pool.query(`select coalesce(sum(${t.n}),0)::bigint total, ${sum(any)} n${cols} ${scan(range, cond, t)}`, args);
  return { total: r.total, n: r.n, ports: tests.map((_, i) => ({ n: r[`n${i}`], ips: r[`i${i}`] })) };
}
