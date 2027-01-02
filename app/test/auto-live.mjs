// El bloqueo automático de principio a fin, con el PostgreSQL y el CrowdSec de una instalación de usar y tirar: lo lanza install-live.sh.
// Usa tres IP de ejemplo y al acabar las quita.
import '../src/plain-user.js';
import assert from 'node:assert/strict';
if (process.env.RADAR_TIRAR !== '1') throw new Error('Solo para instalaciones de usar y tirar: bloquea de verdad.');
const { pool } = await import('../src/db.js');
const auto = await import('../src/auto.js');
const cs = await import('../src/crowdsec.js');

const [NEW, AGAIN, FREED] = ['203.0.113.21', '203.0.113.22', '203.0.113.23'];
const IPS = [NEW, AGAIN, FREED];
const clean = async () => {
  for (const ip of IPS) await cs.removeBlock(ip, false);
  await pool.query('delete from audit where target = any($1::text[])', [IPS]);
  await pool.query('delete from detections where ip = any($1::inet[])', [IPS]);
};
await clean();
try {
  await pool.query(`insert into detections(id,created,ip,scenario,events,source)
    select 900000000 + row_number() over (), now() - n * interval '1 minute', ip, 'radar/escaneo-lento', 9, '/logs/router.log' from unnest($1::inet[]) ip, generate_series(1, 2) n`, [IPS]);
  const past = (ip, days, actor, action, duration) => pool.query("insert into audit(ts,actor,action,target,duration) values(now() - $2 * interval '1 day',$3,$4,$1,$5)", [ip, days, actor, action, duration]);
  await past(AGAIN, 3, 'automático', 'bloquear', '24h');
  await past(FREED, 3, 'automático', 'bloquear', '24h');
  await past(FREED, 2.5, 'admin', 'desbloquear', null);

  assert.equal(await auto.run({ level: 'media', duration: '24h', grow: true }), 3);
  assert.equal(await auto.run({ level: 'media', duration: '24h', grow: true }), 0, 'no repite lo ya bloqueado');
  const { rows } = await pool.query("select target, duration, reason from audit where target = any($1::text[]) and ts > now() - interval '1 hour'", [IPS]);
  const noted = Object.fromEntries(rows.map((r) => [r.target, r]));
  const held = Object.fromEntries((await cs.activeBlocks()).map((b) => [b.value, b]));
  for (const [ip, duration, hours, reason] of [[NEW, '24h', 24, /^Automático: 2 /], [AGAIN, '7d', 168, /^Automático, 2\.ª vez: 2 /], [FREED, '24h', 24, /^Automático: 2 /]]) {
    assert.equal(noted[ip]?.duration, duration, ip);
    assert.match(noted[ip].reason, reason);
    const left = cs.seconds(held[ip]?.duration) / 3600;
    assert.ok(left > hours - 0.2 && left <= hours, `${ip}: a CrowdSec le quedan ${left} h de ${hours}`);
    assert.match(held[ip].reason, reason);
  }
  console.log('OK bloqueo automático: 24 horas a la primera, 7 días a quien repite y vuelta a empezar tras desbloquear');
} finally {
  await clean();
}
process.exit(0);
