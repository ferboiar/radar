import test from 'node:test';
import assert from 'node:assert/strict';
import { parseLine, parseHeader, parseStatus, isNew, Dedup } from '../src/parse.js';
import { refuseBlock, isPrivate, parseTarget, formatTarget } from '../src/net.js';

const now = new Date(2026, 11, 26, 21, 0, 0);
const line = (t, k, extra = 'PROTO=TCP SPT=51000 DPT=22 WINDOW=1024 SYN') =>
  `<7>Dec 26 ${t} GL-MT6000 kernel: [${k}] RADAR-IN IN=pppoe-wan OUT= MAC= SRC=203.0.113.9 DST=198.51.100.2 LEN=44 TTL=240 ID=1 ${extra}`;

test('interpreta una línea TCP', () => {
  const e = parseLine(line('20:59:58', ' 6345.123456'), now);
  assert.equal(e.src, '203.0.113.9');
  assert.equal(e.proto, 'TCP');
  assert.equal(e.dport, 22);
  assert.equal(e.sport, 51000);
  assert.equal(e.ktime, 6345.123456);
  assert.equal(e.ts.getTime(), new Date(2026, 11, 26, 20, 59, 58).getTime());
});

test('ICMP no tiene puerto y se ignora el paquete incrustado', () => {
  const e = parseLine(line('20:59:58', '1.0', 'PROTO=ICMP TYPE=3 CODE=3 [SRC=198.51.100.2 DST=203.0.113.9 PROTO=UDP SPT=53 DPT=4444 ]'), now);
  assert.equal(e.proto, 'ICMP');
  assert.equal(e.dport, 0);
});

test('ignora líneas ajenas y corruptas', () => {
  assert.equal(parseLine('<30>Dec 26 20:00:00 GL-MT6000 dnsmasq[1]: hola', now), null);
  assert.equal(parseLine('RADAR-IN SRC=1.2.3.4 PROTO=TCP', now), null);
  assert.equal(parseLine(line('20:59:58', '1.0', 'PROTO=TCP SPT=1 DPT=99999'), now).dport, 0);
});

test('un reloj sin sincronizar usa la hora de llegada', () => {
  const e = parseLine(line('20:59:58', '1.0').replace('Dec 26', 'Nov 27'), now);
  assert.equal(e.ts, now);
});

test('en enero, diciembre es del año anterior', () => {
  const jan = new Date(2027, 0, 1, 0, 0, 5);
  const e = parseLine(line('23:59:59', '1.0').replace('Dec 26', 'Dec 31'), jan);
  assert.equal(e.ts.getFullYear(), 2026);
});

test('descarta el búfer reenviado y acepta un reinicio del router', () => {
  const mark = { ktime: 1000, headerTs: now.getTime() };
  assert.equal(isNew({ ktime: 1000, headerTs: now.getTime() }, mark), false);
  assert.equal(isNew({ ktime: 900, headerTs: now.getTime() - 5000 }, mark), false);
  assert.equal(isNew({ ktime: 1001, headerTs: now.getTime() }, mark), true);
  assert.equal(isNew({ ktime: 30, headerTs: now.getTime() + 60000 }, mark), true);
  // Cambio de hora de octubre: la cabecera retrocede, el kernel no.
  assert.equal(isNew({ ktime: 1001, headerTs: now.getTime() - 3600e3 }, mark), true);
});

test('las repeticiones de un SYN cuentan una vez', () => {
  const d = new Dedup(60e3);
  const ev = (s, sport = 1) => ({ src: '203.0.113.9', proto: 'TCP', sport, dport: 22, ts: new Date(now.getTime() + s * 1000) });
  assert.equal(d.isRepeat(ev(0)), false);
  assert.equal(d.isRepeat(ev(3)), true);
  assert.equal(d.isRepeat(ev(3, 2)), false);
  assert.equal(d.isRepeat(ev(61)), false);
});

test('protege redes propias al bloquear', () => {
  const own = ['198.51.100.142', '192.0.2.67', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10'];
  assert.equal(refuseBlock('203.0.113.9', own), null);
  assert.equal(refuseBlock('203.0.113.0/24', own), null);
  for (const bad of ['10.0.5.2', '192.168.1.10', '100.64.10.20', '198.51.100.142', '198.51.100.0/24', '198.51.0.0/16', '8.0.0.0/8', 'hola', '1.2.3.4/33', '1.2.3.999', '0.0.0.0/0', ''])
    assert.ok(refuseBlock(bad, own), `debería rechazar ${bad}`);
  // Las redes privadas se protegen por estar en la lista: quien las quita, puede bloquearlas. Las que no son de nadie, nunca.
  assert.equal(refuseBlock('10.0.5.2', []), null);
  for (const bad of ['127.0.0.1', '169.254.1.1', '224.0.0.1', '0.0.0.0']) assert.ok(refuseBlock(bad, []), bad);
});

test('normaliza rangos', () => {
  assert.equal(formatTarget(parseTarget('203.0.113.77/24')), '203.0.113.0/24');
  assert.equal(formatTarget(parseTarget('203.0.113.77')), '203.0.113.77');
  assert.equal(isPrivate('10.1.1.1'), true);
  assert.equal(isPrivate('8.8.8.8'), false);
});

test('lee el parte del router y descarta los antiguos o falsos', () => {
  const st = (l) => parseStatus(parseHeader(l, now), now);
  const l = '<13>Dec 26 20:59:00 GL-MT6000 radar: estado bouncer=1 regla=0 lista=12';
  assert.deepEqual(st(l), { at: new Date(2026, 11, 26, 20, 59).toISOString(), bouncer: true, rule: false, count: 12 });
  assert.equal(st(l.replace('20:59', '20:30')), null);
  assert.equal(st('<13>Dec 26 20:59:00 GL-MT6000 otro: radar: estado bouncer=1 regla=1 lista=1'), null);
});

test('una IP ya bloqueada se sigue contando', () => {
  const e = parseLine(line('20:59:58', '1.0').replace('RADAR-IN ', 'RADAR-IN BLOCK '), now);
  assert.equal(e.src, '203.0.113.9');
  assert.equal(e.dport, 22);
});