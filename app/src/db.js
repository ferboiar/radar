import pg from 'pg';
import * as config from './config.js';

// Los bigint de los recuentos caben de sobra en un número de JS.
pg.types.setTypeParser(20, Number);

export const options = (c) => ({
  host: c.host, port: c.port, database: c.database, user: c.user, password: c.password, max: c.max, application_name: 'radar',
  ssl: c.ssl === 'no' ? false : { rejectUnauthorized: c.ssl === 'verify', ...(c.ca && { ca: c.ca }) }, idleTimeoutMillis: 30e3, connectionTimeoutMillis: 5e3,
});
const connect = (c) => {
  const p = new pg.Pool({
    ...options(c),
    // Al abrir cada conexión. Las consultas son cortas: compilarlas tarda más que hacerlas, y con más memoria no agrupan en disco.
    // Guardar no espera a que el disco confirme, que en un NAS son de 70 ms a más de un segundo. Con un corte de luz se
    // pierde, como mucho, el último segundo, y nada queda a medias.
    verify: (client, done) => client.query("set jit=off; set work_mem='16MB'; set synchronous_commit=off").catch((e) => console.error('postgres:', e.message)).then(() => done()),
  });
  p.on('error', (e) => console.error('postgres:', e.message));
  // Un corte con la conexión en uso no debe tumbar el proceso.
  p.on('connect', (c) => c.on('error', (e) => console.error('postgres:', e.message)));
  return p;
};
let using = JSON.stringify(config.db());
let current = connect(config.db());
// Siempre el mismo objeto para el resto del programa, aunque por debajo se cambie de servidor.
export const pool = {
  query: (...a) => current.query(...a),
  connect: () => current.connect(),
  end: () => current.end(),
};
// Lo que esté a medias termina en la conexión anterior.
export function follow(done) {
  config.onChange(() => {
    const next = JSON.stringify(config.db());
    if (next === using) return;
    using = next;
    const old = current;
    current = connect(config.db());
    old.end().catch(() => {});
    console.log(`base de datos: ahora ${config.db().database} en ${config.db().host}:${config.db().port}`);
    done?.();
  });
}

// Lee, cambia y guarda de uno en uno: dos peticiones a la vez no se pisan el cambio.
export function inTurn() {
  let last = Promise.resolve();
  return (fn) => {
    const mine = last.then(fn);
    last = mine.catch(() => {});
    return mine;
  };
}

const SCHEMA = `
create table if not exists events (
  id bigserial primary key,
  ts timestamptz not null,
  ip inet not null,
  proto text not null,
  sport int not null,
  dport int not null
);
create index if not exists events_ts on events (ts);
create index if not exists events_ip_ts on events (ip, ts desc);

create table if not exists ips (
  ip inet primary key,
  first_seen timestamptz not null,
  last_seen timestamptz not null,
  total bigint not null,
  cc text, country text, city text, lat real, lon real, asn int, org text,
  note text
);
create table if not exists ip_ports (
  ip inet not null, proto text not null, dport int not null,
  total bigint not null, first_seen timestamptz not null, last_seen timestamptz not null,
  primary key (ip, proto, dport)
);
create table if not exists daily (
  day date not null, ip inet not null, proto text not null, dport int not null,
  total bigint not null, last_seen timestamptz not null,
  primary key (day, ip, proto, dport)
);
create table if not exists audit (
  id bigserial primary key,
  ts timestamptz not null default now(),
  actor text not null, action text not null, target text not null,
  duration text, reason text
);
alter table audit add column if not exists items text[]; -- cuáles eran, cuando una línea son muchos
create table if not exists detections (
  id bigint not null, created timestamptz not null, ip inet not null,
  scenario text not null, events int not null, ports int[] not null default '{}',
  primary key (id, created)
);
alter table detections add column if not exists source text;
alter table detections add column if not exists targets text[] not null default '{}';
alter table detections add column if not exists cc text;
alter table detections add column if not exists asn int;
alter table detections add column if not exists org text;
alter table detections add column if not exists lat real;
alter table detections add column if not exists lon real;
create index if not exists detections_created on detections (created);
create index if not exists detections_ip on detections (ip);
create table if not exists zones (kind text not null, key text not null, nets int not null, ips bigint not null, ranges bytea not null, primary key (kind, key));
create table if not exists lists (key text primary key, at timestamptz, tried timestamptz not null, nets int, ips bigint, ranges bytea, guess jsonb, error text, odd timestamptz);
create table if not exists lists_seen (
  day date not null, entry text not null, ip inet not null, keys text[] not null,
  hits int not null, open int not null default 0,
  primary key (day, entry, ip, keys)
);
create table if not exists intel (key text primary key, value jsonb not null, at timestamptz not null default now());
create table if not exists state (key text primary key, value jsonb not null, updated timestamptz not null default now());
insert into state(key,value) values('instance', to_jsonb(gen_random_uuid()::text)) on conflict (key) do nothing;
`;

export async function migrate(p = pool) {
  const c = await p.connect();
  try {
    await c.query('select pg_advisory_lock(727001)');
    await c.query(SCHEMA);
  } finally {
    await c.query('select pg_advisory_unlock(727001)').catch(() => {});
    c.release();
  }
}

export async function waitForDb() {
  for (let i = 1; ; i++) {
    try {
      return await migrate();
    } catch (e) {
      console.error(`postgres no disponible (${i}): ${e.message}`);
      await new Promise((r) => setTimeout(r, Math.min(i * 2000, 30000)));
    }
  }
}

export const setState = (db, key, value) =>
  db.query(
    `insert into state(key,value,updated) values($1,$2,now())
     on conflict (key) do update set value=excluded.value, updated=now()`,
    [key, JSON.stringify(value)],
  );

export async function getState(key) {
  const { rows } = await pool.query('select value, updated from state where key=$1', [key]);
  return rows[0] ?? null;
}
