import test from 'node:test';
import assert from 'node:assert/strict';
import { search, confirmed, holds } from '../public/blocklist.js';
import { parseTarget, protectedRanges, subtract } from '../src/net.js';

process.env.CROWDSEC_LOGIN = process.env.CROWDSEC_PASSWORD = 'x';
const cs = await import('../src/crowdsec.js');
const zones = await import('../src/zones.js');

const alert = (duration, scenario, value = '203.0.113.9') => ({ created_at: '2026-12-28T10:00:00Z', decisions: [{ value, scope: 'Ip', type: 'ban', duration, scenario }] });
async function active(alerts) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => ({ ok: true, status: 200, json: async () => (url.includes('login') ? { token: 't', expire: new Date(Date.now() + 36e5) } : alerts) });
  try {
    return await cs.activeBlocks();
  } finally {
    globalThis.fetch = real;
  }
}
test('bloqueos: de varios sobre la misma IP vale el que más dura, en cualquier orden', async () => {
  const two = [alert('719h59m58s', 'nuevo'), alert('1h50m0s', 'viejo')];
  for (const list of [two, [...two].reverse()]) assert.deepEqual((await active(list)).map((b) => b.reason), ['nuevo']);
  assert.equal((await active([alert('-3s', 'caducado')])).length, 0);
  assert.equal(cs.seconds('1h2m3.5s'), 3723.5);
  assert.ok(cs.seconds('900ms') < 1);
});
test('bloqueos: lo protegido no cae con su país', () => {
  const t = parseTarget('203.0.113.0/24');
  const ranges = [t.start, t.end];
  const z = { ranges, cut: subtract(ranges, protectedRanges(['203.0.113.9'])) };
  assert.equal(zones.find('203.0.113.9', [z]), null);
  assert.equal(zones.find('203.0.113.10', [z]), z);
});
const rows = [
  { value: '203.0.113.0/24', text: '203.0.113.0/24 Prueba' }, { value: '198.51.100.7', text: '198.51.100.7 Automático: 2 detecciones' },
  { value: 'IR', zone: 'cc', text: 'Irán país' }, { value: 'ipsum', zone: 'list', text: 'IPsum lista pública' },
];
test('bloqueos: buscar', () => {
  const found = (...a) => search(rows, ...a).map((r) => r.value);
  assert.equal(found('').length, 4);
  assert.deepEqual(found('203.0.113.77'), ['203.0.113.0/24']); // la red que contiene esa IP
  assert.deepEqual(found('203.0.114.77'), []);
  assert.deepEqual(found('198.51'), ['198.51.100.7']);
  assert.deepEqual(found('automatico'), ['198.51.100.7']);
  assert.deepEqual(found('iran'), ['IR']);
  assert.deepEqual(found('', 'cc'), ['IR']);
  assert.deepEqual([found('', 'list'), found('lista publica')], [['ipsum'], ['ipsum']]);
  assert.equal(found('', 'ip').length, 2);
  assert.ok(holds('198.51.100.7', '198.51.100.7') && !holds('198.51.100.7', '198.51.100.70') && !holds('203.0.113.0/24', 'x'));
});
test('bloqueos: solo se dan por confirmados los que caben en la cuenta del router', () => {
  const at = '2026-12-28T12:00:00Z';
  const old = { created: '2026-12-28T10:00:00Z' };
  const now = { created: '2026-12-28T11:59:50Z' };
  assert.deepEqual(confirmed([old, old], { at, count: 2 }), { missing: 0, fresh: 0 });
  assert.deepEqual(confirmed([old, old], { at, count: 0 }), { missing: 2, fresh: 0 });
  assert.deepEqual(confirmed([old, now], { at, count: 1 }), { missing: 0, fresh: 1 });
  assert.deepEqual(confirmed([old], { at, count: 9 }), { missing: 0, fresh: 0 });
  assert.deepEqual(confirmed([old], null), { missing: 0, fresh: 1 });
});
const { group, reasonText, parse, UNDONE } = await import('../public/history.js');
test('historial: lo hecho de una vez es una línea, y lo automático, una por día', () => {
  const day = (t) => t.slice(0, 10);
  const a = (ts, actor, action, target, more = {}) => ({ ts, actor, action, target, duration: '30d', reason: null, items: null, ...more });
  const d = group([
    a('2027-01-01T18:41:52Z', 'automático', 'bloquear', '198.51.100.7'), a('2027-01-01T10:01:07Z', 'admin', 'desbloquear', 'país:RO', { duration: null }),
    a('2027-01-01T10:00:47Z', 'admin', 'bloquear', 'varios:229 países'), a('2027-01-01T00:58:16Z', 'admin', 'bloquear', 'varios:2 países', { items: ['RU', 'CN'] }),
    a('2027-01-01T00:56:57Z', 'admin', 'bloquear', '203.0.113.1'), a('2027-01-01T00:56:57Z', 'admin', 'bloquear', '203.0.113.2'), a('2027-01-01T00:20:00Z', 'admin', 'bloquear', '203.0.113.3'),
    a('2027-01-01T00:10:00Z', 'automático', 'bloquear', '198.51.100.8'), a('2026-12-31T23:12:49Z', 'automático', 'bloquear', '198.51.100.9'),
  ], day);
  assert.deepEqual(d.map((x) => x.entries.length), [6, 1]);
  const [auto, free, many, known, two, one] = d[0].entries;
  assert.deepEqual([auto.n, auto.keys, auto.first], [2, ['198.51.100.7', '198.51.100.8'], '2027-01-01T00:10:00Z']);
  assert.deepEqual([free.kind, free.keys], ['cc', ['RO']]);
  assert.deepEqual([many.n, many.keys], [229, null]); // entonces no se guardaba cuáles
  assert.deepEqual([known.n, known.keys], [2, ['RU', 'CN']]);
  assert.deepEqual([two.n, one.n], [2, 1]);
  assert.equal(parse({ target: 'lista:FireHOL, nivel 1' }).keys[0], 'FireHOL, nivel 1');
});
test('historial: los motivos automáticos se dicen con palabras', () => {
  assert.equal(reasonText('Automático, 2.ª vez: 3 detecciones (puerto-sensible)'), 'Automático, 2.ª vez, 3 detecciones: puerto sensible');
  assert.equal(reasonText('Automático: 16 detecciones (puerto-sensible, escaneo-lento)'), 'Automático, 16 detecciones: puerto sensible y escaneo lento');
  assert.equal(reasonText('Lo que sea (x)'), 'Lo que sea (x)');
  assert.equal(reasonText(null), '');
});
test('historial: lo deshecho es una sola acción aunque a cada IP le quedase un tiempo distinto', () => {
  const at = (s) => new Date(Date.UTC(2027, 0, 1, 12, 0, s)).toISOString();
  const row = (ts, target, duration, reason) => ({ ts, actor: 'admin', action: 'bloquear', target, duration, reason });
  const day = () => 'hoy';
  const [{ entries }] = group([row(at(9), '203.0.113.1', '5h', UNDONE), row(at(9), '203.0.113.2', '700h', UNDONE), row(at(1), '203.0.113.3', '24h', 'Mío')], day);
  assert.deepEqual(entries.map((e) => [e.n, e.duration]), [[2, null], [1, '24h']]);
});
