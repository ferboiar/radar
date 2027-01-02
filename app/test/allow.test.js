import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, alive, askName, merge, lookUp, targets, nameOf } from '../src/allow.js';
import { clean } from '../src/settings.js';
import { refuseBlock } from '../src/net.js';
import { group, titleOf } from '../public/history.js';

const NOW = Date.parse('2027-01-02T10:00:00Z');
const DAY = 86400e3;
const fails = (code) => async () => { throw Object.assign(new Error(code), { code }); };

test('nunca bloquear: el campo reconoce IP, rango y nombre', () => {
  const value = (v) => parse({ value: v }).item?.value;
  assert.equal(value(' 203.0.113.7 '), '203.0.113.7');
  assert.equal(value('203.0.113.9/24'), '203.0.113.0/24');
  assert.equal(value('Casa.Ejemplo.net.'), 'casa.ejemplo.net');
  for (const v of ['', 'casa', '999.1.1.1', '203.0.113.0/33', '2001:db8::1', 'a b.net', '*.ejemplo.net', null, 5]) assert.ok(parse({ value: v }).error, String(v));
  assert.match(parse({ value: '10.0.0.0/7' }).error, /demasiado amplio/);
});
test('nunca bloquear: hasta cuándo', () => {
  const until = (body, old) => parse({ value: '203.0.113.7', ...body }, old, NOW).item?.until;
  const old = { value: '203.0.113.7', note: '', until: '2027-01-05T00:00:00.000Z' };
  assert.equal(until({}), undefined);
  assert.equal(until({ for: '7d' }), new Date(NOW + 7 * DAY).toISOString());
  assert.equal(until({}, old), old.until, 'editar la nota no cambia la caducidad');
  assert.equal(until({ for: 'always' }, old), undefined);
  assert.equal(until({ for: 'until', until: old.until }), old.until);
  for (const body of [{ for: '2d' }, { for: 'until' }, { for: 'until', until: new Date(NOW).toISOString() }]) assert.equal(parse({ value: '203.0.113.7', ...body }, null, NOW).field, 'for');
  assert.equal(alive({ until: new Date(NOW + 1).toISOString() }, NOW), true);
  assert.equal(alive({ until: new Date(NOW).toISOString() }, NOW), false, 'justo en el límite ya no vale');
  assert.equal(alive({}, NOW), true);
});
test('nunca bloquear: lo guardado antes sigue igual, y lo nuevo va y vuelve', () => {
  const saved = { seeded: true, nets: true, list: [{ value: '192.0.2.1', note: 'Trabajo' }, { value: 'casa.ejemplo.net', note: '', until: '2027-01-05T00:00:00.000Z' }] };
  assert.deepEqual(clean('allow', saved), saved);
  assert.deepEqual(clean('allow', { ...saved, list: [{ value: '192.0.2.1', until: 'ayer' }, { value: 'x' }] }).list, [{ value: '192.0.2.1', note: '' }]);
});
test('nunca bloquear: de un nombre, solo unas pocas direcciones de Internet', async () => {
  assert.deepEqual(await askName('x', async () => ['203.0.113.9', '192.168.1.1', '203.0.113.4', '203.0.113.9']), ['203.0.113.4', '203.0.113.9']);
  await assert.rejects(askName('x', async () => ['192.168.1.1', '127.0.0.1']), /ninguna dirección de Internet/);
  await assert.rejects(askName('x', async () => [1, 2, 3, 4, 5].map((n) => `203.0.113.${n}`)), /5 direcciones/);
  await assert.rejects(askName('x', fails('ENOTFOUND')), /no existe/);
  await assert.rejects(askName('x', fails('ETIMEOUT')), /no responde/);
});
test('nunca bloquear: un fallo del DNS no quita la protección, y un cambio de IP sí', async () => {
  const first = merge(undefined, { ips: ['203.0.113.4'] }, 't1');
  assert.deepEqual(merge(first, { error: 'x' }, 't2'), { ips: ['203.0.113.4'], at: 't1', error: 'x' });
  assert.deepEqual(merge(first, { ips: ['203.0.113.5'] }, 't2').ips, ['203.0.113.5']);
  const found = await lookUp(Array.from({ length: 25 }, (_, i) => `n${i}.net`), async (n) => { if (n === 'n3.net') throw new Error('mal'); return [n]; });
  assert.equal(Object.keys(found).length, 25);
  assert.deepEqual(found['n3.net'], { error: 'mal' });
});
test('nunca bloquear: el aviso dice qué nombre protege la IP', () => {
  const view = [{ value: '192.0.2.0/24' }, { value: 'casa.ejemplo.net', ips: ['203.0.113.4'] }, { value: 'otra.ejemplo.net', ips: [] }];
  assert.deepEqual(targets(view), ['192.0.2.0/24', '203.0.113.4']);
  assert.match(refuseBlock('203.0.113.4', targets(view), nameOf(view)), /protegida por casa\.ejemplo\.net\.$/);
  assert.match(refuseBlock('192.0.2.5', targets(view), nameOf(view)), /que está protegida\.$/);
});
test('historial: lo que caduca y lo que cambia de IP va cada uno en su línea', () => {
  const row = (action, target) => ({ ts: '2027-01-02T10:00:00Z', actor: 'automático', action, target, reason: 'r' });
  const [{ entries }] = group([row('caducar', '203.0.113.7'), row('caducar', '203.0.113.8'), row('proteger', 'casa.ejemplo.net'), row('bloquear', '203.0.113.1'), row('bloquear', '203.0.113.2')], () => 'hoy');
  assert.deepEqual(entries.map((e) => [e.action, e.n]), [['caducar', 1], ['caducar', 1], ['proteger', 1], ['bloquear', 2]]);
  assert.equal(titleOf('caducar', '203.0.113.7'), '203.0.113.7 ya se puede bloquear');
});
