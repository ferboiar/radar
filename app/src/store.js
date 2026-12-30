// Guarda un lote de intentos: suma por IP y por puerto y lo escribe en tres órdenes, sean diez filas o cinco mil.
// Una avalancha no puede tardar en guardarse más de lo que tarda en llegar.
export function aggregate(batch, localDay) {
  const ips = new Map();
  const ports = new Map();
  for (const e of batch) {
    const up = (map, key, base) => {
      const r = map.get(key) ?? { ...base, n: 0, first: e.ts, last: e.ts };
      r.n++;
      if (e.ts < r.first) r.first = e.ts;
      if (e.ts > r.last) r.last = e.ts;
      map.set(key, r);
    };
    const day = localDay(e.ts);
    up(ips, e.src, { ip: e.src });
    up(ports, `${day}|${e.src}|${e.proto}|${e.dport}`, { day, ip: e.src, proto: e.proto, dport: e.dport });
  }
  return { ips: [...ips.values()], ports: [...ports.values()] };
}

const unnest = (types) => types.map((t, i) => `$${i + 1}::${t}[]`).join(',');
const columns = (rows, names) => names.map((n) => rows.map((r) => r[n] ?? null));
export async function store(c, ips, ports) {
  await c.query(
    `insert into ips(ip,first_seen,last_seen,total,cc,country,city,lat,lon,asn,org)
     select * from unnest(${unnest(['inet', 'timestamptz', 'timestamptz', 'bigint', 'text', 'text', 'text', 'real', 'real', 'int', 'text'])})
     on conflict (ip) do update set total=ips.total+excluded.total,
       last_seen=greatest(ips.last_seen,excluded.last_seen),
       cc=excluded.cc,country=excluded.country,city=excluded.city,
       lat=excluded.lat,lon=excluded.lon,asn=excluded.asn,org=excluded.org`,
    columns(ips, ['ip', 'first', 'last', 'n', 'cc', 'country', 'city', 'lat', 'lon', 'asn', 'org']));
  const names = ['day', 'ip', 'proto', 'dport', 'n', 'first', 'last'];
  const from = `unnest(${unnest(['date', 'inet', 'text', 'int', 'bigint', 'timestamptz', 'timestamptz'])}) x(day,ip,proto,dport,n,first,last)`;
  // Un lote a caballo de la medianoche trae el mismo puerto en dos días: aquí se suman, o la misma fila cambiaría dos veces.
  await c.query(
    `insert into ip_ports(ip,proto,dport,total,first_seen,last_seen)
     select ip,proto,dport,sum(n),min(first),max(last) from ${from} group by 1,2,3
     on conflict (ip,proto,dport) do update set total=ip_ports.total+excluded.total,
       last_seen=greatest(ip_ports.last_seen,excluded.last_seen)`, columns(ports, names));
  await c.query(
    `insert into daily(day,ip,proto,dport,total,last_seen) select day,ip,proto,dport,n,last from ${from}
     on conflict (day,ip,proto,dport) do update set total=daily.total+excluded.total,
       last_seen=greatest(daily.last_seen,excluded.last_seen)`, columns(ports, names));
}

// Con una base nueva, las IP ya guardadas cambian de sitio o de operador en el acto, no la próxima vez que llamen.
export async function relocate(db, geo) {
  const cols = ['cc', 'country', 'city', 'lat', 'lon', 'asn', 'org'];
  const near = (v) => (typeof v === 'number' ? Math.fround(v) : v);
  let changed = 0;
  for (let last = '0.0.0.0'; ;) {
    const { rows } = await db.query(`select host(ip) ip,${cols} from ips where ips.ip > $1 order by ips.ip limit 2000`, [last]);
    if (!rows.length) return changed;
    last = rows.at(-1).ip;
    const moved = rows.map((r) => ({ old: r, ip: r.ip, ...geo(r.ip) })).filter((r) => cols.some((k) => near(r[k]) !== near(r.old[k])));
    if (!moved.length) continue;
    await db.query(
      `update ips set ${cols.map((k) => `${k}=x.${k}`)} from unnest(${unnest(['inet', 'text', 'text', 'text', 'real', 'real', 'int', 'text'])}) x(ip,${cols}) where ips.ip=x.ip`,
      columns(moved, ['ip', ...cols]));
    changed += moved.length;
  }
}
