// Comprobar una base de datos y pasarse a ella desde los ajustes.
import pg from 'pg';
import { migrate, options, pool } from './db.js';
import * as auth from './auth.js';
import { Invalid } from './config.js';

const OURS = ['events', 'ips', 'ip_ports', 'daily', 'audit', 'state'];
export function explain(e, cfg) {
  const where = `${cfg.host}:${cfg.port}`;
  const say = {
    ENOTFOUND: [`No se encuentra «${cfg.host}» en la red.`, 'host'], EAI_AGAIN: [`No se encuentra «${cfg.host}» en la red.`, 'host'],
    ECONNREFUSED: [`En ${where} no hay ninguna base de datos escuchando.`, 'port'], ETIMEDOUT: [`${where} no responde.`, 'host'], EHOSTUNREACH: [`No se llega a ${cfg.host}.`, 'host'], ECONNRESET: [`${where} ha cortado la conexión. ¿Es PostgreSQL?`, 'port'],
    '28P01': ['El usuario o la contraseña no son correctos.', 'password'], 28000: ['El servidor no deja entrar a ese usuario desde aquí (pg_hba.conf).', 'user'],
    '3D000': [`No existe la base de datos «${cfg.database}».`, 'database'], 42501: ['El usuario no tiene permisos suficientes en esa base de datos.', 'user'], 53300: ['El servidor no admite más conexiones ahora mismo.', 'max'],
  }[e.code];
  if (say) return new Invalid(...say);
  if (/does not support SSL/i.test(e.message)) return new Invalid('Ese servidor no admite conexiones cifradas.', 'ssl');
  if (/certificate|self.signed/i.test(e.message)) return new Invalid('El certificado del servidor no se puede comprobar, o es de otro nombre. Si lo has creado tú, pega el de su autoridad o elige «Cifrada».', 'ssl');
  if (/timeout|terminated/i.test(e.message)) return new Invalid(`${where} no responde como una base de datos PostgreSQL.`, 'host');
  return new Invalid(`No se puede conectar: ${e.message}`);
}

export async function inspect(cfg) {
  const c = new pg.Client({ ...options(cfg), connectionTimeoutMillis: 6000, query_timeout: 8000 });
  c.on('error', () => {});
  try {
    await c.connect();
    const { rows: [r] } = await c.query(`
      select current_setting('server_version') as version, current_setting('server_version_num')::int num, pg_database_size(current_database())::bigint bytes,
        has_schema_privilege('public','create') creates,
        (select coalesce(array_agg(tablename::text),'{}') from pg_tables where schemaname='public') tables,
        exists(select 1 from pg_stat_ssl where pid=pg_backend_pid() and ssl) secure`);
    if (r.num < 130000) throw new Invalid(`Es PostgreSQL ${r.version}, y Radar necesita la versión 13 o posterior.`, 'host');
    const mine = OURS.filter((t) => r.tables.includes(t));
    const out = { version: r.version.split(' ')[0], bytes: r.bytes, secure: r.secure, others: r.tables.length, kind: 'empty', events: 0 };
    if (!mine.length) {
      if (!r.creates) throw new Invalid('El usuario no puede crear tablas en esa base de datos.', 'user');
      return out;
    }
    if (mine.length < OURS.length) throw new Invalid(`Esa base de datos ya tiene tablas de otro programa con los mismos nombres (${mine.join(', ')}).`, 'database');
    const { rows: [p] } = await c.query(`select bool_and(has_table_privilege(t,'select,insert,update,delete')) as all from unnest($1::text[]) t`, [OURS.map((t) => `public.${t}`)]);
    if (!p.all) throw new Invalid('El usuario no puede escribir en las tablas de Radar.', 'user');
    const { rows: [d] } = await c.query("select (select count(*) from events)::bigint events, (select value #>> '{}' from state where key='instance') instance");
    const here = (await pool.query("select value #>> '{}' id from state where key='instance'")).rows[0]?.id;
    return { ...out, events: d.events, kind: d.instance && d.instance === here ? 'same' : 'radar' };
  } catch (e) {
    throw e instanceof Invalid ? e : explain(e, cfg);
  } finally {
    await c.end().catch(() => {});
  }
}

// Deja lista la base nueva. Si está vacía se lleva la contraseña y los ajustes; la sesión abierta, siempre.
export async function adopt(cfg, kind, sessionId) {
  if (kind === 'same') return;
  const next = new pg.Pool({ ...options(cfg), max: 2 });
  next.on('error', () => {});
  try {
    await migrate(next);
    await auth.setup(next);
    if (kind === 'empty') {
      const { rows } = await pool.query("select key, value from state where key not in ('instance','collector','zones.build')");
      for (const r of rows) await next.query('insert into state(key,value) values($1,$2) on conflict (key) do nothing', [r.key, JSON.stringify(r.value)]);
    }
    // La contraseña sigue siendo la de ahora y no reviven sesiones antiguas de esa base.
    await auth.carryOver(next);
    await auth.copySession(sessionId, next);
  } catch (e) {
    throw explain(e, cfg);
  } finally {
    await next.end();
  }
}
