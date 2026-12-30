// Cambio de base de datos y de origen con los programas de verdad, pero en contenedores de usar y tirar:
// necesita dos bases vacías (radar1 y radar2), una con tablas ajenas (ajena) y un colector propio.
//   La orden completa está en test/setup-live.sh
import assert from 'node:assert/strict';
import net from 'node:net';
import http from 'node:http';
import dgram from 'node:dgram';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

assert.equal(process.env.PGHOST, 'radar-prueba-pg', 'solo contra la base de datos de prueba');
const BASE = 'http://127.0.0.1:8120';
const COLLECTOR = 'radar-prueba-colector';
let cookie = '';
const call = async (method, path, body) => {
  const r = await fetch(BASE + path, { method, headers: { cookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null), cookie: r.headers.get('set-cookie')?.split(';')[0] };
};
const ok = (...a) => console.log('OK', ...a);
const until = async (what, fn, ms = 15000) => {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 300))) if ((last = await fn())) return last;
  assert.fail(`${what}: no ha ocurrido`);
};
let k = 1000;
const line = (ip, mark = 'RADAR-IN') => `<7>${new Date().toLocaleString('en-US', { month: 'short' })} ${String(new Date().getDate()).padStart(2)} ${new Date().toTimeString().slice(0, 8)} r kernel: [${(k += 1).toFixed(3)}] ${mark} IN=wan SRC=${ip} DST=198.51.100.2 PROTO=TCP SPT=${k} DPT=22\n`;
const has = async (ip) => (await call('GET', '/api/map?range=1h')).json.points?.some((p) => p[0] === ip);
const reading = async (test) => until('el colector aplica el origen', async () => {
  const { reading: r } = (await call('GET', '/api/setup')).json;
  return r.ok && test(r) && r;
});
const tcp = (text) => new Promise((r, e) => { const c = net.connect(1514, COLLECTOR, () => c.end(text, r)); c.on('error', e); });

// --- Primer acceso ---
await until('la web arranca', async () => (await call('GET', '/api/login').catch(() => null))?.json.first === true);
assert.equal((await call('POST', '/api/login', { password: '' })).status, 401);
assert.equal((await call('POST', '/api/first', { code: 'AAAA-AAAA-AAAA', next: 'inicial-1' })).json.field, 'code');
assert.equal((await call('POST', '/api/first', { code: process.env.CODE, next: 'corta' })).json.field, 'next');
const chosen = await call('POST', '/api/first', { code: process.env.CODE.toLowerCase().replaceAll('-', ' '), next: 'inicial-1', zone: 'Europe/Madrid' });
assert.equal(chosen.status, 200, JSON.stringify(chosen.json));
cookie = chosen.cookie;
assert.equal((await call('GET', '/api/status')).status, 200);
assert.equal((await call('POST', '/api/first', { code: process.env.CODE, next: 'otra-vez-1' })).status, 409, 'el código solo vale una vez');
assert.equal((await call('POST', '/api/login', { password: 'inicial-1' })).status, 200);
ok('primer acceso con el código');

// --- Lo que venía de .env ---
const copied = await until('la web y el colector copian lo de .env', () => { const c = JSON.parse(fs.readFileSync('/config/config.json', 'utf8')); return c.router && c.senders && c.crowdsec && c; });
assert.deepEqual([copied.router.key, copied.senders.list, copied.copied.sort()], ['clave-vieja', ['127.0.0.0/8'], ['crowdsec', 'router', 'senders']]);
const pick = async (key) => (await fetch(`${BASE}/router/zones?v=x`, { headers: { authorization: `Bearer ${key}` } })).status;
assert.equal(await pick('clave-vieja'), 200);
assert.equal((await call('POST', '/api/setup/router', { current: 'mala' })).json.field, 'current');
const made = (await call('POST', '/api/setup/router', { current: 'inicial-1' })).json;
assert.equal(made.waiting, true);
assert.deepEqual([await pick('clave-vieja'), await pick(made.key), await pick('clave-vieja')], [200, 200, 403]);
ok('clave del router');
assert.deepEqual((await call('GET', '/api/setup/crowdsec')).json, { version: null, metrics: true });
assert.equal((await call('PUT', '/api/setup/crowdsec', { url: 'http://127.0.0.1:9', login: 'x', password: 'x', current: 'inicial-1' })).json.field, 'url', 'no guarda una conexión que falla');
assert.equal((await call('PUT', '/api/setup/crowdsec', { url: 'http://127.0.0.1:8121', login: 'radar', password: 'otra', metrics: 'http://127.0.0.1:8121/metrics', current: 'inicial-1' })).status, 200);
ok('conexión con CrowdSec');
const visit = (host) => new Promise((r) => http.get(`${BASE}/healthz`, { headers: { host } }, (x) => { x.resume(); r(x.statusCode); }));
assert.equal(await visit('radar.ejemplo.net'), 421);
assert.equal((await call('PUT', '/api/settings/system', { hosts: ['mal nombre'] })).json.field, 'hosts');
assert.equal((await call('PUT', '/api/settings/system', { hosts: ['https://radar.ejemplo.net/'] })).status, 200);
assert.equal(await visit('radar.ejemplo.net:8120'), 200);
ok('nombres para entrar');
await reading((r) => r.proto === 'tcp');
await tcp(line('8.8.8.8'));
await until('llega por TCP', () => has('8.8.8.8'));
ok('TCP');
assert.equal((await call('PUT', '/api/setup/senders', { list: ['10.9.9.9'] })).status, 200);
await new Promise((r) => setTimeout(r, 4000));
await tcp(line('8.8.8.9')).catch(() => {});
await reading((r) => r.senders.some((s) => s.ip === '127.0.0.1' && s.state === 'out'));
assert.equal(await has('8.8.8.9'), false, 'quien no está en la lista no entra');
assert.equal((await call('PUT', '/api/setup/senders', { list: [] })).status, 200);
await new Promise((r) => setTimeout(r, 4000));
ok('quién puede enviar');

// --- Base de datos ---
const two = { host: 'radar-prueba-pg', port: 5432, database: 'radar2', user: 'radar', password: 'prueba', ssl: 'no', max: 4 };
const fail = async (change, field) => {
  const r = await call('POST', '/api/setup/db/test', { ...two, ...change });
  assert.deepEqual([r.status, r.json.field], [400, field], JSON.stringify(r.json));
  console.log('  ', r.json.error);
};
await Promise.all([
  [{ password: 'mala' }, 'password'], [{ database: 'nada' }, 'database'], [{ host: 'no-existe' }, 'host'], [{ port: 5999 }, 'port'],
  [{ ssl: 'require' }, 'ssl'], [{ database: 'ajena' }, 'database'], [{ user: 'lector' }, 'user'], [{ host: COLLECTOR, port: 1514 }, 'host'],
].map((x) => fail(...x)));
assert.equal((await call('PUT', '/api/setup/db', { ...two, current: 'inicial-1' })).status, 409, 'sin confirmar no cambia');
const changed = await call('POST', '/api/password', { current: 'inicial-1', next: 'elegida-2' });
assert.equal(changed.status, 200);
assert.equal((await call('GET', '/api/status')).status, 401, 'la cookie anterior ya no vale');
cookie = changed.cookie;
await call('PUT', '/api/settings/map', { arcs: false });
assert.equal((await call('PUT', '/api/setup/db', { ...two, kind: 'empty' })).json.field, 'current', 'pide la contraseña');
const moved = await call('PUT', '/api/setup/db', { ...two, kind: 'empty', current: 'elegida-2' });
assert.equal(moved.status, 200, JSON.stringify(moved.json));
assert.equal((await call('GET', '/api/status')).status, 200, 'la sesión sigue abierta');
assert.equal(await has('8.8.8.8'), false, 'la base nueva empieza vacía');
assert.equal((await call('GET', '/api/settings')).json.map.arcs, false, 'los ajustes se copian');
assert.equal((await call('POST', '/api/login', { password: 'elegida-2' })).status, 200, 'la contraseña se copia');
await new Promise((r) => setTimeout(r, 5000)); // el colector también cambia
await tcp(line('9.9.9.9'));
await until('los intentos van a la base nueva', () => has('9.9.9.9'));
ok('cambio a una base vacía');
const back = await call('POST', '/api/setup/db/initial');
assert.deepEqual([back.json.kind, back.json.events], ['radar', 1]);
execFileSync('node', ['src/reset-config.js', 'db']);
await until('reset-config devuelve la conexión inicial', () => has('8.8.8.8'));
assert.equal(await has('9.9.9.9'), false);
ok('vuelta con reset-config, sin reiniciar');
assert.equal((await call('PUT', '/api/setup/db', { ...two, kind: 'radar', current: 'elegida-2' })).status, 200);
assert.equal((await call('GET', '/api/status')).status, 200, 'la sesión sigue abierta');
assert.equal(await has('9.9.9.9'), true);
assert.equal((await call('DELETE', '/api/setup/db', { kind: 'radar', current: 'elegida-2' })).status, 200);
assert.equal(await has('8.8.8.8'), true);
ok('ida y vuelta entre dos con datos');

// --- Origen ---
await new Promise((r) => setTimeout(r, 4000));
assert.equal((await call('PUT', '/api/setup/source', { mode: 'syslog', proto: 'udp', prefix: 'OTRA', tz: '' })).status, 200);
await reading((r) => r.proto === 'udp');
await new Promise((r) => { const c = dgram.createSocket('udp4'); c.send(line('1.1.1.1', 'OTRA') + line('4.4.4.4'), 1514, COLLECTOR, () => { c.close(); r(); }); });
await until('llega por UDP', () => has('1.1.1.1'));
assert.equal(await has('4.4.4.4'), false, 'sin la marca se ignora');
await assert.rejects(tcp('x'), 'el TCP se ha cerrado');
ok('UDP y otra marca');
fs.writeFileSync('/entrada/router.log', line('5.5.5.5'));
assert.equal((await call('PUT', '/api/setup/source', { mode: 'file', file: 'no.log', prefix: 'RADAR-IN' })).json.field, 'file');
assert.equal((await call('PUT', '/api/setup/source', { mode: 'file', file: 'router.log', prefix: 'RADAR-IN', tz: '' })).status, 200);
await reading((r) => r.mode === 'file');
fs.appendFileSync('/entrada/router.log', line('8.8.4.4'));
await until('llega por fichero', () => has('8.8.4.4'));
assert.equal(await has('5.5.5.5'), false, 'lo antiguo no se importa');
const r = await reading((x) => x.hits === 1);
assert.doesNotMatch(r.sample, /198\.51\.100\.2/);
ok('fichero');
assert.equal((await call('DELETE', '/api/setup/source', {})).status, 200);
await reading((x) => x.proto === 'tcp' && x.mode === 'syslog');
await tcp(line('208.67.222.222'));
await until('vuelve a TCP', () => has('208.67.222.222'));
assert.equal(fs.statSync('/config/config.json').mode & 0o777, 0o600);
ok('vuelta al origen inicial');

// --- Contraseña olvidada ---
const reset = execFileSync('node', ['src/reset-password.js'], { encoding: 'utf8' });
const code = /código: (\S+)/.exec(reset)[1];
assert.equal((await call('GET', '/api/status')).status, 401, 'cierra las sesiones');
assert.equal((await call('POST', '/api/login', { password: 'elegida-2' })).status, 401);
assert.equal((await call('POST', '/api/first', { code, next: 'elegida-3' })).status, 200);
assert.equal((await call('POST', '/api/login', { password: 'elegida-3' })).status, 200);
ok('contraseña restablecida');
// Quien actualiza con RADAR_PASSWORD en .env sigue entrando con ella.
const old = execFileSync('node', ['--input-type=module', '-e', `
  const { pool } = await import('/app/src/db.js'); const auth = await import('/app/src/auth.js');
  await pool.query("delete from state where key in ('auth','first')");
  await auth.prepare(); console.log(await auth.checkPassword('la-de-antes'), await auth.passwordChanged()); process.exit(0);`], { encoding: 'utf8', env: { ...process.env, RADAR_PASSWORD: 'la-de-antes' } });
assert.match(old, /true null/);
ok('contraseña que venía de .env');
process.exit(0);
