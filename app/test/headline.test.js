import test from 'node:test';
import assert from 'node:assert/strict';
import { headline } from '../public/headline.js';
import { advice } from '../public/verdict.js';

const name = (p) => ({ 51820: 'WireGuard', 41641: 'Tailscale' })[p.from] ?? null;
const at = new Date().toISOString();
const port = (from, n, logged = true) => ({ from, to: from, n, logged });
const say = (ports, more = {}) => headline({ d: { at, ports }, name, ...more });
test('mapa: la frase que lo abre solo dice lo que se sabe', () => {
  const calm = say([port(51820, 0), port(41641, 0, false)]);
  assert.deepEqual([calm.state, calm.title, calm.text], ['calm', 'Nada ha llegado a un puerto abierto', 'Sin recuento: Tailscale.']);
  const look = say([port(51820, 12), port(41641, 0, false)]);
  assert.deepEqual([look.state, look.title], ['look', '12 intentos han llegado a WireGuard']);
  assert.match(look.text, /tus propias conexiones.*Sin recuento: Tailscale/);
  assert.equal(say([port(8443, 1)]).title, '1 intento ha llegado al puerto 8443');
  assert.equal(say([port(8443, 1), port(22, 1499)]).title, '1.500 intentos han llegado a 2 puertos abiertos');
  assert.equal(say([]).state, 'calm');
  assert.equal(say([port(41641, 0, false)]).state, null); // sin recuento no se dice que vaya todo bien
  assert.equal(headline({ d: { at: null, ports: [] }, name }), null);
  assert.equal(headline({ d: { at: new Date(Date.now() - 3600e3), ports: [] }, name }), null);
});
test('mapa: un fallo va por delante de todo', () => {
  const v = say([port(51820, 0)], { problem: { title: 'Radar no recibe datos desde hace 20 min', text: 'x' } });
  assert.deepEqual([v.state, v.title], ['bad', 'Radar no recibe datos desde hace 20 min']);
});
test('IP: lo que conviene hacer sale de lo que se sabe', () => {
  const at = { level: 'bad', against: [{ from: 'AbuseIPDB', serious: true }, { from: 'Tor', serious: false }] };
  assert.equal(advice({}, at, { blocked: false, tries: 3 }), 'Conviene bloquearla: la señala AbuseIPDB.');
  assert.match(advice({}, at, { blocked: true, tries: 3 }), /no tienes que hacer nada/);
  assert.match(advice({ scanner: 'Censys' }, at, { blocked: false, tries: 3 }), /opcional/);
  assert.match(advice({}, { level: 'none', against: [] }, { blocked: false, tries: 3 }), /No hace falta/);
});
