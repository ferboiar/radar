// Dentro de un Radar de prueba, con un CrowdSec de prueba al otro lado: test/crowdsec-live.sh CARPETA IMAGEN
import assert from 'node:assert/strict';
assert.equal(process.env.PGPASSWORD, 'prueba', 'solo contra los contenedores de prueba');
let cookie = '';
const call = async (method, path, body) => {
  const r = await fetch('http://127.0.0.1:8120/api' + path, { method, headers: { cookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  cookie ||= r.headers.get('set-cookie')?.split(';')[0] ?? '';
  return { status: r.status, json: await r.json().catch(() => null) };
};
const good = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json; };
for (let i = 0; i < 40 && !(await call('POST', '/login', { password: 'prueba-local' }).catch(() => null))?.json?.ok; i++) await new Promise((r) => setTimeout(r, 500));
const start = Date.now();
const ok = (t) => console.log('OK', t, `(${Math.round((Date.now() - start) / 1000)} s)`);

const { list } = (await good('GET', '/settings')).entries;
await good('PUT', '/settings/entries', { list: [...list, { id: 'nas', name: 'NAS', software: 'npm', color: 2, match: ['/entradas/nginx-pm/*'] }, { id: 'web', name: 'Web', software: 'traefik', color: 3, match: ['/otra/*'] }] });
let t = await good('GET', '/tune');
assert.ok(t.on && t.ok && !t.error, JSON.stringify(t));
assert.deepEqual(t.rules.lento, { capacity: 8, leak: 30 });
assert.equal(t.rules.sensible.ports.length, 12);
assert.deepEqual(t.keep, { days: 400, items: 50000 });
assert.deepEqual(t.logs.nas, { folder: 'nginx-pm', files: ['*_access.log', '*_error.log'], own: false });
assert.deepEqual(t.folders.map((f) => f.name), ['nginx-pm', 'traefik']);
ok('lee los valores con los que se instaló y las carpetas que hay');

await good('PUT', '/tune/rules', { rules: { ...t.rules, lento: { capacity: 5, leak: 45 }, sensible: { capacity: 2, leak: 60, ports: '22, 8022' } } });
await good('PUT', '/tune/keep', { keep: { days: 90, items: 10000 } });
ok('límites y conservación');
await good('PUT', '/tune/logs/web', { logs: { on: true, folder: 'traefik', files: '*.log' } });
t = await good('GET', '/tune');
assert.deepEqual(t.logs.web, { folder: 'traefik', files: ['*.log'], own: true });
assert.deepEqual([t.rules.lento, t.rules.sensible.ports, t.keep.days, t.error, t.waiting], [{ capacity: 5, leak: 45 }, [22, 8022], 90, null, false]);
assert.ok((await good('GET', '/settings')).entries.list.find((e) => e.id === 'web').match.includes('/entradas/traefik/*'), 'lo que se lee cuenta para su entrada');
ok('registros de otro programa, con su colección');
const taken = await call('PUT', '/tune/logs/web', { logs: { on: true, folder: 'nginx-pm', files: '*.log' } });
assert.equal(taken.json.field, 'folder');
const bad = await call('PUT', '/tune/rules', { rules: { ...t.rules, lento: { capacity: 'x', leak: 1 } } });
assert.deepEqual([bad.status, bad.json.field], [400, 'lento-capacity']);
const same = Date.now();
await good('PUT', '/tune/keep', { keep: { days: 90, items: 10000 } });
assert.ok(Date.now() - same < 1500, 'guardar lo mismo no recarga CrowdSec');
ok('lo que no vale se rechaza, y lo que no cambia no recarga nada');
