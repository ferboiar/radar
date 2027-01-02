// Qué ha cambiado respecto al periodo anterior de la misma duración.
import { pool } from './db.js';

export const SPANS = { '1h': '1 hour', '24h': '24 hours', '7d': '7 days', '30d': '30 days' };
const HOURS = { '1h': 1, '24h': 24, '7d': 168, '30d': 720 };

// De todas las diferencias, las que merecen atención. Separado de la consulta para poder probarlo.
export function findings({ totals, ports, countries, orgs, returned }) {
  const out = [];
  if (totals.p >= 20) {
    const pct = Math.round((totals.n / totals.p - 1) * 100);
    if (Math.abs(pct) >= 10) out.push({ type: 'total', pct });
  }
  const rise = (list, min) => list.filter((x) => x.n >= min && x.n >= 3 * x.p).sort((a, b) => b.n - b.p - (a.n - a.p));
  for (const r of returned.slice(0, 2)) out.push({ type: 'returned', ...r });
  for (const x of rise(ports, 10).slice(0, 2)) out.push({ type: 'port', ...x });
  for (const x of rise(countries, 10).slice(0, 1)) out.push({ type: 'country', ...x });
  for (const x of rise(orgs, 20).slice(0, 1)) out.push({ type: 'org', ...x });
  return out.slice(0, 5);
}

// IP que siguen intentándolo una vez terminado su último bloqueo, que pudo ser de tres meses.
const returnedSql = (span, where) => `
  with b as (
    select target, ts, least(ts + duration::interval, (select min(x.ts) from audit x where x.action='desbloquear' and x.target=a.target and x.ts > a.ts)) fin
    from (select * from audit where ts > now()-interval '130 days' order by id desc limit 2000) a where action='bloquear' and duration ~ '^[0-9]+[hdy]$' and target ~ '^[0-9]+(\\.[0-9]+){3}$'
  ), l as (select distinct on (target) target, fin from b order by target, ts desc)
  select l.target ip, l.fin, i.cc, count(*)::bigint n from l join events e on e.ip = l.target::inet and e.ts > l.fin join ips i on i.ip = e.ip
  where l.fin < now() and e.ts > now() - '${span}'::interval ${where.map((c) => `and ${c}`).join(' ')} group by 1,2,3 order by n desc limit 5`;

export async function changes(range, where, args, retention) {
  const span = SPANS[range];
  if (!span) return { ready: false };
  // Lo que se guarda no alcanza para dos periodos seguidos.
  if (retention * 24 < 2 * HOURS[range]) return { ready: false, retention };
  const { rows: [{ since }] } = await pool.query('select min(ts) since from events');
  const readyAt = since && new Date(+since + 2 * HOURS[range] * 3600e3);
  if (!readyAt || readyAt > new Date()) return { ready: false, readyAt };
  const [{ rows }, returned] = await Promise.all([
    pool.query(`
      with w as (select e.proto, e.dport, i.cc, i.asn, i.org, e.ts > now()-'${span}'::interval as cur from events e join ips i using (ip)
                 where e.ts > now()-2*'${span}'::interval ${where.map((c) => `and ${c}`).join(' ')})
      select grouping(proto,cc,asn) g, proto, dport, cc, asn, org, count(*) filter (where cur)::bigint n, count(*) filter (where not cur)::bigint p
      from w group by grouping sets ((), (proto,dport), (cc), (asn,org))`, args),
    pool.query(returnedSql(span, where), args).then((r) => r.rows),
  ]);
  const of = (g, pick) => rows.filter((r) => r.g === g).map((r) => ({ ...pick(r), n: r.n, p: r.p })).sort((a, b) => Math.max(b.n, b.p) - Math.max(a.n, a.p));
  const all = {
    totals: of(7, () => ({}))[0] ?? { n: 0, p: 0 }, ports: of(3, (r) => ({ proto: r.proto, dport: r.dport })),
    countries: of(5, (r) => ({ cc: r.cc })), orgs: of(6, (r) => ({ asn: r.asn, org: r.org })), returned,
  };
  return { ready: true, ...all, findings: findings(all), ports: all.ports.slice(0, 12), countries: all.countries.slice(0, 12), orgs: all.orgs.slice(0, 12) };
}
