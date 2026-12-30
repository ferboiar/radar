import test from 'node:test';
import assert from 'node:assert/strict';
import { union, subtract, contains, toCidrs, protectedRanges, ipNumber, parseTarget } from '../src/net.js';
import { parseHeader, parseReport } from '../src/parse.js';
import { parseExposure, mergeExposure, exposedSql, portKey } from '../src/exposure.js';
import { findings } from '../src/changes.js';
import { isKey } from '../src/zones.js';
import { heat, bins } from '../public/heat.js';

const range = (v) => {
  const t = parseTarget(v);
  return [t.start, t.end];
};

test('redes: unir, quitar y volver a escribir', () => {
  assert.deepEqual(toCidrs(union([range('203.0.113.0/25'), range('203.0.113.128/25')])), ['203.0.113.0/24']);
  assert.deepEqual(toCidrs(union([range('10.0.0.0/8'), range('10.1.0.0/16')])), ['10.0.0.0/8']);
  assert.deepEqual(toCidrs(subtract(range('203.0.113.0/24'), range('203.0.113.64/26'))), ['203.0.113.0/26', '203.0.113.128/25']);
  assert.deepEqual(toCidrs(subtract(range('203.0.113.9'), range('203.0.113.0/24'))), []);
  assert.deepEqual(toCidrs([ipNumber('255.255.255.254'), ipNumber('255.255.255.255')]), ['255.255.255.254/31']);
  const all = toCidrs([0, 2 ** 32 - 1]);
  assert.deepEqual(all, ['0.0.0.0/1', '128.0.0.0/1']); // ipset no admite /0
});
test('redes: al azar, el resultado contiene exactamente lo que debe', () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
  const some = () => Array.from({ length: 30 }, () => { const s = rnd(900); return [s, s + rnd(40)]; });
  for (let k = 0; k < 40; k++) {
    const [a, b] = [some(), some()];
    const [ua, ub] = [union(a), union(b)];
    const left = subtract(ua, ub);
    const back = union(toCidrs(left).map(range));
    for (let n = 0; n < 960; n++) {
      const inA = a.some(([s, e]) => n >= s && n <= e);
      const inB = b.some(([s, e]) => n >= s && n <= e);
      assert.equal(contains(ua, n), inA);
      assert.equal(contains(left, n), inA && !inB);
      assert.equal(contains(back, n), inA && !inB);
    }
  }
});
test('un país nunca incluye las redes propias ni las protegidas', () => {
  const nets = subtract([0, 2 ** 32 - 1], protectedRanges(['198.51.100.7', '203.0.113.0/24', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10']));
  for (const ip of ['10.0.5.1', '192.168.1.10', '100.64.10.20', '127.0.0.1', '198.51.100.7', '203.0.113.200', '224.0.0.1']) assert.equal(contains(nets, ipNumber(ip)), false, ip);
  for (const ip of ['8.8.8.8', '198.51.100.8', '100.128.0.1']) assert.equal(contains(nets, ipNumber(ip)), true, ip);
});
test('claves de país y operador', () => {
  assert.ok(isKey('cc', 'RU') && isKey('asn', '3352'));
  for (const [k, v] of [['cc', 'ru'], ['cc', 'RUS'], ['asn', '1;2'], ['otro', 'RU'], [undefined, 'RU']]) assert.equal(isKey(k, v), false);
});

const now = new Date(2026, 11, 27, 3, 0, 0);
const line = (t, min = '02:59') => parseHeader(`<13>Dec 27 ${min}:00 GL-MT6000 radar: ${t}`, now);
test('informes del router: lista de países y puertos expuestos', () => {
  assert.deepEqual(parseReport(line('zonas version=ab12 redes=130969'), now).zones, { at: new Date(2026, 11, 27, 2, 59).toISOString(), version: 'ab12', count: 130969 });
  const e = parseReport(line('expuesto udp/51820 udp/41641! tcp/8443>10.0.5.5:443 udp/5000-5010>10.0.5.6 malo/1 tcp/99999'), now).exposed;
  assert.deepEqual(e.map(portKey), ['UDP/51820-51820>', 'UDP/41641-41641>', 'TCP/8443-8443>10.0.5.5', 'UDP/5000-5010>10.0.5.6']);
  assert.deepEqual(e.map((p) => p.logged), [true, false, true, true]);
  assert.deepEqual(e[2].dest, { ip: '10.0.5.5', from: 443, to: 443 });
  assert.deepEqual(e[3].dest, { ip: '10.0.5.6', from: 5000, to: 5010 });
  assert.deepEqual(parseReport(line('expuesto ninguno'), now).exposed, []);
  assert.equal(parseReport(line('expuesto udp/51820', '02:30'), now), null);
  assert.equal(parseReport(line('estado bouncer=1 regla=1 lista=0'), now), null);
  assert.equal(exposedSql(e.slice(2, 3), 's'), "((s.proto='TCP' and s.dport between 443 and 443))");
  assert.equal(exposedSql([], 's'), 'false');
});
test('un puerto es nuevo solo si no estaba, y un reinicio no cuenta', () => {
  const [a, b] = [parseExposure('udp/51820'), parseExposure('udp/51820 tcp/443')];
  const t = (h) => new Date(Date.UTC(2026, 11, 27, h)).toISOString();
  let s = mergeExposure(null, a, t(1));
  assert.equal(s.ports[0].since, null);
  s = mergeExposure(s, b, t(2));
  assert.deepEqual(s.ports.map((p) => p.since), [null, t(2)]);
  s = mergeExposure(s, a, t(3));
  assert.equal(s.gone.length, 1);
  s = mergeExposure(s, a, t(4));
  assert.equal(mergeExposure(s, b, t(5)).ports[1].since, t(2)); // vuelve en unas horas
  assert.equal(mergeExposure(s, b, t(5)).gone.length, 0);
  assert.equal(mergeExposure(s, b, t(30)).ports[1].since, t(30)); // y al cabo de un día sí es nuevo
});

test('cambios: solo lo que merece atención', () => {
  const base = { totals: { n: 1000, p: 1000 }, ports: [], countries: [], orgs: [], returned: [] };
  assert.deepEqual(findings(base), []);
  assert.deepEqual(findings({ ...base, totals: { n: 1500, p: 1000 } }), [{ type: 'total', pct: 50 }]);
  assert.deepEqual(findings({ ...base, totals: { n: 9, p: 1 } }), []);
  const f = findings({ ...base, ports: [{ dport: 1, n: 9, p: 0 }, { dport: 2, n: 40, p: 20 }, { dport: 3, n: 60, p: 2 }, { dport: 4, n: 12, p: 0 }], returned: [{ ip: '203.0.113.9', n: 3 }] });
  assert.deepEqual(f.map((x) => x.dport ?? x.ip), ['203.0.113.9', 3, 4]);
});
test('mapa de calor: media por hora observada, sin inventar horas', () => {
  // Domingo 27 de diciembre de 2026, 03:20. Registro desde el sábado a las 21:03.
  const at = (d, h, m = 0) => new Date(2026, 11, d, h, m);
  const g = heat([[at(26, 21), 500, 9], [at(26, 23), 60, 5], [at(27, 3), 10, 2]], { since: at(26, 21, 3), now: at(27, 3, 20), measure: 'n' });
  assert.equal(g.cells[5][21], null); // la primera hora está a medias
  assert.equal(g.cells[5][22], 0);
  assert.equal(g.cells[5][23], 60);
  assert.equal(g.cells[6][2], 0);
  assert.equal(g.cells[6][3], null); // la hora en curso tampoco vale
  assert.equal(g.cells[0][10], null);
  assert.equal(g.seen, 5);
  const two = heat([[at(20, 10), 10, 1], [at(27, 10), 30, 2]], { since: at(13, 0), now: at(28, 0), measure: 'n' });
  assert.equal(Math.round(two.cells[6][10] * 3), 40); // tres domingos, uno sin intentos
  assert.deepEqual(bins(0), []);
  assert.equal(bins(1000).at(-1), 1000);
  assert.ok(bins(3).every((v, i, a) => !i || v > a[i - 1]));
});
