import test from 'node:test';
import assert from 'node:assert/strict';
process.env.ALLOWLIST = '198.51.100.7, 203.0.113.0/24,mal';
const { clean, placeNow, placeOf, badSeeds } = await import('../src/settings.js');
const { perEntry, isPeak } = await import('../src/jobs.js');
const { sharedFolder } = await import('../src/gate.js');
const { cleanDb } = await import('../src/config.js');
const { DEFAULTS, MAIN, mainEntry, gateEntry } = await import('../public/entries.js');

const list = [{ id: 'nas', name: 'NAS', software: 'npm', match: ['/entradas/x/*'] }, { id: 'casa', name: 'Casa', software: 'openwrt', match: [MAIN] }];
test('por entrada: cuál es la del router y cuál la del filtro', () => {
  assert.equal(mainEntry(list).id, 'casa');
  assert.equal(gateEntry(list).id, 'nas');
  assert.equal(mainEntry([list[0]]), null);
  assert.equal(gateEntry(DEFAULTS), null);
});
test('nunca bloquear: lo de .env solo es el principio', () => {
  assert.deepEqual(badSeeds, ['mal']);
  const nets = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16'];
  assert.deepEqual(clean('allow', {}).list.map((x) => x.value), ['198.51.100.7', '203.0.113.0/24', ...nets]); // instalación nueva: sin Tailscale
  assert.deepEqual(clean('allow', { list: ['192.0.2.1'] }).list.map((x) => x.value), ['198.51.100.7', '203.0.113.0/24', '192.0.2.1', ...nets, '100.64.0.0/10']); // de una versión anterior: con ella
  assert.deepEqual(clean('allow', { seeded: true, list: [{ value: '10.0.0.0/8', note: 'mía' }] }).list[0], { value: '10.0.0.0/8', note: 'mía' });
  assert.deepEqual(clean('allow', { seeded: true, nets: true, list: [] }).list, []); // todas se pueden quitar
  const saved = clean('allow', { seeded: true, nets: true, list: [{ value: '192.0.2.1', note: ' Trabajo\n' }, { value: '192.0.2.1', note: 'x' }, { value: '1.0.0.0/2' }, null, 5] });
  assert.deepEqual(saved, { seeded: true, nets: true, list: [{ value: '192.0.2.1', note: 'Trabajo' }] });
  assert.deepEqual(clean('allow', saved), saved);
});
test('ubicación: la de antes era la del router', () => {
  const old = clean('place', { lat: 40, lon: -3 });
  const home = { lat: 41, lon: 2, city: 'Barcelona' };
  assert.deepEqual(placeNow(old, list).own, { casa: { lat: 40, lon: -3 } });
  assert.deepEqual(placeOf('casa', old, list, home), { lat: 40, lon: -3 });
  assert.equal(placeOf('nas', old, list, home), null);
  assert.equal(placeOf('casa', clean('place', {}), list, home).city, 'Barcelona');
  assert.equal(placeOf('casa', clean('place', {}), list, { ip: '192.0.2.1', lat: null }), null);
});
test('ubicación: una para todas o una por entrada', () => {
  const one = clean('place', { mode: 'one', lat: 40, lon: -3, own: { nas: { lat: 1, lon: 1 }, 'X!': { lat: 1, lon: 1 }, casa: { lat: 95, lon: 1 } } });
  assert.deepEqual(one.own, { nas: { lat: 1, lon: 1 } });
  for (const id of ['casa', 'nas']) assert.deepEqual(placeOf(id, one, list, null), { lat: 40, lon: -3 });
  assert.equal(placeOf('nas', clean('place', { mode: 'one' }), list, { lat: 41, lon: 2 }).lat, 41);
  assert.deepEqual(placeOf('nas', { ...one, mode: 'each' }, list, null), { lat: 1, lon: 1 });
});
test('avisos: el estado anterior era de una sola entrada', () => {
  assert.deepEqual(perEntry(true, list[1]), { casa: true });
  assert.deepEqual(perEntry(false, list[1]), {});
  assert.deepEqual(perEntry({ nas: true }, list[1]), { nas: true });
  assert.equal(clean('alerts', {}).silent.entries, null);
  assert.deepEqual(clean('alerts', { silent: { entries: ['nas', 'nas', '<b>', 3] } }).silent.entries, ['nas']);
  assert.equal(isPeak({ last10: 12, day: 100, hours: 24, factor: 5, min: 10 }), true);
  assert.equal(isPeak({ last10: 9, day: 0, hours: 24, factor: 5, min: 10 }), false);
});
test('filtro: la carpeta compartida, según el sistema', () => {
  const m = '1 2 0:1 / / rw - overlay x\n3 1 0:9 /@syno/docker/npm/config/nginx/custom/radar/lista /puerta/lista rw - btrfs /dev/x rw';
  assert.equal(sharedFolder(m, '/puerta', '/opt/npm/config'), '/opt/npm/config/nginx/custom/radar');
  assert.equal(sharedFolder(m, '/puerta', '/otra'), '/@syno/docker/npm/config/nginx/custom/radar');
  assert.equal(sharedFolder('', '/puerta', '/otra'), null);
});
test('base de datos: solo se acepta un certificado, y solo con la conexión verificada', () => {
  const db = (o) => cleanDb({ host: 'otro.example', port: 5432, database: 'radar', user: 'radar', password: 'x', max: 6, ssl: 'verify', ...o });
  assert.equal(db({}).ca, '');
  assert.equal(db({ ssl: 'require', ca: 'lo que sea' }).ca, '');
  for (const ca of ['hola', '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----', '-----BEGIN PRIVATE KEY-----']) assert.throws(() => db({ ca }), { field: 'ca' });
});
