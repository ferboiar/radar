import test from 'node:test';
import assert from 'node:assert/strict';
import { askOutside, askName, merge } from '../src/publicip.js';
import { usableIp } from '../src/net.js';
import { follow } from '../src/containers.js';
import { startedAt } from '../src/crowdsec.js';
import { cleanEntries, ipOf, MAIN } from '../public/entries.js';

const reply = (texts) => { let i = 0; return async () => { const t = texts[i++]; if (t == null) throw new Error('sin red'); return { ok: true, text: async () => t }; }; };
test('IP pública: tienen que coincidir dos servicios', async () => {
  assert.deepEqual(await askOutside(reply(['fl=1\nip=203.0.113.4\nts=1', '203.0.113.4\n', null])), ['203.0.113.4']);
  assert.deepEqual(await askOutside(reply(['ip=198.51.100.9', '203.0.113.4', '203.0.113.4'])), ['203.0.113.4']);
  await assert.rejects(askOutside(reply(['ip=198.51.100.9', '203.0.113.4', null])), /no coinciden/);
  await assert.rejects(askOutside(reply([null, null, null])), /no hay respuesta/);
  await assert.rejects(askOutside(reply(['ip=10.0.0.1', '10.0.0.1', '<html>'])), /no hay respuesta/); // un portal cautivo no engaña
});
test('IP pública: de un dominio, solo las que son de Internet', async () => {
  assert.deepEqual(await askName('casa.example', async () => ['192.168.1.1', '203.0.113.4']), ['203.0.113.4']);
  assert.deepEqual(await askName('casa.example', async () => ['203.0.113.9', '203.0.113.4']), await askName('casa.example', async () => ['203.0.113.4', '203.0.113.9']), 'el orden no cuenta');
  await assert.rejects(askName('casa.example', async () => { throw new Error('ENOTFOUND'); }));
  for (const v of ['100.64.1.1', '203.0.113.0/24', '', null]) assert.equal(usableIp(v), null);
});
test('IP pública: un fallo no olvida la última, cambiar la forma de mirarla sí', () => {
  const [a, b] = [{ how: 'here', name: '' }, { how: 'name', name: 'casa.example' }];
  const first = merge(undefined, a, ['203.0.113.4'], null, 't1');
  assert.equal(merge(first, a, ['203.0.113.4'], null, 't2').since, 't1');
  assert.equal(merge(first, a, ['203.0.113.5'], null, 't2').since, 't2');
  assert.deepEqual(merge(first, a, null, 'x', null), { ...first, error: 'x' });
  assert.deepEqual(merge(first, b, null, 'x', null).ips, []);
});
test('entradas: icono, notas y de dónde sale su IP pública', () => {
  const list = cleanEntries([
    { id: 'casa', name: 'Casa', software: 'iptables', match: [MAIN] },
    { id: 'nas', name: 'NAS', software: 'npm', match: ['/x/*'], icon: 'server', notes: ' a\nb\u0000 ' },
    { id: 'c', name: 'C', software: 'npm', match: ['/c/*'], icon: 'constructor', ip: { how: 'name', name: 'Casa.Example.com' } },
    { id: 'd', name: 'D', software: 'other', ip: { how: 'name', name: '10.0.0.1' }, icon: 'none' },
    { id: 'e', name: 'E', software: 'other', ip: { how: 'logs' } },
  ]);
  assert.deepEqual(list.map((e) => e.icon), ['square', 'server', 'circle', 'none', 'diamond']);
  assert.equal(list[1].notes, 'a\nb');
  assert.deepEqual(list.map((e) => ipOf(e, list).how), ['logs', 'here', 'name', 'no', 'no']);
  assert.equal(ipOf(list[2], list).name, 'casa.example.com');
  assert.deepEqual(cleanEntries(list), list);
});
test('contenedores: desde cuándo responde el que no lo dice', () => {
  const t = Date.parse('2026-12-29T10:00:00Z');
  const a = follow(null, true, t);
  assert.equal(follow(a, true, t + 60e3).since, a.since);
  assert.notEqual(follow(a, true, t + 10 * 60e3).since, a.since);
  assert.equal(follow(a, false, t), null);
});
test('contenedores: sin métricas, CrowdSec no responde', async () => assert.equal(await startedAt(), null));
