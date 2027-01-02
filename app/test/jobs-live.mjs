// Avisos y bloqueo automático con datos reales, pero sin enviar ni bloquear nada: Telegram y CrowdSec son simulados.
//   docker exec -e DEV_PREFIX=dev_ radar node --import ./test/fake-crowdsec.mjs test/jobs-live.mjs
import '../src/plain-user.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Sin la configuración real: con ella hablaría con el CrowdSec y el bot de verdad.
Object.assign(process.env, {
  CONFIG_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'radar-')), CROWDSEC_URL: 'http://127.0.0.1:8121', CROWDSEC_LOGIN: 'x', CROWDSEC_PASSWORD: 'x', CROWDSEC_METRICS: 'http://127.0.0.1:8121/metrics',
  TELEGRAM_BOT_TOKEN: `12345678:${'a'.repeat(35)}`, TELEGRAM_CHAT_ID: '1',
});
const { pool } = await import('../src/db.js');
const { PREFIX } = await import('../src/settings.js');
const { crowdsec } = await import('../src/config.js');

assert.equal(PREFIX, 'dev_');
assert.equal(crowdsec().url, 'http://127.0.0.1:8121');
const sent = [];
const real = globalThis.fetch;
globalThis.fetch = (url, o) => {
  if (!String(url).startsWith('https://api.telegram.org/')) return real(url, o);
  sent.push(JSON.parse(o.body).text);
  return Promise.resolve(new Response('{"ok":true,"result":{}}'));
};
const jobs = await import('../src/jobs.js');
const auto = await import('../src/auto.js');
const { read } = await import('../src/settings.js');
const { mainEntry } = await import('../public/entries.js');
const { list } = await read('entries');
const { id } = mainEntry(list);

const st = {};
await jobs.silentJob(st, { minutes: 15 }, list);
assert.equal(sent.length, 0, 'el router está enviando: no debe avisar');
await jobs.silentJob(st, { minutes: -1e6 }, list);
assert.deepEqual(st.silent, { [id]: true });
await jobs.silentJob(st, { minutes: 15 }, list);
assert.deepEqual(st.silent, {});
await jobs.peakJob(st, { factor: 0 }, list);
await jobs.peakJob(st, { factor: 0 }, list); // el segundo cae en las 3 horas de espera
// Puerto nuevo: el primer informe es la referencia; si después aparece otro, avisa una sola vez.
const before = sent.length, ex = {};
await jobs.exposureJob(ex, list);
assert.equal(sent.length, before, 'el primer informe no avisa');
const hidden = ex.exposed.pop(); // como si el último puerto no hubiera estado abierto antes
await jobs.exposureJob(ex, list);
await jobs.exposureJob(ex, list);
assert.equal(sent.length, before + 1, `debe avisar una vez de ${hidden}`);
sent.push(await jobs.weeklyText(list));
console.log(sent.join('\n----\n'));

// Si smoke.mjs acaba de desbloquear estas mismas IP de ejemplo, el bloqueo automático las respeta: fuera sus anotaciones.
await pool.query("delete from audit where target like '203.0.113.%'");
// Una de ellas ya cayó hace dos días: le toca el plazo siguiente.
const again = (await auto.candidates('media')).find((e) => e.ip.startsWith('203.0.113.')).ip;
await pool.query("insert into audit(ts,actor,action,target,duration) values(now()-interval '2 days','automático','bloquear',$1,'4h')", [again]);
try {
  assert.equal(await auto.run({ level: 'media', duration: '4h', grow: true }), 5);
  assert.equal(await auto.run({ level: 'media', duration: '4h' }), 0, 'no repite lo ya bloqueado');
  const { rows } = await pool.query("select host(target::inet) ip, duration, reason from audit where actor='automático' and target like '203.0.113.%' order by id desc limit 5");
  assert.equal(rows.length, 5);
  for (const x of rows) assert.equal(x.duration, x.ip === again ? '24h' : '4h', x.ip);
  assert.match(rows.find((x) => x.ip === again).reason, /^Automático, 2\.ª vez: /);
  const held = (await (await import('../src/crowdsec.js')).activeBlocks()).find((b) => b.value === again);
  assert.match(held.duration, /^(24h0m|23h)/, 'CrowdSec también lo sabe');
  console.log('----\nOK bloqueo automático:', rows[0].ip, rows[0].reason);
} finally {
  await pool.query("delete from audit where actor='automático' and target like '203.0.113.%'");
}
process.exit(0);
