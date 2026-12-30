// Lo que antes solo se ponía en .env: se copia una vez a Ajustes y desde entonces manda lo de Ajustes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-'));
const FILE = path.join(dir, 'config.json');
const TOKEN = `12345678:${'a'.repeat(35)}`;
Object.assign(process.env, {
  CONFIG_DIR: dir, TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_CHAT_ID: '1234', CROWDSEC_URL: 'http://127.0.0.1:9', CROWDSEC_LOGIN: 'radar-web', CROWDSEC_PASSWORD: 'vieja', CROWDSEC_METRICS: '',
  ROUTER_KEY: 'clave-vieja', SYSLOG_ALLOW: '192.168.1.1, no-vale ,10.0.0.0/8', RADAR_HOSTS: 'Radar.Ejemplo.net', ALLOWLIST: '',
});
const config = await import('../src/config.js');
const cs = await import('../src/crowdsec.js');
const { clean, hostName } = await import('../src/settings.js');
const { startSource } = await import('../src/source.js');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const file = () => JSON.parse(fs.readFileSync(FILE, 'utf8'));
const until = async (ok, ms = 4000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 15))) if (ok()) return;
  assert.fail('no ha llegado a tiempo');
};

test('copia lo de .env una sola vez y sin pisar lo elegido', () => {
  config.save('telegram', { token: TOKEN, chat: '9999', thread: null, quiet: true });
  config.copyEnv(['telegram', 'crowdsec', 'router', 'senders']);
  assert.equal(config.telegram().chat, '9999', 'lo elegido en Ajustes se queda');
  assert.deepEqual(file().crowdsec, { url: 'http://127.0.0.1:9', login: 'radar-web', password: 'vieja', metrics: '' });
  assert.deepEqual([config.router().key, config.senders()], ['clave-vieja', ['192.168.1.1', '10.0.0.0/8']]);
  // Quitarlo en Ajustes es quitarlo, aunque siga en .env.
  config.save('telegram', null);
  config.save('senders', null);
  config.copyEnv(['telegram', 'senders']);
  assert.deepEqual([config.telegram().token, config.telegramFrom(), config.senders()], ['', null, []]);
});
test('un fichero estropeado no se pisa al arrancar', async () => {
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-'));
  fs.writeFileSync(path.join(other, 'config.json'), '{roto');
  await new Promise((r) => execFile(process.execPath, ['-e', "import('./src/config.js').then((c) => c.copyEnv(['router']))"], { env: { ...process.env, CONFIG_DIR: other } }, r));
  assert.equal(fs.readFileSync(path.join(other, 'config.json'), 'utf8'), '{roto');
  fs.rmSync(other, { recursive: true, force: true });
});
test('la web y el colector pueden guardar a la vez sin perder nada', async () => {
  const run = (name) => new Promise((r, e) => execFile(process.execPath, ['-e', `import('./src/config.js').then((c) => { for (let i = 0; i < 25; i++) c.save('${name}' + i, { i }); process.exit(0); })`], { env: process.env }, (x) => (x ? e(x) : r())));
  await Promise.all(['uno', 'dos', 'tres'].map(run));
  const saved = file();
  for (const name of ['uno', 'dos', 'tres']) for (let i = 0; i < 25; i++) assert.deepEqual(saved[name + i], { i }, name + i);
  assert.ok(!fs.existsSync(`${FILE}.lock`));
});
test('la clave nueva del router convive con la anterior hasta que la usa', () => {
  assert.ok(config.routerAllowed('clave-vieja'));
  for (const bad of [undefined, '', 'otra']) assert.ok(!config.routerAllowed(bad));
  const key = config.newRouterKey();
  assert.match(key, /^[0-9a-f]{48}$/);
  assert.ok(config.routerAllowed('clave-vieja'), 'aún vale');
  assert.ok(config.routerAllowed(key));
  assert.ok(!config.routerAllowed('clave-vieja'), 'ya no vale');
  assert.deepEqual(config.router(), { key });
});
test('la contraseña de CrowdSec no se manda a otro sitio', async () => {
  const now = { url: 'http://127.0.0.1:9', login: 'radar-web' };
  assert.equal(config.cleanCrowdsec(now).password, 'vieja');
  assert.equal(config.cleanCrowdsec({ ...now, url: 'http://127.0.0.1:9/v1/' }).url, now.url);
  for (const x of [{ url: 'http://otro:8080' }, { login: 'otro' }]) assert.throws(() => config.cleanCrowdsec({ ...now, ...x }), { field: 'password' });
  for (const url of ['', 'crowdsec:8080', 'ftp://x', 'http://u:p@x', 'http://x/?a=1']) assert.throws(() => config.cleanCrowdsec({ ...now, url, password: 'x' }), { field: 'url' });
  assert.throws(() => config.cleanCrowdsec({ ...now, metrics: 'hola' }), { field: 'metrics' });
  assert.equal(config.metricsUrl({ url: 'https://seguro.lan:8443/api', metrics: '' }), 'http://seguro.lan:6060/metrics');
});
test('comprueba la conexión con CrowdSec y explica qué falla', async () => {
  const seen = [];
  const server = http.createServer((q, s) => {
    seen.push(q.url);
    if (q.url === '/metrics') return s.end('cs_info{version="v1.8.3-abc"} 1\nprocess_start_time_seconds 1\n');
    if (q.url.startsWith('/raro/')) return s.end('<html>');
    if (q.url.startsWith('/lejos/')) return s.writeHead(302, { location: '/v1/watchers/login' }).end();
    let raw = '';
    q.on('data', (d) => (raw += d)).on('end', () => {
      if (q.url === '/v1/watchers/login') return JSON.parse(raw).password === 'buena' ? s.end(JSON.stringify({ token: 't', expire: new Date(Date.now() + 36e5) })) : s.writeHead(403).end();
      s.end('null');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${server.address().port}`;
  const c = { url: at, login: 'radar-web', password: 'buena', metrics: `${at}/metrics` };
  assert.deepEqual(await cs.check(c), { version: '1.8.3', metrics: true });
  await assert.rejects(cs.check({ ...c, password: 'mala' }), { field: 'password' });
  await assert.rejects(cs.check({ ...c, url: `${at}/raro` }), { field: 'url' });
  await assert.rejects(cs.check({ ...c, url: `${at}/lejos` }), { field: 'url' }, 'no sigue redirecciones con la contraseña');
  await assert.rejects(cs.check({ ...c, metrics: `${at}/raro/metrics` }), { field: 'metrics' });
  await assert.rejects(cs.check({ ...c, url: 'http://127.0.0.1:9' }), { field: 'url' });
  // Al cambiar la conexión se vuelve a entrar con la nueva.
  config.save('crowdsec', c);
  seen.length = 0;
  await cs.activeBlocks();
  await cs.activeBlocks();
  assert.equal(seen.filter((u) => u.endsWith('/login')).length, 1);
  config.save('crowdsec', { ...c, login: 'otro' });
  await cs.activeBlocks();
  assert.equal(seen.filter((u) => u.endsWith('/login')).length, 2);
  server.close();
  server.closeAllConnections();
});
test('nombres para entrar', () => {
  assert.deepEqual(clean('system', {}).hosts, ['radar.ejemplo.net'], 'los de .env, mientras no se guarden otros');
  assert.deepEqual(clean('system', { hosts: [] }).hosts, []);
  for (const [v, r] of [['https://Radar.Ejemplo.net:8443/ajustes', 'radar.ejemplo.net'], ['nas.', null], ['a b.net', null], ['1.2.3.4', null], ['<script>.net', null], ['', null]]) assert.equal(hostName(v), r, v);
});
test('dice quién envía y corta al momento a quien se quita', async () => {
  assert.throws(() => config.cleanSenders(['hola']), { field: 'value' });
  assert.deepEqual(config.cleanSenders([' 192.168.1.7 ', '192.168.1.7', '10.1.2.3/8']).list, ['192.168.1.7', '10.0.0.0/8']);
  let st = {};
  const s = startSource({ mode: 'syslog', proto: 'tcp' }, { onLine: () => {}, onState: (x) => (st = x), port: 0 });
  await until(() => st.ok && st.port);
  const open = () => { const c = net.connect(st.port, '127.0.0.1'); c.on('error', () => {}); return c; };
  const c = open();
  c.write('una\n');
  let closed = false;
  c.on('close', () => (closed = true));
  await until(() => s.senders()[0]?.state === 'ok');
  assert.equal(s.senders()[0].ip, '127.0.0.1');
  s.admit(['10.9.9.9']);
  await until(() => closed);
  open();
  await until(() => s.senders()[0]?.state === 'out');
  s.admit(['127.0.0.1']);
  open().write('dos\n');
  await until(() => s.senders()[0]?.state === 'ok');
  await s.stop();
});
