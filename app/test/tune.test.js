import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanRules, cleanKeep, cleanLogs, order, baseOf, foldersOf, RULES } from '../src/tune.js';
import { DEFAULTS } from '../public/entries.js';

const RAW = {
  rules: [
    { name: 'radar/escaneo-lento', capacity: 8, leakspeed: '30m', filter: "evt.Parsed.src_port not in ['443','53']" },
    { name: 'radar/insistencia-puerto', capacity: 15, leakspeed: '1h30m' },
    { name: 'radar/puerto-sensible', capacity: 4, leakspeed: '30m', filter: "a == 'b' && evt.Parsed.dst_port in ['22','3389']" },
  ],
  keep: { max_items: 50000, max_age: '400d' },
  logs: [{ file: 'nginx-pm.yaml', type: 'nginx-proxy-manager', files: ['/entradas/nginx-pm/*_access.log'] }],
};
const good = { lento: { capacity: 8, leak: 30 }, insistencia: { capacity: '15', leak: ' 5 ' }, sensible: { capacity: 4, leak: 30, ports: '3389, 22 22;23' } };
const field = (fn) => { try { fn(); } catch (e) { return e.field; } return null; };

test('los límites que llegan de la página se comprueban uno a uno', () => {
  assert.deepEqual(cleanRules(good), { lento: { capacity: 8, leak: 30 }, insistencia: { capacity: 15, leak: 5 }, sensible: { capacity: 4, leak: 30, ports: [22, 23, 3389] } });
  const bad = (id, change) => field(() => cleanRules({ ...good, [id]: { ...good[id], ...change } }));
  assert.equal(bad('lento', { capacity: 0 }), 'lento-capacity');
  assert.equal(bad('lento', { capacity: '8; rm' }), 'lento-capacity');
  assert.equal(bad('insistencia', { leak: 1441 }), 'insistencia-leak');
  assert.equal(bad('insistencia', { leak: 2.5 }), 'insistencia-leak');
  assert.equal(bad('sensible', { ports: '22, ssh' }), 'sensible-ports');
  assert.equal(bad('sensible', { ports: '70000' }), 'sensible-ports');
  assert.equal(bad('sensible', { ports: '' }), 'sensible-ports');
  assert.equal(field(() => cleanRules(null)), 'lento-capacity');
  assert.equal(field(() => cleanKeep({ days: 0, items: 5000 })), 'keep');
});
test('de una carpeta solo se pueden pedir ficheros de dentro', () => {
  const npm = { software: 'npm' };
  assert.deepEqual(cleanLogs({ folder: 'nginx-pm', files: '*_access.log\n\n*_access.log\nsitio/*.log' }, npm), { folder: 'nginx-pm', files: ['*_access.log', 'sitio/*.log'] });
  for (const files of ['../x', '/etc/passwd', 'a b.log', '..', 'a/../b', 'a/b/c', '$(id)']) assert.equal(field(() => cleanLogs({ folder: 'x', files }, npm)), 'files', files);
  for (const folder of ['..', '.oculta', 'a/b', '', null, 'a b']) assert.equal(field(() => cleanLogs({ folder, files: '*.log' }, npm)), 'folder', String(folder));
  assert.equal(field(() => cleanLogs({ folder: 'x', files: '*.log' }, { software: 'other' })), 'files');
  assert.deepEqual(cleanLogs({ on: false, folder: 'x', files: 'da igual' }, npm), { folder: 'x', files: [] });
});
test('la orden solo lleva lo elegido, y nada de la entrada del colector', () => {
  const list = [...DEFAULTS, { id: 'nas', software: 'npm', match: ['/entradas/nginx-pm/*'] }, { id: 'web', software: 'traefik', match: ['/entradas/t/*'] }];
  assert.deepEqual(order({ rules: null, keep: null, logs: {} }, list), {});
  const logs = { nas: { folder: 'nginx-pm', files: [] }, web: { folder: 't', files: ['*.log'] }, router: { folder: 'r', files: ['*'] }, borrada: { folder: 'z', files: ['*'] } };
  assert.deepEqual(order({ rules: cleanRules(good), keep: { days: 90, items: 10000 }, logs }, list), {
    rules: { [RULES.lento]: { capacity: 8, leak: 30 }, [RULES.insistencia]: { capacity: 15, leak: 5 }, [RULES.sensible]: { capacity: 4, leak: 30, ports: [22, 23, 3389] } },
    keep: { days: 90, items: 10000 },
    logs: [{ name: 'nginx-pm', type: 'nginx-proxy-manager', files: [] }, { name: 't', type: 'traefik', files: ['*.log'] }],
    collections: ['crowdsecurity/traefik'],
  });
});
test('lee los valores de los ficheros con los que se instaló', () => {
  const b = baseOf(RAW);
  assert.deepEqual(b.rules, { lento: { capacity: 8, leak: 30 }, insistencia: { capacity: 15, leak: 90 }, sensible: { capacity: 4, leak: 30, ports: [22, 3389] } });
  assert.deepEqual(b.keep, { days: 400, items: 50000 });
  assert.equal(b.logs[0].name, 'nginx-pm');
  assert.equal(baseOf({ keep: { max_age: '168h' } }).keep.days, 7);
  assert.deepEqual(baseOf(null).rules, {});
  assert.deepEqual(foldersOf(['d b', 'f b/x.log', 'f b/sub/y.log', 'd a', 'f ../z', 'basura', 'd c d']), [{ name: 'a', count: 0, files: [] }, { name: 'b', count: 2, files: ['sub/y.log', 'x.log'] }]);
});
