import test from 'node:test';
import assert from 'node:assert/strict';
import { ports, row } from '../src/detections.js';
import { isDetection } from '../src/crowdsec.js';

test('detecciones: puertos de la alerta, sin repetir ni basura', () => {
  assert.deepEqual(ports([{ key: 'dst_port', value: '["tcp:22","tcp:23","tcp:22","tcp:99999","x"]' }, { key: 'otro', value: '["tcp:1"]' }]), [22, 23]);
  for (const m of [null, undefined, {}, [{ key: 'dst_port', value: 'roto' }], [null]]) assert.deepEqual(ports(m), []);
});
test('detecciones: solo IP sueltas con fecha', () => {
  const a = { id: 7, created: '2026-12-27T10:00:00Z', value: '203.0.113.9', scenario: 'radar/escaneo-lento', events: 9, ports: [22] };
  assert.equal(row(a).ip, '203.0.113.9');
  for (const bad of [{ value: '203.0.113.0/24' }, { value: undefined }, { id: undefined }, { created: null }]) assert.equal(row({ ...a, ...bad }), null);
});
test('detecciones: los bloqueos de Radar no cuentan como detección', () => {
  assert.ok(isDetection({ scenario: 'radar/escaneo-lento', kind: 'crowdsec' }));
  assert.ok(isDetection({ scenario: 'LePresidente/adguardhome-bf', kind: 'crowdsec' }), 'de cualquier autor del catálogo');
  assert.ok(isDetection({ scenario: 'crowdsecurity/ssh-bf' }), 'versiones de CrowdSec sin «kind»');
  assert.ok(!isDetection({ scenario: 'Bloqueo manual desde Radar', kind: '' }));
});
