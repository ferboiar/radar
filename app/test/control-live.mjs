// Los botones de los contenedores con un Docker de verdad, sobre contenedores de usar y tirar. Lo lanza control-live.sh.
import assert from 'node:assert/strict';
const { N, CODE } = process.env;
const B = 'http://127.0.0.1:8120';
const PASS = 'prueba-de-contenedores';
let cookie = '';
const call = async (method, path, body, c = cookie) => {
  const r = await fetch(B + path, { method, headers: { cookie: c, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15e3) });
  return { status: r.status, cookie: r.headers.get('set-cookie')?.split(';')[0], json: await r.json().catch(() => null) };
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (...a) => console.log('OK', ...a);
const boxOf = (v, role) => v.list.find((x) => x.role === role);
async function press(role, action, want) {
  const before = boxOf((await call('GET', '/api/containers')).json, role);
  assert.ok(before.name === N || before.name.startsWith(`${N}-`), `${before.name} no es de esta prueba: no se toca`);
  const r = await call('POST', `/api/containers/${role}`, { action });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  const from = Date.now();
  for (;;) {
    await wait(500);
    assert.ok(Date.now() - from < 45e3, `${action} ${role} no acaba`);
    const v = (await call('GET', '/api/containers').catch(() => null))?.json;
    if (v?.last?.id !== r.json.id || v.doing) continue;
    assert.ok(v.last.ok, v.last.error);
    const b = boxOf(v, role);
    if (b.state !== want || (action !== 'parar' && b.since === before.since)) continue;
    return ok(`${action} ${role}: ${b.state} en ${((Date.now() - from) / 1000).toFixed(1)} s, puede ${b.can}`);
  }
}
const first = await call('POST', '/api/first', { code: CODE, next: PASS });
assert.equal(first.status, 200, JSON.stringify(first.json));
cookie = first.cookie;
const start = (await call('GET', '/api/containers')).json;
assert.ok(start.manage && start.free.includes(`${N}-pg`) && !start.free.includes(N), 've los contenedores, y no se ofrece a sí mismo');
assert.equal(boxOf(start, 'radar').name, N, 'sabe cómo se llama él');
// Aquí ninguno tiene red propia: es el caso en el que no hay forma de saberlo y se pregunta.
assert.ok(boxOf(start, 'db').ask && boxOf(start, 'db').can.length === 0, 'lo que no reconoce no lo toca');
const pick = async (role, name, current = PASS) => (await call('PUT', `/api/containers/${role}`, { name, current })).json;
assert.equal((await pick('db', `${N}-pg`, 'otra')).field, 'current');
assert.ok((await pick('db', `${N}-nadie`)).error && (await pick('db', N)).error);
assert.ok((await pick('db', `${N}-pg`)).list);
assert.ok((await pick('console', `${N}-pg`)).error, 'uno no puede ser dos piezas');
assert.ok(boxOf(start, 'console').ask, 'la consola de otro Radar del mismo servidor no es la suya');
const set = { json: await pick('console', `${N}-otro`) };
assert.ok(set.json.list, set.json.error);
assert.ok((await pick('db', `${N}-otro`)).error, 'lo que ya se sabe no se cambia');
for (const action of ['parar', 'arrancar']) assert.equal((await call('POST', '/api/containers/db', { action })).status, 400);
assert.deepEqual(boxOf(set.json, 'radar').can, ['reiniciar']);
assert.equal((await call('POST', '/api/containers/radar', { action: 'parar' })).status, 400);
ok('contenedores', set.json.list.map((b) => `${b.name} ${b.state}`).join(', '));
await press('radar', 'reiniciar', 'on');
assert.equal((await call('GET', '/api/settings')).status, 200);
ok('la sesión sigue tras reiniciar Radar');
await press('console', 'parar', 'off');
await press('console', 'arrancar', 'starting');
// La base de datos la para control-live.sh al ver esta línea.
console.log('PARA-LA-BASE');
for (let i = 0; boxOf((await call('GET', '/api/containers')).json, 'db').state !== 'off'; i++) { assert.ok(i < 60, 'nadie para la base de datos'); await wait(1000); }
assert.equal((await call('GET', '/api/settings')).status, 500);
assert.equal((await call('GET', '/api/containers', null, 'radar=otra')).status, 401);
assert.equal((await call('POST', '/api/containers/radar', { action: 'reiniciar' })).status, 400, 'sin base de datos, Radar no se reinicia');
ok('sin base de datos solo entra quien ya estaba, y solo a los contenedores');
await press('db', 'reiniciar', 'on');
assert.equal((await call('GET', '/api/settings')).status, 200);
ok('con la base de datos otra vez, todo vuelve');
