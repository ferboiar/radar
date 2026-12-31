import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { step } from '../src/jobs.js';
import { clean } from '../src/settings.js';
import { asnOf } from '../src/entryview.js';
import { ZONE, BASE, setZone, usable } from '../src/zone.js';
import { source } from '../src/config.js';
import { geocode } from '../src/outside.js';
import { heat } from '../public/heat.js';
import { prune } from '../src/totals.js';
import { inTurn } from '../src/db.js';

test('tareas: un error se olvida al apagarla, no mientras espera su turno', async () => {
  const st = {};
  const log = console.error;
  console.error = () => {};
  await step(st, 'auto', { on: true }, async () => { throw new Error('mal'); });
  console.error = log;
  assert.equal(st.errors.auto.message, 'mal');
  await step(st, 'auto', { on: true, due: false }, () => assert.fail());
  assert.ok(st.errors.auto);
  await step(st, 'auto', { on: false }, () => assert.fail());
  assert.deepEqual(st.errors, {});
  await step({}, 'auto', { on: false }, () => assert.fail());
});
test('ajustes: totales y nombres de puertos', () => {
  assert.equal(clean('data', {}).totals, 365);
  assert.equal(clean('data', { totals: 0 }).totals, 0);
  assert.equal(clean('data', { totals: '730' }).totals, 730);
  assert.equal(clean('data', { totals: 1 }).totals, 365);
  assert.deepEqual(clean('ports', { list: [{ port: 51820, name: ' WireGuard ' }, { port: 51820, name: 'otro' }, { port: 0, name: 'x' }, { port: 70000, name: 'x' }, { port: 5, name: '' }, null] }).list, [{ port: 51820, name: 'WireGuard' }]);
  assert.deepEqual(clean('ports', { list: 'x' }).list, []);
});
test('un número de operador que no cabe no rompe la consulta', () => {
  assert.equal(asnOf('3352'), 3352);
  assert.equal(asnOf('9999999999'), -1);
});
test('la zona horaria es la del proceso y vale dentro de una consulta', () => {
  assert.match(ZONE, /^[\w+\-/]+$/);
  assert.equal(new Intl.DateTimeFormat('es', { timeZone: ZONE }).resolvedOptions().timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
});
test('zona horaria: se cambia en marcha y no afecta a cómo se leen los registros', () => {
  const log = console.log;
  console.log = () => {};
  const t = new Date('2026-07-01T22:30:00Z');
  try {
    assert.equal(setZone('Asia/Tokyo'), true);
    assert.equal(ZONE, 'Asia/Tokyo');
    assert.deepEqual([t.getDate(), t.getHours()], [2, 7]);
    assert.equal(setZone('Asia/Tokyo'), false);
    assert.equal(source().tz, BASE);
    setZone('America/New_York');
    assert.deepEqual([t.getDate(), t.getHours()], [1, 18]);
    setZone('no/existe');
    assert.equal(ZONE, BASE);
  } finally {
    setZone('');
    console.log = log;
  }
  for (const bad of ["UTC'; drop", '+02:00', '', null, 'Marte/Base']) assert.equal(usable(bad), false, String(bad));
});
test('ajustes: zona y consola', () => {
  assert.deepEqual(clean('system', {}), { zone: '', hosts: [], console: { on: true, at: '8121' } });
  assert.deepEqual(clean('system', { zone: 'UTC', console: { on: false, at: 'https://nas.example/cs' } }), { zone: 'UTC', hosts: [], console: { on: false, at: 'https://nas.example/cs' } });
  for (const at of ['javascript:alert(1)', '0', '70000', 'https://a b', '"', 8121]) assert.equal(clean('system', { console: { at } }).console.at, '8121');
});
test('buscador de direcciones: OpenStreetMap, otro servidor o nadie', async () => {
  assert.deepEqual(clean('finder', {}), { mode: 'osm', at: '' });
  assert.deepEqual(clean('finder', { mode: 'own', at: ' http://192.168.1.20:8080/buscar/ ' }), { mode: 'own', at: 'http://192.168.1.20:8080/buscar' });
  assert.deepEqual(clean('finder', { mode: 'off', at: 'http://nominatim.lan' }), { mode: 'off', at: 'http://nominatim.lan' });
  for (const at of ['', 'file:///etc/passwd', 'http://u:p@casa/', 'http://casa/?a=1', 'http://a b', 8080, 'javascript:alert(1)']) assert.deepEqual(clean('finder', { mode: 'own', at }), { mode: 'osm', at: '' }, String(at));
  let answer = [{ display_name: 'Calle Mayor, Madrid', lat: '40.41', lon: '-3.7', boundingbox: ['40', '41', '-4', '-3'] }, { display_name: 'Calle Mayor, Madrid', lat: '40.42', lon: '-3.7' }, null, { display_name: 'sin sitio' }];
  const asked = [];
  const server = http.createServer((req, res) => (asked.push(req.url), res.setHeader('content-type', 'application/json'), res.end(JSON.stringify(answer))));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const at = `http://127.0.0.1:${server.address().port}/x`;
  try {
    assert.deepEqual(await geocode('Calle Mayor & 3', at), [{ name: 'Calle Mayor, Madrid', lat: 40.41, lon: -3.7, box: [40, 41, -4, -3] }]);
    assert.match(asked[0], /^\/x\/search\?.*q=Calle\+Mayor\+%26\+3/);
    answer = { hola: 1 };
    await assert.rejects(geocode('Madrid', at), /no contesta como un buscador/);
  } finally {
    server.close();
  }
});
test('mapa de calor: usa el reloj que se le da', () => {
  const t = +new Date('2026-12-28T10:00:00Z');
  assert.equal(heat([[t, 5, 1]], { since: t, now: t + 3600e3, wall: () => [6, 23] }).cells[6][23], 5);
});
test('totales: con «siempre» no se toca nada', async () => {
  assert.equal(await prune({ query: () => assert.fail() }, 0), 0);
});
test('dos cambios a la vez no se pisan, y un fallo no para a los siguientes', async () => {
  const turn = inTurn();
  let list = [];
  const add = (x) => turn(async () => {
    const now = list;
    await new Promise((r) => setTimeout(r, 5));
    if (x === 2) throw new Error('mal');
    list = [...now, x];
  });
  const done = await Promise.allSettled([1, 2, 3, 4].map(add));
  assert.deepEqual(list, [1, 3, 4]);
  assert.deepEqual(done.map((d) => d.status), ['fulfilled', 'rejected', 'fulfilled', 'fulfilled']);
});
