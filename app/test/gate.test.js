import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { compile, pack, judge, file, files } from '../src/gate.js';
import { ipNumber } from '../src/net.js';
import { clean } from '../src/settings.js';
import { readings } from '../src/crowdsec.js';

test('puerta: junta IP, rangos y zonas, y nunca lo protegido', () => {
  const r = compile([{ value: '203.0.113.5' }, { value: '198.51.100.0/24' }, { value: '2001:db8::1' }, { value: '192.168.1.10' }],
    [{ ranges: [ipNumber('203.0.113.6'), ipNumber('203.0.113.9')] }], ['198.51.100.128/25', '192.168.0.0/16']);
  assert.deepEqual(r, ['198.51.100.0', '198.51.100.127', '203.0.113.5', '203.0.113.9'].map(ipNumber));
  assert.deepEqual(compile([], [], []), []);
});
test('puerta: formato de la lista', () => {
  const ranges = [ipNumber('1.2.3.4'), ipNumber('1.2.3.9'), ipNumber('223.255.255.0'), ipNumber('223.255.255.255')];
  const p = pack(ranges);
  const at = p.data.indexOf(10);
  const [magic, n, crc, version] = p.data.subarray(0, at).toString().split(' ');
  const body = p.data.subarray(at + 1);
  assert.deepEqual([magic, n, version, p.count], ['RADAR1', '2', p.version, 2]);
  assert.equal(zlib.crc32(body), +crc);
  assert.deepEqual(ranges.map((_, i) => body.readUInt32LE(i * 4)), ranges);
  assert.notEqual(pack([]).version, p.version);
  assert.match(pack([]).data.toString(), /^RADAR1 0 0 [0-9a-f]{12}\n$/);
});
test('puerta: solo está aplicada si el proxy confirma esa versión hace poco', () => {
  const now = Date.now();
  const s = { version: 'abc', count: 3, cuts: 7, at: Math.floor(now / 1000), error: null };
  assert.equal(judge({ version: 'abc' }, s, now).ok, true);
  assert.equal(judge({ version: 'otra' }, s, now).ok, false);
  assert.equal(judge(null, s, now).ok, false);
  assert.equal(judge({ version: 'abc' }, { ...s, at: s.at - 300 }, now).ok, false);
  for (const bad of [null, {}, { at: 'x' }]) assert.deepEqual([judge({ version: 'abc' }, bad, now).ok, judge({ version: 'abc' }, bad, now).at], [false, null]);
});
test('puerta: los ficheros llevan los puertos elegidos', async () => {
  const text = await file('stream.conf', { early: true, port: 4444, inner: 4443 });
  assert.match(text, /listen 4444;/);
  assert.match(text, /pass 127\.0\.0\.1:4443;/);
  const plain = clean('gate');
  assert.deepEqual(files(plain), ['radar-puerta.lua', 'http_top.conf']);
  for (const f of files(plain)) assert.doesNotMatch(await file(f, plain), /listen|\b444[34]\b/, 'sin tocar puertos');
  assert.match(await file('http_top.conf', plain), /vigilar\(true\)/);
  assert.match(await file('http_top.conf', { ...plain, early: true }), /vigilar\(false\)/);
  await assert.rejects(file('stream.conf', plain));
  await assert.rejects(file('../src/web.js', { port: 4443, inner: 4444 }));
});
test('puerta: ajustes que acaban en órdenes de consola', () => {
  const base = { on: true, folder: '', container: 'nginx-pm', early: false, port: 4443, inner: 4444 };
  assert.deepEqual(clean('gate'), base);
  assert.deepEqual(clean('gate', { on: false, folder: '/opt/npm/', container: 'npm', early: true, port: '5443', inner: '5444' }), { on: false, folder: '/opt/npm', container: 'npm', early: true, port: 5443, inner: 5444 });
  for (const folder of ['relativa', '/a b', '/a;reboot', '/a/$(x)', '/a/../b', '/a\n/b', 5, '/']) assert.equal(clean('gate', { folder }).folder, '', String(folder));
  for (const container of ['-x', 'a b', 'a;b', '']) assert.equal(clean('gate', { container }).container, 'nginx-pm');
  for (const [port, inner] of [[4443, 4443], [80, 4444], [4443, 70000], ['x', 1]]) assert.equal(clean('gate', { port, inner }).inner, 4444);
});
test('registros: líneas leídas y sin interpretar', () => {
  const r = readings(`# HELP x
cs_filesource_hits_total{acquis_type="syslog",datasource_type="file",source="/logs/router.log"} 1.5e+06
cs_filesource_hits_total{acquis_type="nginx-proxy-manager",datasource_type="file",source="/e/a_access.log"} 12
cs_parser_hits_ko_total{acquis_type="nginx-proxy-manager",source="/e/a_access.log",type="file"} 1
cs_parser_hits_ko_total{acquis_type="x",source="/e/sin-leer.log",type="file"} 1
cs_node_hits_total{source="/e/a_access.log"} 99`);
  assert.deepEqual(r, [{ source: '/logs/router.log', read: 1500000, bad: 0 }, { source: '/e/a_access.log', read: 12, bad: 1 }]);
  assert.deepEqual(readings(''), []);
});
