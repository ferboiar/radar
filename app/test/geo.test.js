import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mini, serve, zip } from './mini-geo.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-geo-'));
process.env.GEO_DIR = dir;
const { update, installed, latest, editionOf, before, tidy } = await import('../src/geo-files.js');
const { due } = await import('../src/geo.js');
const geodb = await import('../src/geodb.js');
const { relocate } = await import('../src/store.js');
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const now = new Date('2026-12-29T12:00:00Z');
const both = (month, build = `${month}-01T03:00:00Z`, o) => ({ [`city-${month}`]: zip(mini('city', build, o)), [`asn-${month}`]: zip(mini('asn', build)) });
const put = (build) => { for (const k of ['city', 'asn']) fs.writeFileSync(path.join(dir, `${k}.mmdb`), mini(k, build)); };
const from = async (files, fn, o) => { const s = await serve(files, o); try { return await fn(s); } finally { s.close(); } };
const same = (a, b) => assert.deepEqual(fs.readFileSync(path.join(dir, 'city.mmdb')), a, b);
const clean = () => assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('.')), [], 'no deja restos');

test('el mes de cada base sale de cuándo se preparó', () => {
  assert.equal(editionOf('2026-12-01T02:42:46Z'), '2026-12');
  assert.equal(editionOf('2026-11-29T22:00:00Z'), '2026-12');
  assert.equal(before('2027-01'), '2026-12');
});
test('sin base, descarga la del mes, la comprueba y la pone', async () => {
  assert.equal(await installed(dir), null);
  await from(both('2026-12'), async ({ url }) => {
    const steps = [];
    assert.equal(await update({ dir, base: url, now, say: (s) => steps.push(s) }), '2026-12');
    assert.deepEqual([...new Set(steps.map((s) => s.step))], ['mirar', 'descargar', 'comprobar']);
    const last = steps.findLast((s) => s.step === 'descargar');
    assert.equal(last.done, last.total);
  });
  const have = await installed(dir);
  assert.equal(have.edition, '2026-12');
  assert.equal(+have.build, +new Date('2026-12-01T03:00:00Z'));
  clean();
});
test('si ya está la última no descarga nada, y a primeros de mes vale la anterior', async () => {
  await from(both('2026-12'), async ({ url, asked }) => {
    assert.equal(await update({ dir, base: url, now }), null);
    assert.equal(await update({ dir, base: url, now: new Date('2027-01-01T00:30:00Z') }), null);
    assert.ok(asked.every((a) => a.startsWith('HEAD')), asked.join());
    assert.equal((await latest({ base: url, now: new Date('2027-01-01T00:30:00Z') })).edition, '2026-12');
  });
});
test('lo que llega mal no ocupa el sitio de la que funciona', async () => {
  put('2026-11-01T03:00:00Z');
  const good = fs.readFileSync(path.join(dir, 'city.mmdb'));
  const fails = async (files, message, o = {}) => {
    await from(files, ({ url }) => assert.rejects(update({ dir, base: url, now, ...o }), message));
    same(good);
    clean();
  };
  const ok = both('2026-12');
  const cut = ok['city-2026-12'].subarray(0, 100);
  await fails({ ...ok, 'city-2026-12': cut }, /incompleta o dañada/);
  await fails({ ...ok, 'city-2026-12': zip(Buffer.from('<html>vuelve luego</html>')) }, /no se entiende/);
  await fails({ ...ok, 'asn-2026-12': zip(mini('city', '2026-12-01T03:00:00Z')) }, /no se entiende/);
  await fails({ ...ok, 'city-2026-12': zip(mini('city', '2026-12-01T03:00:00Z', { low: { a: 1 }, high: { a: 1 } })) }, /no se entiende/);
  await fails(both('2026-12', '2026-10-01T03:00:00Z'), /más antigua/);
  await fails({}, /no tiene publicada/);
  await fails({ 'city-2026-12': (_, res) => res.writeHead(503).end(), 'asn-2026-12': ok['asn-2026-12'] }, /error \(503\)/);
  await fails({ ...ok, 'city-2026-12': (req, res) => { res.writeHead(200, { 'content-length': 5000 }); if (req.method === 'HEAD') res.end(); else res.write('x'); } }, /parada/, { stall: 300 });
  await fails({ ...ok, 'city-2026-12': (_, res) => res.writeHead(302, { location: 'http://127.0.0.1:1/' }).end() }, /No se ha podido llegar/);
  await assert.rejects(update({ dir, base: 'http://127.0.0.1:1', now }), /No se ha podido llegar/);
  await assert.rejects(update({ dir: path.join(dir, 'no-existe'), now }), /no puede escribir/);
});
test('el colector abre la nueva sin reiniciarse y recoloca las IP', async () => {
  put('2026-11-01T03:00:00Z');
  assert.equal(await geodb.load(), true);
  assert.equal(await geodb.load(), false, 'sin cambios no la vuelve a abrir');
  assert.deepEqual([geodb.geo('9.9.9.9').cc, geodb.geo('200.1.1.1').asn], ['ES', 64501]);
  const next = { country: { iso_code: 'PT', names: { es: 'Portugal' } }, location: { latitude: 38.7, longitude: -9.1 } };
  await from(both('2026-12', undefined, { low: next }), ({ url }) => update({ dir, base: url, now }));
  assert.equal(await geodb.load(), true);
  assert.equal(geodb.geo('9.9.9.9').cc, 'PT');
  const row = (ip, cc, country, city, lat, lon, asn, org) => ({ ip, cc, country, city, lat, lon, asn, org });
  const table = [row('9.9.9.9', 'ES', 'España', 'España', 40.5, -3.5, 64500, 'Uno'), row('200.1.1.1', 'FR', 'Francia', 'Francia', 48.5, 2.5, 64501, 'Dos')];
  const writes = [];
  const db = { query: async (q, args) => (q.startsWith('select') ? { rows: args[0] === '0.0.0.0' ? table : [] } : (writes.push(args), {})) };
  assert.equal(await relocate(db, geodb.geo), 1, 'solo la que cambia');
  assert.deepEqual(writes[0].slice(0, 2), [['9.9.9.9'], ['PT']]);
  fs.writeFileSync(path.join(dir, 'city.mmdb'), 'rota');
  assert.equal(await geodb.load(), false);
  assert.equal(geodb.geo('9.9.9.9').cc, 'PT', 'si la nueva no se abre, sigue la que había');
  await tidy(dir);
});
test('la mensual solo se busca si se ha pedido, falta y no se acaba de intentar', () => {
  const at = +now;
  assert.equal(due(at, { auto: true, edition: '2026-11' }), true);
  assert.equal(due(at, { auto: true, edition: null }), true);
  assert.equal(due(at, { auto: false, edition: '2026-11' }), false);
  assert.equal(due(at, { auto: true, edition: '2026-12' }), false);
  assert.equal(due(at, { auto: true, edition: '2026-11', tried: at - 3600e3 }), false);
  assert.equal(due(at, { auto: true, edition: '2026-11', tried: at - 21 * 3600e3 }), true);
});
