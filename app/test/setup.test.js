import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dgram from 'node:dgram';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-'));
Object.assign(process.env, { CONFIG_DIR: path.join(dir, 'config'), INPUT_DIR: path.join(dir, 'entrada'), PGHOST: 'uno', PGUSER: 'radar', PGPASSWORD: 'clave-uno', TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '' });
fs.mkdirSync(process.env.CONFIG_DIR);
fs.mkdirSync(process.env.INPUT_DIR);
const config = await import('../src/config.js');
const { startSource } = await import('../src/source.js');
const { parseLine, saneMark } = await import('../src/parse.js');
const { parseExposure, mergeExposure } = await import('../src/exposure.js');
const { safeHop } = await import('../src/outside.js');
const { explain } = await import('../src/database.js');
const { CHANGELOG } = await import('../public/changelog.js');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const until = async (ok, ms = 4000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 15))) if (ok()) return;
  assert.fail('no ha llegado a tiempo');
};
const base = { host: 'uno', port: '5432', database: 'radar', user: 'radar', password: '', ssl: 'no', max: '6' };

test('la contraseña guardada no se manda a otro servidor', () => {
  assert.equal(config.cleanDb(base).password, 'clave-uno');
  for (const other of [{ host: 'otro' }, { user: 'otro' }, { port: '5433' }]) assert.throws(() => config.cleanDb({ ...base, ...other }), { field: 'password' });
  assert.equal(config.cleanDb({ ...base, host: 'otro', password: 'x' }).password, 'x');
});
test('señala el campo que no vale', () => {
  for (const [bad, field] of [[{ host: 'http://uno' }, 'host'], [{ host: '' }, 'host'], [{ port: '70000' }, 'port'], [{ database: '' }, 'database'], [{ user: ' ' }, 'user'], [{ max: '50' }, 'max']])
    assert.throws(() => config.cleanDb({ ...base, ...bad }), { field });
  assert.throws(() => config.cleanTelegram({ token: 'hola', chat: '1234' }), { field: 'token' });
  assert.throws(() => config.cleanTelegram({ token: `12345678:${'a'.repeat(35)}`, chat: 'yo mismo' }), { field: 'chat' });
  for (const file of ['', '../secreto', '/etc/passwd', 'a/../../b']) assert.throws(() => config.cleanSource({ mode: 'file', file, prefix: 'X' }), { field: 'file' });
  assert.throws(() => config.cleanSource({ prefix: 'X', tz: 'Marte/Base' }), { field: 'tz' });
  assert.throws(() => config.cleanSource({ prefix: '' }), { field: 'prefix' });
});
test('guarda, relee y vuelve a lo de .env', () => {
  assert.equal(config.dbFrom(), 'env');
  config.save('db', config.cleanDb({ ...base, host: 'otro', password: 'x' }));
  config.save('source', config.cleanSource({ prefix: 'IPT' }));
  assert.deepEqual([config.db().host, config.dbFrom(), config.source().prefix], ['otro', 'file', 'IPT']);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(process.env.CONFIG_DIR, 'config.json')).mode & 0o777, 0o600);
  config.save('db', null);
  assert.deepEqual([config.db().host, config.source().prefix], ['uno', 'IPT']);
  config.save('source', null);
});
test('explica los fallos de conexión sin repetir la contraseña', () => {
  const cfg = { ...base, password: 'secreta' };
  for (const [e, field] of [[{ code: '28P01' }, 'password'], [{ code: 'ECONNREFUSED' }, 'port'], [{ code: '3D000' }, 'database'], [{ message: 'The server does not support SSL connections' }, 'ssl'], [{ message: 'timeout expired' }, 'host']]) {
    const x = explain({ message: '', ...e }, cfg);
    assert.equal(x.field, field);
    assert.doesNotMatch(x.message, /secreta/);
  }
});

test('lee por TCP y por UDP', async () => {
  for (const proto of ['tcp', 'udp']) {
    const got = [];
    let st = {};
    const s = startSource({ mode: 'syslog', proto }, { onLine: (l) => l && got.push(l), onState: (x) => (st = x), port: 0 });
    await until(() => st.ok && st.port);
    if (proto === 'tcp') {
      const c = net.connect(st.port, '127.0.0.1');
      c.write('una\ndo');
      setTimeout(() => c.write('s\n'), 30);
    } else {
      const c = dgram.createSocket('udp4');
      c.send('una\n', st.port, '127.0.0.1', () => c.send('dos', st.port, '127.0.0.1', () => c.close()));
    }
    await until(() => got.length === 2);
    assert.deepEqual(got.sort(), ['dos', 'una']);
    await s.stop();
  }
});
test('sigue un fichero aunque lo roten, lo vacíen o tarde en aparecer', async () => {
  const f = path.join(process.env.INPUT_DIR, 'router.log');
  const got = [];
  let st = {};
  const open = (resume) => startSource({ mode: 'file', file: 'router.log' }, { onLine: (l) => got.push(l), onState: (x) => (st = x), dir: process.env.INPUT_DIR, resume, every: 20 });
  fs.writeFileSync(f, 'antigua\n');
  let s = open();
  await until(() => st.ok);
  fs.appendFileSync(f, 'uno\nd');
  await until(() => got.length === 1);
  fs.appendFileSync(f, 'os\n');
  await until(() => got.length === 2);
  const at = s.position();
  await s.stop();
  fs.appendFileSync(f, 'mientras estaba parado\n');
  s = open(at);
  await until(() => got.length === 3);
  fs.renameSync(f, f + '.1');
  await until(() => !st.ok);
  assert.match(st.error, /No existe/);
  fs.writeFileSync(f, 'tras rotar\n');
  await until(() => got.length === 4);
  fs.writeFileSync(f, 'x\n');
  await until(() => got.length === 5);
  assert.deepEqual(got, ['uno', 'dos', 'mientras estaba parado', 'tras rotar', 'x']);
  await s.stop();
});
test('no sale de la carpeta de entrada por un enlace', { skip: process.platform === 'win32' }, async () => {
  fs.writeFileSync(path.join(dir, 'fuera'), 'secreto\n');
  fs.symlinkSync(path.join(dir, 'fuera'), path.join(process.env.INPUT_DIR, 'enlace'));
  let st = {};
  const s = startSource({ mode: 'file', file: 'enlace' }, { onLine: () => assert.fail(), onState: (x) => (st = x), dir: process.env.INPUT_DIR, every: 20 });
  assert.match(st.error, /fuera/);
  await s.stop();
});

test('entiende fechas completas, otra marca y otra zona', () => {
  const now = new Date('2026-07-10T12:00:10Z');
  const rest = 'r kernel: [1.5] MIO IN=eth0 SRC=203.0.113.9 DST=198.51.100.2 PROTO=UDP SPT=1 DPT=53';
  const at = (head, o) => parseLine(`${head} ${rest}`, now, { prefix: 'MIO', ...o })?.ts.toISOString();
  assert.equal(at('2026-07-10T14:00:00+02:00'), '2026-07-10T12:00:00.000Z');
  assert.equal(at('<4>2026-07-10T12:00:00.123Z'), '2026-07-10T12:00:00.000Z');
  assert.equal(at('Jul 10 12:00:00', { tz: 'UTC' }), '2026-07-10T12:00:00.000Z');
  assert.equal(at('Jul 10 08:00:00', { tz: 'America/New_York' }), '2026-07-10T12:00:00.000Z');
  assert.equal(parseLine(`2026-07-10T12:00:00Z ${rest}`, now), null);
});
test('no acepta registros de otro equipo ni peticiones de un navegador', async () => {
  for (const [allow, text, expected] of [[['10.9.9.9'], 'una\n', 0], [['127.0.0.1'], 'POST / HTTP/1.1\nuna\n', 0], [['127.0.0.0/8'], 'una\n', 1], [[], 'una\n', 1]]) {
    const got = [];
    let st = {};
    const s = startSource({ mode: 'syslog', proto: 'tcp' }, { onLine: (l) => l && got.push(l), onState: (x) => (st = x), port: 0, allow });
    await until(() => st.ok && st.port);
    const c = net.connect(st.port, '127.0.0.1');
    c.on('error', () => {});
    c.write(text);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(got.length, expected, allow + text);
    c.destroy();
    await s.stop();
  }
});
test('líneas hostiles: ni caída, ni atasco, ni marca envenenada', () => {
  const now = new Date('2026-07-10T12:00:10Z');
  const ev = parseLine('2026-07-10T12:00:00Z r kernel: [1.5] RADAR-IN SRC=203.0.113.9 PROTO=constructor', now);
  assert.equal(ev.proto, 'CONSTRUCTOR'.slice(0, 12));
  assert.equal(parseLine('2026-07-10T12:00:00Z r app: RADAR-IN SRC=203.0.113.9 PROTO=TCP', now), null);
  const t = performance.now();
  parseLine('Jul 10 12:00:00' + ' '.repeat(8000) + '\u2028 kernel: RADAR-IN', now);
  assert.ok(performance.now() - t < 200);
  assert.equal(saneMark({ ktime: 1e9, headerTs: +now + 86400e3 }, +now), null);
  assert.throws(() => config.cleanSource({ prefix: 'X"; reboot; "' }), { field: 'prefix' });
  assert.throws(() => config.cleanDb({ ...base, ssl: 'no', host: 'otro' }), { field: 'password' });
  assert.equal(mergeExposure(null, parseExposure(Array.from({ length: 500 }, (_, i) => `tcp/${i + 1}`).join(' ')), now.toISOString()).ports.length, 64);
  assert.ok(!safeHop('http://example.com/') && !safeHop('https://192.168.1.1/') && safeHop('https://rdap.example.net/ip/1'));
});
test('la versión publicada tiene su entrada en el historial', () => {
  assert.equal(CHANGELOG[0].v, JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version);
});
