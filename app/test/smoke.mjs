// Prueba de humo contra la web en marcha. Se ejecuta dentro de su contenedor:
//   docker exec radar node test/smoke.mjs
import '../src/plain-user.js';
import assert from 'node:assert/strict';
import http from 'node:http';
import { openSession, dropSession } from '../src/auth.js';
import { pool } from '../src/db.js';
import { router } from '../src/config.js';

const BASE = `http://127.0.0.1:${process.env.PORT ?? 8120}`;
const TEST_IP = '203.0.113.9'; // TEST-NET-3: nunca es una IP real
let cookie = '';
const call = async (method, path, body, headers = {}) => {
  const t = performance.now();
  const r = await fetch(BASE + path, {
    method,
    headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body && JSON.stringify(body),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: r.status, json, text, headers: r.headers, ms: Math.round(performance.now() - t) };
};
const ok = (name, extra = '') => console.log('OK', name, extra);

assert.equal((await call('GET', '/api/map')).status, 401);
assert.equal((await call('DELETE', '/api/blocks', { value: TEST_IP })).status, 401);
cookie = 'radar=9999999999999.abcdef';
assert.equal((await call('GET', '/api/map')).status, 401);
assert.equal((await call('GET', '/changelog.js')).status, 401);
assert.equal((await fetch(BASE + '/api/logout', { method: 'POST' })).status, 415);
const rebind = await new Promise((r) => http.get(BASE + '/healthz', { headers: { host: 'atacante.example.com' } }, (x) => { x.resume(); r(x.statusCode); }));
assert.equal(rebind, 421);
ok('sin sesión o con cookie falsa se rechaza');

cookie = '';
assert.equal((await call('POST', '/api/login', { password: 'mala' })).status, 401);
// La contraseña real puede haberse cambiado desde la web: la prueba abre su propia sesión.
const token = await openSession('prueba automática');
cookie = `radar=${token}`;
assert.equal((await call('GET', '/api/status')).status, 200);
ok('sesión');

for (const range of ['1h', '24h', '7d', '30d', 'all']) {
  const [m, s] = [await call('GET', `/api/map?range=${range}`), await call('GET', `/api/summary?range=${range}`)];
  assert.equal(m.status, 200, m.text);
  assert.equal(s.status, 200, s.text);
  const sum = s.json.timeline.reduce((a, b) => a + b.n, 0);
  ok(`periodo ${range}`, `${m.json.points.length} IP, ${s.json.totals.n} intentos, serie ${sum} (${m.ms}/${s.ms} ms)`);
}
const all = (await call('GET', '/api/map?range=24h')).json.points;
const top = { ip: all[0][0], cc: all[0][3] };
const s = (await call('GET', '/api/summary?range=24h')).json;
for (const q of [`cc=${top.cc}`, `port=${s.ports[0].dport}`, `asn=${s.orgs[0].asn}`, `cc=${top.cc}&port=${s.ports[0].dport}`]) {
  for (const range of ['24h', '7d']) {
    const f = await call('GET', `/api/summary?range=${range}&${q}`);
    assert.equal(f.status, 200, f.text);
    assert.equal(f.json.timeline.reduce((a, b) => a + b.n, 0) - f.json.totals.n < 5, true);
  }
}
ok('filtros por país, puerto y operador');

const rec = await call('GET', `/api/recent?range=24h&cc=${top.cc}`);
assert.equal(rec.status, 200, rec.text);
assert.ok(rec.json.length && rec.json.every((r) => r.cc === top.cc));
ok('últimos intentos filtrados', rec.ms + ' ms');

const brief = await call('GET', `/api/ip/${top.ip}`);
assert.equal(brief.status, 200);
assert.ok(brief.json.ports.length <= 3);
const full = await call('GET', `/api/ip/${top.ip}/full`);
assert.equal(full.status, 200, full.text);
assert.ok(Array.isArray(full.json.alerts), JSON.stringify(full.json.alerts));
assert.equal(full.json.portCount >= full.json.ports.length, true);
assert.ok(full.json.portCount >= brief.json.portCount);
ok('ficha y página completa', `${full.json.portCount} puertos, ${full.json.alerts.length} alertas`);
assert.equal((await call('GET', '/api/ip/no-es-ip')).status, 400);
assert.equal((await call('GET', '/api/ip/203.0.113.200')).status, 404);

for (const bad of ['127.0.0.1', '1.0.0.0/8', ...(await call('GET', '/api/settings')).json.allow.map((x) => x.value), ...(await call('GET', '/api/settings')).json.own.flatMap((x) => x.ips)])
  assert.equal((await call('POST', '/api/blocks', { value: bad, duration: '4h' })).status, 400, bad);
assert.equal((await call('POST', '/api/blocks', { value: TEST_IP, duration: '99y' })).status, 400);
ok('no deja bloquear redes propias');

for (const value of [TEST_IP, '203.0.113.0/24']) {
  const b = await call('POST', '/api/blocks', { value, duration: '4h', reason: 'prueba automática' });
  assert.equal(b.status, 200, b.text);
  assert.ok((await call('GET', '/api/blocks')).json.blocks.some((x) => x.value === value));
  const d = await call('DELETE', '/api/blocks', { value });
  assert.equal(d.status, 200, d.text);
  assert.ok(!(await call('GET', '/api/blocks')).json.blocks.some((x) => x.value === value));
}
assert.equal((await call('DELETE', '/api/blocks', { value: TEST_IP })).status, 404);
ok('bloquear y desbloquear IP y rango');

// Varias IP a la vez; de países y operadores solo se prueba lo que se rechaza, para no bloquear a nadie de verdad.
const several = [TEST_IP, '203.0.113.10'];
const bulk = await call('POST', '/api/blocks/bulk', { values: [...several, '127.0.0.2'], duration: '4h', reason: 'prueba automática' });
assert.equal(bulk.status, 200, bulk.text);
assert.deepEqual([bulk.json.done.length, bulk.json.skipped], [2, ['127.0.0.2']]);
for (const values of [[], ['x'], Array(1).fill('203.0.113.0/99')]) assert.equal((await call('DELETE', '/api/blocks/bulk', { values })).status, 400);
assert.deepEqual((await call('DELETE', '/api/blocks/bulk', { values: several })).json.done.sort(), [...several].sort());
for (const [body, status] of [[{ values: [], duration: '4h' }, 400], [{ values: several, duration: '99y' }, 400]]) assert.equal((await call('POST', '/api/blocks/bulk', body)).status, status);
for (const [body, status] of [[{ kind: 'cc', keys: ['QQ'], duration: '4h' }, 400], [{ kind: 'x', keys: ['ES'], duration: '4h' }, 400], [{ kind: 'cc', keys: ['RU'], duration: '99y' }, 400]]) {
  const r = await call('POST', '/api/zones', body);
  assert.equal(r.status, status, JSON.stringify(body) + r.text);
}
// Listas públicas: se mira, sin activar ni quitar ninguna.
const feeds = await call('GET', '/api/lists');
assert.equal(feeds.status, 200, feeds.text);
assert.ok(feeds.json.lists.length >= 6 && Array.isArray(feeds.json.together) && !feeds.json.lists.some((l) => l.url));
// Lo que bloquea una lista también es un bloqueo: Bloqueos y el estado tienen que contar lo mismo.
const both = (await call('GET', '/api/blocks')).json;
assert.deepEqual(both.lists.map((l) => l.id).sort(), feeds.json.lists.filter((l) => l.on && l.at && l.cut.length).map((l) => l.id).sort());
assert.ok(both.lists.every((l) => l.name && l.nets > 0 && l.at && l.entries.length && typeof l.main === 'boolean' && !l.ranges));
assert.equal((await call('GET', '/api/status')).json.blocks, both.blocks.length + both.zones.length + both.lists.length);
assert.equal((await call('PUT', '/api/lists/otra', { on: true })).status, 404);
assert.equal((await call('PUT', '/api/lists/ipsum', { on: 'sí' })).status, 400);
assert.equal((await call('PUT', '/api/settings/lists', { on: ['ipsum'] })).status, 404);
assert.equal((await call('POST', '/api/lists/check', { ip: '10.0.0.0/8' })).status, 400);
assert.deepEqual((await call('POST', '/api/lists/check', { ip: '8.8.8.8' })).json.lists, []);
assert.equal((await call('GET', '/api/lists/otra')).status, 404);
assert.equal((await call('PUT', '/api/lists/ipsum', { cut: ['otra'] })).status, 400, 'solo cortan el router y el proxy');
assert.ok(feeds.json.places.every((p) => p.name && typeof p.ok === 'boolean') && feeds.json.lists.every((l) => Array.isArray(l.cut) && l.host));
const from = await call('GET', '/api/lists/sources');
assert.ok(from.status === 200 && from.json.lists.every((l) => l.url.startsWith('https://')) && typeof from.json.auto === 'boolean' && Array.isArray(from.json.gone));
for (const url of ['http://ejemplo.net/a', 'https://127.0.0.1/a', 'https://localhost/a', 'https://u:p@ejemplo.net/a']) assert.equal((await call('POST', '/api/lists/sources', { name: 'Prueba', url })).status, 400, url);
assert.equal((await call('PUT', '/api/lists/sources/otra', { name: 'Prueba', url: 'https://ejemplo.net/a' })).status, 404);
assert.equal((await call('DELETE', '/api/lists/sources/otra', {})).status, 404);
assert.equal((await call('PUT', '/api/lists/sources', { auto: 'no' })).status, 400);
assert.equal((await call('POST', '/api/lists/update', { id: 'otra' })).status, 404);
assert.equal((await call('POST', '/api/lists/sources/ipsum/original', {})).status, 400, 'ya es la original');
for (const [method, path, body] of [['POST', '/api/setup/router', {}], ['DELETE', '/api/setup/telegram', {}], ['DELETE', '/api/setup/db', {}]]) {
  const r = await call(method, path, body);
  assert.ok(r.status === 400 && r.json.field === 'current', `${path} pide la contraseña`);
}
assert.equal((await call('GET', '/api/lists/sources')).text, from.text, 'no se ha guardado nada');
ok('listas públicas', `${feeds.json.lists.filter((l) => l.on).length} activas, ${feeds.json.lists.filter((l) => l.cut.length).length} cortan, ${feeds.ms} ms`);

for (const kind of ['ip', 'cc', 'asn']) {
  const r = await call('GET', `/api/top?kind=${kind}`);
  assert.equal(r.status, 200, r.text);
  ok(`elegir qué bloquear, ${kind}`, `${(r.json.rows ?? r.json).length} filas (${r.ms} ms)`);
}
for (const headers of [{}, { authorization: 'Bearer mala' }]) assert.equal((await call('GET', '/router/zones', undefined, headers)).status, 403);
if (router().key) {
  assert.equal((await call('GET', '/router/zones?v=ninguna', undefined, { authorization: `Bearer ${router().key}` })).status, 200);
  ok('lista para el router', 'exige su clave');
}
const conn = await call('GET', '/api/setup');
assert.equal(conn.status, 200, conn.text);
for (const bad of ['password', 'token', 'key', 'next']) assert.doesNotMatch(conn.text, new RegExp(`"${bad}":`), `no enseña ${bad}`);
const lapi = await call('GET', '/api/setup/crowdsec');
assert.equal(lapi.status, 200, lapi.text);
ok('conexiones', `CrowdSec ${lapi.json.version ?? ''}, métricas ${lapi.json.metrics ? 'sí' : 'no'}`);
assert.equal((await call('GET', '/api/login')).json.first, false);
assert.equal((await call('POST', '/api/first', { code: 'X', next: 'nunca-vale' })).status, 409);
for (const [path, body] of [['/api/setup/router', {}], ['/api/setup/crowdsec', { url: 'http://otro:1', login: 'x', password: 'x' }]]) {
  const r = await call(path.endsWith('router') ? 'POST' : 'PUT', path, body);
  assert.deepEqual([r.status, r.json.field], [400, 'current'], 'pide la contraseña');
}
ok('lo delicado pide la contraseña');
const exposed = await call('GET', '/api/exposure?range=24h');
assert.equal(exposed.status, 200, exposed.text);
ok('exposición', exposed.json.ports.map((p) => `${p.proto} ${p.from}${p.logged ? '' : ' sin recuento'}`).join(', '));
for (const range of ['1h', '24h', '7d', '30d']) {
  const r = await call('GET', `/api/changes?range=${range}`);
  assert.equal(r.status, 200, r.text);
  ok(`cambios ${range}`, r.json.ready ? `${r.json.findings.length} hallazgos (${r.ms} ms)` : 'aún sin dos periodos');
}
for (const days of ['30', '90', 'all']) assert.equal((await call('GET', `/api/patterns?days=${days}`)).status, 200);
ok('análisis por horas');

for (const f of ['/', '/analysis', '/analysis.js', '/heat.js', '/changes.js', '/picker.js', '/attention.js', '/blocks.js', '/blocklist.js', '/dirty.js', '/containers.js', '/start', '/start.js', '/copy.js', '/licencia.txt', '/avisos.txt', '/manual/licencia', '/ports.js', '/ip', '/blocks', '/login', '/settings', '/settings.js', '/themes.js', '/theme.css', '/theme.css?id=crowdsec', '/theme.css?id=phosphor', '/theme.css?id=press', '/verdict.js', '/detections', '/detections.js', '/entries.js', '/entries-panel.js', '/gate-panel.js', '/rules.js', '/states.js', '/help.js', '/fonts/instrument-latin.woff2', '/icons.js', '/manual', '/manual/instalacion', '/manual.js', '/manual.css', '/manual/indice.json', '/dashboard.js', '/map.js', '/arcs.js', '/coords.js', '/intel.js', '/common.js', '/changelog.js', '/vendor/flags/es.svg', '/style.css', '/icon.svg', '/fonts/hanken-latin.woff2', '/fonts/hanken-latin-ext.woff2', '/vendor/leaflet/leaflet.js', '/vendor/cluster/leaflet.markercluster.js', '/vendor/topojson/topojson-client.min.js', '/vendor/atlas/countries-50m.json'])
  assert.equal((await call('GET', f)).status, 200, f);
ok('ficheros de la web');
const st = (await call('GET', '/api/status')).json;
assert.ok(Date.now() - new Date(st.collectorBeat) < 60e3);
assert.equal(st.crowdsec.ok, true, st.crowdsec.error);
ok('estado', JSON.stringify(st));
const boxes = (await call('GET', '/api/containers')).json.list;
assert.ok(boxes.length >= 4 && boxes.every((x) => x.ok), JSON.stringify(boxes));
for (const role of ['db', 'crowdsec', 'nadie']) assert.equal((await call('PUT', `/api/containers/${role}`, { name: '' })).status, 400, 'lo que ya se reconoce no se cambia');
for (const [role, action] of [['nadie', 'parar'], ['radar', 'borrar'], ['radar', 'parar'], ['db', 'parar']]) assert.equal((await call('POST', `/api/containers/${role}`, { action })).status, 400, `${role} ${action}`);
assert.ok(boxes.every((x) => !x.ask), 'los reconoce todos');
assert.equal((await call('PUT', '/api/containers/db', { name: 'nginx-pm', current: 'no-es-esta' })).status, 400, 'lo que ya sabe no se cambia');
assert.equal((await call('PUT', '/api/settings/containers', { picked: {} })).status, 404, 'y tampoco por otro lado');
ok('contenedores', boxes.map((x) => `${x.name} ${x.since}`).join(', '));

const set = (await call('GET', '/api/settings')).json;
assert.ok(set.sessions.some((x) => x.current));
for (const k of ['theme', 'alerts', 'auto', 'data', 'map', 'place', 'entries']) {
  const r = await call('PUT', `/api/settings/${k}`, set[k]); // guarda lo mismo que había
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json, set[k]);
}
const geobase = (await call('GET', '/api/geo')).json;
assert.ok(geobase.now?.edition && geobase.writable, `la base de geolocalización no se puede actualizar: ${JSON.stringify(geobase)}`);
const tune = (await call('GET', '/api/tune')).json;
if (tune.on) {
  assert.ok(tune.ok && !tune.error, `CrowdSec no atiende a Radar: ${tune.error ?? 'sin respuesta'}`);
  assert.equal((await call('PUT', '/api/tune/rules', { rules: { ...tune.rules, lento: { capacity: 0, leak: 1 } } })).json.field, 'lento-capacity');
  assert.deepEqual((await call('GET', '/api/tune')).json.rules, tune.rules);
}
const { zone, hosts: names, console: link, using } = set.system;
assert.deepEqual((await call('PUT', '/api/settings/system', { zone, console: link })).json, { zone, hosts: names, console: link });
assert.equal((await call('PUT', '/api/settings/system', { zone: 'Marte/Base' })).json.field, 'zone');
assert.equal((await call('PUT', '/api/settings/system', { console: { on: true, at: 'x' } })).json.field, 'console');
ok('zona horaria', using);
assert.equal((await call('PUT', '/api/settings/allow', { list: [] })).status, 404);
// Nunca bloquear: añadir, editar y quitar una de prueba, y dejar la lista como estaba.
assert.deepEqual((await call('POST', '/api/allow', { value: '203.0.113.77', note: ' prueba\n' })).json.note, 'prueba');
assert.equal((await call('POST', '/api/allow', { value: '203.0.113.77' })).status, 400);
assert.equal((await call('PUT', '/api/allow', { old: '203.0.113.77', value: '203.0.113.78', note: 'otra' })).json.value, '203.0.113.78');
assert.equal((await call('POST', '/api/blocks', { value: '203.0.113.78', duration: '4h' })).status, 400);
assert.equal((await call('PUT', '/api/allow', { old: '203.0.113.99', value: '203.0.113.98', note: '' })).status, 404);
assert.equal((await call('DELETE', '/api/allow', { value: '203.0.113.78' })).status, 200);
assert.deepEqual((await call('GET', '/api/settings')).json.allow, set.allow);
ok('nunca bloquear', `${set.allow.length} en la lista, IP públicas: ${set.own.map((x) => `${x.name} ${x.ips.length ? 'conocida' : x.error ?? 'sin conocer'}`).join(', ')}`);
for (const [next, field] of [['siete77', 'next'], ['ocho8888', 'current']]) assert.equal((await call('POST', '/api/password', { current: 'mala', next })).json.field, field);
const { home, arcs } = (await call('GET', '/api/map?range=1h')).json;
assert.equal(typeof arcs, 'boolean');
assert.ok(Math.abs(home.lat) <= 90 && Math.abs(home.lon) <= 180);
ok('trayectorias', `${home.name ?? 'router'} cerca de ${home.city ?? 'su punto'}, ${arcs ? 'activadas' : 'desactivadas'}`);
ok('ajustes', JSON.stringify({ tema: set.theme.id, avisos: set.alerts, bloqueo: set.auto, datos: set.data }));
for (const level of ['alta', 'media', 'baja']) {
  const p = await call('GET', `/api/auto/preview?level=${level}`);
  assert.equal(p.status, 200, p.text);
  ok(`bloqueo automático, nivel ${level}`, `${p.json.n} IP (${p.ms} ms)`);
}
const tg = (await call('GET', '/api/telegram')).json;
if (process.env.TELEGRAM_BOT_TOKEN) assert.equal(tg.ok, true, tg.error);
ok('telegram', tg.ok ? 'conectado' : tg.error);
const setup = (await call('GET', '/api/setup'));
assert.equal(setup.status, 200, setup.text);
assert.equal(setup.json.writable, true);
assert.doesNotMatch(setup.text, /"(password|token)"/);
for (const secret of [process.env.PGPASSWORD, process.env.TELEGRAM_BOT_TOKEN]) if (secret) assert.ok(!setup.text.includes(secret));
const { host, port, database, user, ssl, max } = setup.json.db;
const same = await call('POST', '/api/setup/db/test', { host, port, database, user, ssl, max });
assert.equal(same.json.kind, 'same', same.text);
assert.equal((await call('POST', '/api/setup/db/test', { host, port, database, user, ssl, max, password: 'mala' })).json.field, 'password');
assert.equal((await call('POST', '/api/setup/db/test', { host: 'otro', port, database, user, ssl, max })).json.field, 'password');
assert.equal((await call('PUT', '/api/setup/telegram', { token: 'x', chat: '1234' })).json.field, 'token', 'lo mal escrito se dice antes de pedir la contraseña');
assert.equal((await call('PUT', '/api/setup/telegram', { token: `123456789:${'A'.repeat(35)}`, chat: '1234' })).json.field, 'current');
assert.equal((await call('PUT', '/api/setup/source', { mode: 'file', file: '../x', prefix: 'A' })).json.field, 'file');
assert.equal(setup.json.reading.ok, true, JSON.stringify(setup.json.reading));
ok('conexiones', `PostgreSQL ${same.json.version}, ${setup.json.reading.at}, ${setup.json.reading.lines} líneas, ${setup.json.reading.hits} intentos`);
assert.equal((await call('GET', '/api/data')).status, 200);
for (const what of ['intentos', 'ips']) {
  const x = await call('GET', `/api/export/${what}.csv?days=7`);
  assert.equal(x.status, 200);
  ok(`exportar ${what}`, `${x.text.trim().split('\r\n').length - 1} filas, ${Math.round(x.text.length / 1024)} KB (${x.ms} ms)`);
}
assert.equal((await call('PUT', '/api/settings/place', { lat: 95, lon: 0 })).status, 400);
assert.equal((await call('PUT', '/api/settings/place', { mode: 'each', own: { router: { lat: 95, lon: 0 } } })).status, 400);
assert.equal((await call('POST', '/api/geocode', { q: 'x' })).status, 400);
assert.equal((await call('PUT', '/api/settings/finder', { mode: 'own', at: 'file:///etc/passwd' })).json.field, 'at');
assert.equal((await call('PUT', '/api/settings/finder', { mode: 'own', at: 'http://127.0.0.1:1' })).json.field, 'current', 'cambiar de buscador pide la contraseña');
assert.match((await call('GET', '/settings')).headers.get('content-security-policy'), /tile\.openstreetmap\.org/);
assert.doesNotMatch((await call('GET', '/')).headers.get('content-security-policy'), /openstreetmap/);
const geo = await call('POST', '/api/geocode', { q: 'Puerta del Sol, Madrid' });
assert.equal(geo.status, 200, geo.text);
assert.ok(Math.abs(geo.json[0].lat - 40.417) < 0.01 && Math.abs(geo.json[0].lon + 3.703) < 0.01, geo.text);
ok('buscar una dirección', `${geo.json.length} resultados (${geo.ms} ms)`);
assert.equal((await call('GET', '/api/ip/10.0.5.5/intel')).status, 400);
assert.equal((await call('GET', '/api/ip/203.0.113.200/full')).status, 200);
for (const q of ['', '?show=held&by=asn', '?show=free&range=all&type=radar/escaneo-lento', '?by=asn&range=all&sort=n', '?type=radar/escaneo-lento&range=7d', '?q=%25_%27', '?entry=router&range=all', '?entry=-', '?limit=x&by=zzz']) {
  const r = await call('GET', `/api/detections${q}`);
  assert.equal(r.status, 200, r.text);
  assert.ok(r.json.n >= 0 && Array.isArray(r.json.rows) && !r.json.error, r.json.error);
  ok(`detecciones ${q}`, `${r.json.n} de ${r.json.ips} IP (${r.ms} ms)`);
}
const ent = await call('GET', '/api/entries?detail=1');
assert.equal(ent.status, 200, ent.text);
ok('entradas', ent.json.sources.map((x) => `${x.source} → ${x.entry}: ${x.n}`).join(', '));
for (const p of ['map', 'summary', 'recent', 'patterns']) for (const e of [...ent.json.entries.map((x) => x.id), 'noexiste']) for (const range of ['1h', '24h', '7d', 'all']) {
  const r = await call('GET', `/api/${p}?entry=${e}&range=${range}&cc=US`);
  assert.equal(r.status, 200, `${p} ${e} ${range} ${r.text}`);
}
ok('mapa y análisis por entrada', ent.json.entries.map((x) => x.id).join(', '));
const oper = await call('GET', `/api/operator/${top.asn ?? 201814}`);
assert.equal(oper.status, 200, oper.text);
assert.equal((await call('GET', '/api/operator/x')).status, 400);
ok('bloquear un operador', `${oper.json.size} IP en ${oper.json.nets} redes`);
const intel = await call('GET', `/api/ip/${top.ip}/intel`);
assert.equal(intel.status, 200, intel.text);
const failed = [...Object.keys(intel.json.failed), ...Object.keys(intel.json.operator?.failed ?? {})];
assert.ok(failed.length < 5, JSON.stringify(intel.json.failed));
assert.ok(intel.json.registry?.range && intel.json.operator);
const again = await call('GET', `/api/ip/${top.ip}/intel`);
assert.equal(again.json.at, intel.json.at);
ok('información pública', `${intel.ms} ms, guardada ${again.ms} ms, sin respuesta: ${failed.join(', ') || 'ninguna'}`);
await dropSession(token);
assert.equal((await call('GET', '/api/status')).status, 401);
ok('la sesión cerrada deja de valer');
await pool.end();
