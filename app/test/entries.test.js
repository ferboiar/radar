import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanEntries, matches, entryOf, DEFAULTS, UNKNOWN, MAIN } from '../public/entries.js';
import { origin } from '../src/crowdsec.js';

test('entradas: sin configurar hay una, la del registro del colector', () => {
  for (const v of [undefined, null, [], [{}], [{ id: 'X!', name: 'a' }]]) assert.deepEqual(cleanEntries(v), DEFAULTS);
  assert.equal(entryOf(MAIN, DEFAULTS).id, 'router');
  for (const s of ['/otro.log', '', null]) assert.equal(entryOf(s, DEFAULTS), UNKNOWN);
});
test('entradas: el asterisco', () => {
  for (const [p, t, ok] of [['/a/*_access.log', '/a/x_access.log', true], ['/a/*_access.log', '/a/x_error.log', false], ['*', 'x', true], ['/a*b*c', '/aXbYc', true], ['/a*b*c', '/aXcYb', false], ['ab*ba', 'aba', false], ['/a.log', '/aXlog', false], ['a**b', 'ab', true]]) assert.equal(matches(p, t), ok, `${p} ${t}`);
  const t = Date.now();
  matches('a*'.repeat(100) + 'b', 'a'.repeat(5000));
  assert.ok(Date.now() - t < 200, 'no se atasca');
});
test('entradas: se descarta lo que no vale', () => {
  const [e, ...rest] = cleanEntries([{ id: 'nas', name: ' NAS\n ', software: 'constructor', color: 9, match: ['/a', '/a', 5, ''], guard: 1 }, { id: 'nas', name: 'Repetida' }]);
  assert.deepEqual(e, { id: 'nas', name: 'NAS', network: '', software: 'other', color: 1, match: ['/a'], guard: true, icon: 'diamond', notes: '', ip: { how: null, name: '' } });
  assert.equal(rest.length, 0);
});
test('entradas: de dónde salió la alerta y qué buscaba', () => {
  const ev = (o) => ({ meta: Object.entries(o).map(([key, value]) => ({ key, value })) });
  const a = { machine_id: 'localhost', source: { cn: 'NL', as_number: '64500', as_name: 'Ejemplo' }, events: [ev({ datasource_path: '/entradas/npm/x_access.log', target_fqdn: 'web.example', http_path: '/.env' }), ev({ datasource_path: '/entradas/npm/x_access.log', http_path: '/.git\u0000' })] };
  assert.deepEqual(origin(a), { source: '/entradas/npm/x_access.log', targets: ['web.example/.env', '/.git'], cc: 'NL', asn: 64500, org: 'Ejemplo', lat: null, lon: null });
  for (const [la, lo, ok] of [[52.3, 4.9, true], [0, 0, false], [99, 4, false], ['x', 1, false]]) assert.equal(origin({ source: { latitude: la, longitude: lo } }).lat !== null, ok);
  assert.equal(origin({ ...a, machine_id: 'vps' }).source, 'vps:/entradas/npm/x_access.log');
  assert.deepEqual(origin({}), { source: null, targets: [], cc: null, asn: null, org: null, lat: null, lon: null });
});
