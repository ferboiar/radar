import test from 'node:test';
import assert from 'node:assert/strict';
import { readList, readAbuse, readTotal } from '../src/reputation.js';
import { cleanKey } from '../src/config.js';
import { get } from '../src/outside.js';
import { verdict } from '../public/verdict.js';

const quiet = { failed: {}, dshield: { reports: 0, targets: 0, feeds: [] }, drop: null, tor: null, shodan: null, operator: null };
const rep = (x) => ({ ...quiet, reputation: { failed: {}, feeds: { in: [], asked: ['blocklist.de', 'CINS Army'] }, ipsum: 0, ...x } });

test('listas: una IP por línea, con o sin recuento', () => {
  const l = readList('# comentario\n1.2.3.4\t7\r\n5.6.7.8\n2001:db8::1\n9.9.9.9; drop\n');
  assert.deepEqual([...l], [['1.2.3.4', 7], ['5.6.7.8', 1]]);
});
test('AbuseIPDB y VirusTotal: se queda con lo que importa', () => {
  assert.deepEqual(readAbuse({ data: { abuseConfidenceScore: 87, totalReports: 2700, numDistinctUsers: 310, lastReportedAt: '2026-12-27T10:00:00+00:00' } }),
    { score: 87, reports: 2700, users: 310, last: '2026-12-27T10:00:00.000Z', trusted: false });
  const t = readTotal({ data: { attributes: { last_analysis_stats: { malicious: 1, suspicious: 1 }, last_analysis_results: { Limpio: { category: 'harmless' }, AlphaSOC: { category: 'suspicious' }, Fortinet: { category: 'malicious' } } } } });
  assert.deepEqual(t, { malicious: 1, suspicious: 1, engines: 3, by: ['Fortinet', 'AlphaSOC'], last: null });
  assert.throws(() => readAbuse({ errors: [] }));
  assert.throws(() => readTotal(null));
});
test('veredicto: lo que penaliza manda aunque el resto esté limpio', () => {
  const v = verdict(rep({ ipsum: 1, abuseipdb: { score: 87, reports: 2700, users: 310 }, virustotal: { malicious: 2, suspicious: 0, engines: 90, by: ['Fortinet', 'AlphaSOC'] } }), '1.2.3.4');
  assert.equal(v.level, 'bad');
  assert.deepEqual(v.against.map((x) => x.from), ['AbuseIPDB', 'VirusTotal', 'IPsum']);
  assert.ok(v.clean.includes('DShield') && !v.clean.includes('AbuseIPDB'));
  assert.equal(verdict(rep({ ipsum: 1 }), '1.2.3.4').level, 'some');
  const none = verdict(rep({}), '1.2.3.4');
  assert.equal(none.level, 'none');
  assert.ok(!none.clean.includes('AbuseIPDB'), 'sin clave no cuenta como limpia');
});
test('veredicto: una fuente caída no cuenta como limpia', () => {
  const v = verdict({ failed: { drop: 'x', tor: 'x', dshield: 'x' }, reputation: { failed: { feeds: 'x', ipsum: 'x' } }, operator: null }, '1.2.3.4');
  assert.deepEqual([v.level, v.clean], ['none', []]);
});
test('claves: forma correcta y nunca se reenvían en una redirección', async (t) => {
  assert.equal(cleanKey(` ${'a1'.repeat(32)} `, 'virustotal'), 'a1'.repeat(32));
  for (const k of ['', 'corta', 'x'.repeat(40) + '\r\nHost: y']) assert.throws(() => cleanKey(k, 'virustotal'), { field: 'virustotal' });
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url) => (asked.push(url), new Response(null, { status: 302, headers: { location: 'https://otro.example.com/' } })));
  await assert.rejects(get('https://api.example.com/', { headers: { key: 'x' } }), { status: 502 });
  assert.equal(asked.length, 1);
});
