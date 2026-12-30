import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCoords } from '../public/coords.js';
import { readRdap, scanner, product, gather, registryFor } from '../src/intel.js';

test('coordenadas en los formatos habituales', () => {
  const madrid = { lat: 40.4168, lon: -3.7038 };
  for (const s of ['40.4168, -3.7038', '40.4168,-3.7038', ' (40.4168 -3.7038) ', '40,4168 -3,7038', '40,4168, -3,7038']) assert.deepEqual(parseCoords(s), madrid, s);
  const d = parseCoords('40°25\'00.5"N 3°42\'13.7"W');
  assert.ok(Math.abs(d.lat - 40.416806) < 1e-5 && Math.abs(d.lon + 3.703806) < 1e-5);
  assert.ok(parseCoords('40° 25′ 0″ N, 3° 42′ 0″ O').lon < 0);
  assert.deepEqual(parseCoords('0, 0'), { lat: 0, lon: 0 });
  for (const s of ['', 'Madrid', '91, 0', '0, 181', '40.4', '40.4168', null]) assert.equal(parseCoords(s), null, String(s));
});

test('registro: organización sí, personas no', () => {
  const v = (kind, fn, extra = []) => ['vcard', [['fn', {}, 'text', fn], ['kind', {}, 'text', kind], ...extra]];
  const r = readRdap({
    name: 'RED', country: 'NL', startAddress: '198.51.100.0', endAddress: '198.51.100.255', port43: 'whois.ripe.net', cidr0_cidrs: [{ v4prefix: '198.51.100.0', length: 24 }],
    events: [{ eventAction: 'registration', eventDate: '2020-01-02T00:00:00Z' }],
    entities: [
      { roles: ['registrant'], vcardArray: v('individual', 'Nombre Apellido') },
      { roles: ['registrant'], vcardArray: v('org', 'Ejemplo B.V.', [['adr', { label: 'Calle 1\nÁmsterdam' }, 'text', ['', '']]]), entities: [{ roles: ['abuse'], vcardArray: v('group', 'x', [['email', {}, 'text', 'abuse@example.net']]) }] },
    ],
  });
  assert.equal(r.org, 'Ejemplo B.V.');
  assert.equal(r.address, 'Calle 1, Ámsterdam');
  assert.equal(r.abuse, 'abuse@example.net');
  assert.deepEqual(r.cidr, ['198.51.100.0/24']);
  assert.equal(r.registry, 'RIPE NCC');
  assert.ok(!JSON.stringify(r).includes('Apellido'));
  assert.equal(readRdap(null), null);
  assert.equal(readRdap({}).org, null);
});

test('un nombre inverso sin confirmar no acredita a un escáner', () => {
  const names = ['a.censys-scanner.com'];
  assert.equal(scanner({ names, confirmed: true }), 'Censys');
  assert.equal(scanner({ names, confirmed: false }), null);
  assert.equal(scanner({ names: ['shodan.io.example.net'], confirmed: true }), null);
  assert.equal(scanner({ names: [], confirmed: false, org: 'Censys, Inc.' }), null); // el texto del registro no basta
});

test('una fuente lenta no retrasa a las demás y se completa después', async () => {
  const wait = (ms, v) => new Promise((r) => setTimeout(r, ms, v));
  const t = Date.now();
  const { value, late } = await gather({ a: async () => 1, b: () => wait(120, 2), c: async () => { throw new Error('caída'); } }, 30);
  assert.ok(Date.now() - t < 100);
  assert.deepEqual(value, { failed: { b: 'todavía está respondiendo', c: 'caída' }, a: 1 });
  assert.deepEqual(await late, { failed: { c: 'caída' }, a: 1, b: 2 });
  assert.equal((await gather({ a: async () => 1 }, 30)).late, null);
});

test('elige el registro regional por https', () => {
  const list = [[['41.0.0.0/8'], ['http://a/', 'https://a/']], [['1.0.0.0/8', '2.0.0.0/8'], ['https://b/']]];
  assert.equal(registryFor(list, (b) => b.startsWith('41.')), 'https://a/');
  assert.equal(registryFor(list, (b) => b.startsWith('2.')), 'https://b/');
  assert.equal(registryFor(list, () => false), null);
});

test('programa y versión de un CPE', () => {
  assert.equal(product('cpe:/a:openbsd:openssh:7.4'), 'openssh 7.4');
  assert.equal(product('cpe:2.3:a:f5:nginx:1.18.0:*:*'), 'nginx 1.18.0');
  assert.equal(product('cpe:/o:linux:linux_kernel'), 'linux kernel');
});
