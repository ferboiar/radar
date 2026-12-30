// Límite de los totales por día, IP y puerto. Lo que se borra de un día se resta también del total de siempre
// de cada puerto: así «Todo» suma lo mismo que los días que quedan.
import { ZONE } from './zone.js';

export async function prune(pool, days) {
  if (!days) return 0; // 0: se conservan siempre
  const { rows } = await pool.query(`select distinct day::text as day from daily where day < (now() at time zone '${ZONE}')::date - $1::int order by 1`, [days]);
  let n = 0;
  // Un día cada vez: transacciones cortas, que no hagan esperar al colector.
  for (const { day } of rows) {
    const c = await pool.connect();
    try {
      await c.query('begin');
      const { rowCount } = await c.query(`with old as (delete from daily where day = $1 returning ip, proto, dport, total)
        update ip_ports p set total = p.total - old.total from old where p.ip = old.ip and p.proto = old.proto and p.dport = old.dport`, [day]);
      await c.query('commit');
      n += rowCount;
    } catch (e) {
      await c.query('rollback').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  }
  if (rows.length) await pool.query('delete from ip_ports where total <= 0');
  return n;
}
