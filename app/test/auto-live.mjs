// El bloqueo automático de principio a fin, con el PostgreSQL y el CrowdSec de una instalación de usar y tirar: lo lanza install-live.sh.
// Usa tres IP de ejemplo y al acabar las quita.
import '../src/plain-user.js';
import assert from 'node:assert/strict';
if (process.env.RADAR_TIRAR !== '1') throw new Error('Solo para instalaciones de usar y tirar: bloquea de verdad.');
const { pool } = await import('../src/db.js');
const auto = await import('../src/auto.js');
const cs = await import('../src/crowdsec.js');
const { read } = await import('../src/settings.js');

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

  // «Nunca bloquear»: un nombre protege la IP que tenga, y lo caducado deja de proteger y queda apuntado.
  const allow = await import('../src/allow.js');
  const { allowlist } = await import('../src/publicip.js');
  const zones = await import('../src/zones.js');
  const before = (await read('allow')).list;
  const NAME = 'casa.ejemplo.net';
  try {
    await allow.save([{ value: NAME, note: '' }, { value: NEW, note: 'visita', until: new Date(Date.now() + 3600e3).toISOString() }]);
    assert.deepEqual(await allow.followed(), [NAME]);
    await allow.record({ [NAME]: { ips: [AGAIN] } });
    assert.deepEqual((await allowlist()).filter((x) => IPS.includes(x)).sort(), [NEW, AGAIN]);
    await allow.record({ [NAME]: { error: 'el DNS no responde' } });
    assert.ok((await allowlist()).includes(AGAIN), 'un fallo del DNS no quita la protección');
    await allow.record({ [NAME]: { ips: [FREED] } });
    assert.deepEqual((await allowlist()).filter((x) => IPS.includes(x)).sort(), [NEW, FREED]);
    await allow.save([{ value: NAME, note: '' }, { value: NEW, note: 'visita', until: new Date(Date.now() - 1).toISOString() }]);
    assert.deepEqual((await allowlist()).filter((x) => IPS.includes(x)), [FREED], 'caducada, deja de proteger sin esperar a la limpieza');
    await zones.forRouter();
    await allow.expire();
    assert.deepEqual((await read('allow')).list.map((x) => x.value), [NAME]);
    const { rows: told } = await pool.query("select action, target, items from audit where action in ('caducar','proteger') order by id desc limit 2");
    assert.deepEqual(told, [{ action: 'caducar', target: NEW, items: null }, { action: 'proteger', target: NAME, items: [AGAIN, FREED] }]);
    assert.equal((await auto.streaks([NEW])).get(NEW), 1, 'caducar no cuenta como un bloqueo');
    // Con la web en marcha al lado, lo caducado se quita sin que nadie lo pida: lo mira cada minuto.
    if (process.env.RADAR_JOBS === 'on') {
      await allow.save([{ value: AGAIN, note: 'sola', until: new Date(Date.now() + 2000).toISOString() }]);
      for (let i = 0; i < 80 && (await read('allow')).list.length; i++) await new Promise((r) => setTimeout(r, 1000));
      assert.equal((await read('allow')).list.length, 0, 'la web no ha quitado lo caducado');
      assert.equal((await pool.query("select 1 from audit where action='caducar' and target=$1", [AGAIN])).rowCount, 1);
      console.log('OK nunca bloquear: la web quita sola lo caducado');
    }
    console.log('OK nunca bloquear: el nombre sigue a su IP, el DNS caído no desprotege y lo caducado se apunta');
  } finally {
    await pool.query("delete from audit where action in ('caducar','proteger')");
    await allow.save(before);
    await allow.record({});
  }
} finally {
  await clean();
}
process.exit(0);
