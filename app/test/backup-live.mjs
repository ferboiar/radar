// Los pasos de backup-live.sh: guardar, estropearlo todo y volver, en cada destino.
import assert from 'node:assert/strict';
import pg from 'pg';
const B = 'http://127.0.0.1:8120';
const PASS = 'prueba-local';
const db = new pg.Pool({ host: '127.0.0.1', user: 'radar', password: 'prueba', database: 'radar', max: 3 });
db.on('error', () => {});
const q = async (text, v) => (await db.query(text, v)).rows;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = Date.now();
const ok = (...a) => console.log('OK', ...a, `(${Math.round((Date.now() - T0) / 1000)} s)`);
let cookie = '';
const raw = (method, path, body) => fetch(B + path, { method, headers: { cookie, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(120e3) });
const call = async (method, path, body) => { const r = await raw(method, path, body); return { status: r.status, json: await r.json().catch(() => null), cookie: r.headers.get('set-cookie')?.split(';')[0] }; };
const good = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const fails = async (want, field, ...a) => { const r = await call(...a); assert.equal(r.status, 400, JSON.stringify(r.json)); assert.match(r.json.error, want); assert.equal(r.json.field, field); return r.json.error; };
async function finish({ id }, ms = 180e3) {
  for (const from = Date.now(); ;) {
    assert.ok(Date.now() - from < ms, 'no acaba');
    const v = (await call('GET', '/api/backup').catch(() => null))?.json;
    if (v?.result?.id === id) return v.result;
    await wait(300);
  }
}
const copy = async () => { const r = await finish(await good('POST', '/api/backup/run', {})); assert.ok(r.ok, r.error); assert.equal(r.warn, null); return r; };
const list = async () => (await good('GET', '/api/backup/copies')).list;
const open = async (name, password) => finish(await good('POST', '/api/backup/open', { name, password }));
async function restore(name, parts, password) {
  const o = await open(name, password);
  assert.ok(o.ok, o.error);
  const was = (await good('GET', '/api/backup')).restored?.at;
  const r = await finish(await good('POST', '/api/backup/restore', { id: o.open.id, parts, current: PASS }));
  assert.ok(r.ok, r.error);
  if (r.restart) for (let i = 0; ; i++) {
    assert.ok(i < 80, 'Radar no vuelve');
    await wait(700);
    const v = (await call('GET', '/api/backup').catch(() => null))?.json;
    if (v?.place && !v.result && v.restored?.at !== was) break;
  }
  return r.restored;
}
const TABLES = ['ips', 'ip_ports', 'daily', 'events', 'audit', 'detections', 'lists_seen'];
// Lo que hay en cada tabla, sin contar el número interno de events y audit.
const prints = async () => Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, (await q(`select count(*)::int n, coalesce(sum(hashtextextended((to_jsonb(x)${['events', 'audit'].includes(t) ? " - 'id'" : ''})::text, 0)::numeric), 0)::text h from ${t} x`))[0]])));

cookie = (await call('POST', '/api/login', { password: PASS })).cookie;
await db.query(`
  insert into events(ts,ip,proto,sport,dport) select now() - n * interval '7.123456 seconds', ('203.0.' || n % 113 || '.' || n % 251)::inet, case n % 3 when 0 then 'UDP' else 'TCP' end, 1024 + n % 60000, n % 9000 from generate_series(1, 300000) n;
  insert into ips(ip,first_seen,last_seen,total,cc,country,city,lat,lon,asn,org,note) select ip, min(ts), max(ts), count(*), 'ES', 'España', E'A Coruña\\t«x»', 43.36234, -8.41154, 64500, 'Org "rara" \\ 日本', case when host(ip) like '%.7' then E'nota\\ncon dos líneas' end from events group by ip;
  insert into ip_ports select ip, proto, dport, count(*), min(ts), max(ts) from events group by 1,2,3;
  insert into daily select ts::date, ip, proto, dport, count(*), max(ts) from events group by 1,2,3,4;
  insert into detections(id,created,ip,scenario,events,ports,source,targets,cc,asn) select n, now() - n * interval '1 minute', '203.0.113.9', 'radar/escaneo-lento', n, array[22, n], null, array['/a b', '{"x"}', 'ñ,"'], 'FR', n from generate_series(1, 500) n;
  insert into lists_seen values(current_date, 'casa', '203.0.113.9', array['ipsum','otra'], 4, 1);
  insert into zones values('cc', 'XX', 1, 256, decode('CB007100CB0071FF', 'hex'))`);
await good('PUT', '/api/settings/data', { ...(await good('GET', '/api/settings')).data, retention: 180 });
await good('POST', '/api/blocks', { value: '203.0.113.50', duration: '7d', reason: 'uno' });
await good('POST', '/api/blocks', { value: '198.51.100.0/24', duration: '30d', reason: 'una red' });
await good('POST', '/api/zones', { kind: 'cc', keys: ['XX'], duration: 'siempre' });
const settings = async () => { const { data, theme, alerts } = await good('GET', '/api/settings'); return JSON.stringify({ data, theme, alerts }); };

let v = await good('GET', '/api/backup');
assert.deepEqual([v.place, v.folder, v.writable, v.plan.on], [null, process.env.FOLDER, true, false]);
assert.ok(v.free > 1e6);
await fails(/dónde guardar/, undefined, 'PUT', '/api/backup/plan', { ...v.plan, on: true });
await fails(/contraseña/i, 'current', 'POST', '/api/backup/place', { kind: 'local' });
assert.equal((await call('PUT', '/api/settings/backup', v.plan)).status, 404);
await good('POST', '/api/backup/place', { kind: 'local', current: PASS });
await good('PUT', '/api/backup/password', { next: 'para las copias', current: PASS });
await good('PUT', '/api/backup/plan', { ...v.plan, keep: 2, parts: ['config', 'blocks', 'history'] });
const before = { tables: await prints(), settings: await settings() };
let t = Date.now();
const first = await copy();
ok(`copia en la carpeta de Radar: ${(first.size / 1e6).toFixed(1)} MB en ${((Date.now() - t) / 1000).toFixed(1)} s, ${before.tables.events.n} intentos`);

// Se estropea todo.
await db.query("delete from events where dport < 5000; update ips set note = 'otra'; truncate detections, lists_seen; insert into audit(actor,action,target) values('admin','bloquear','203.0.113.77')");
await good('PUT', '/api/settings/data', { ...(await good('GET', '/api/settings')).data, retention: 365 });
await good('DELETE', '/api/blocks', { value: '203.0.113.50' });
await good('DELETE', '/api/zones', { kind: 'cc', keys: ['XX'] });
const broken = { tables: await prints(), settings: await settings() };
assert.notDeepEqual(broken, before);
await good('PUT', '/api/backup/password', { next: 'otra distinta', current: PASS });
let r = await open(first.name);
assert.deepEqual([r.ok, r.field], [false, 'password']);
r = await open(first.name, 'para las copias');
assert.deepEqual([r.open.has.blocks, r.open.has.history.events, r.open.has.config.secrets], [{ ips: 2, zones: 1 }, 300000, ['router']]);
await fails(/contraseña/i, 'current', 'POST', '/api/backup/restore', { id: r.open.id, parts: ['config'] });
t = Date.now();
r = await restore(first.name, ['config', 'blocks', 'history'], 'para las copias');
assert.deepEqual([r.wrong, r.blocks.ips, r.blocks.zones], [[], 1, 1]);
const after = await prints();
const [last] = await q("select target, reason from audit order by id desc limit 1"); // recuperar los bloqueos se apunta
assert.deepEqual(last, { target: '203.0.113.50', reason: 'Recuperado de una copia' });
await db.query('delete from audit where id = (select max(id) from audit)');
assert.deepEqual({ tables: await prints(), settings: await settings() }, before);
const blocks = (await good('GET', '/api/blocks')).blocks.map((b) => b.value);
assert.ok(['203.0.113.50', '198.51.100.0/24'].every((x) => blocks.includes(x)), JSON.stringify(blocks));
await db.query("insert into events(ts,ip,proto,sport,dport) values(now(),'203.0.113.1','TCP',1,1)");
ok(`recuperado todo, igual que estaba, en ${((Date.now() - t) / 1000).toFixed(1)} s con el reinicio; ${after.events.n} intentos`);

// Y volver atrás con lo que se guardó antes de recuperar.
r = (await good('GET', '/api/backup/copies')).before;
assert.deepEqual(r.parts, ['config', 'blocks', 'history']);
assert.equal((await raw('GET', `/api/backup/copies/${r.name}`)).status, 400); // lleva claves: no se baja
await restore(r.name, ['config', 'history']);
assert.equal(await settings(), broken.settings);
assert.deepEqual((await prints()).events, broken.tables.events);
ok('vuelta a lo que había antes de recuperar');

// Cuántas se conservan. Lo que no es de este Radar no se toca.
await good('PUT', '/api/backup/plan', { ...(await good('GET', '/api/backup')).plan, parts: ['config'], gzip: false });
const second = await copy(); await wait(1100); const third = await copy();
assert.deepEqual((await list()).map((x) => x.name), [third.name, second.name]);
await good('DELETE', '/api/backup/copies', { name: second.name });
const down = await raw('GET', `/api/backup/copies/${third.name}`);
assert.equal((await down.arrayBuffer()).byteLength, third.size);
for (const name of ['../config/config.json', 'config.json', '..%2Fx']) assert.ok((await call('GET', `/api/backup/copies/${encodeURIComponent(name)}`)).status >= 400);
await fails(/no existe/, undefined, 'DELETE', '/api/backup/copies', { name: '../config/config.json' });
ok('se borran las que sobran');

await good('PUT', '/api/backup/plan', { ...(await good('GET', '/api/backup')).plan, parts: ['config', 'blocks', 'history'], gzip: true });
async function remote(what, v, wrong) {
  for (const [more, want, field] of wrong) { const s = Date.now(); console.log(`   ${JSON.stringify(more)}: ${await fails(want, field, 'POST', '/api/backup/place', { ...v, ...more, current: PASS })} (${Math.round((Date.now() - s) / 1000)} s)`); }
  assert.equal((await good('GET', '/api/backup')).place.kind, place);
  await good('POST', '/api/backup/place', { ...v, current: PASS });
  place = v.kind;
  assert.deepEqual(await list(), []);
  const s = Date.now();
  const c = await copy();
  assert.deepEqual((await list()).map((x) => [x.name, x.size, x.locked, x.own]), [[c.name, c.size, true, true]]);
  const o = await open(c.name);
  assert.equal(o.open?.has.history.events, (await prints()).events.n, o.error);
  assert.equal((await (await raw('GET', `/api/backup/copies/${c.name}`)).arrayBuffer()).byteLength, c.size);
  await wait(1100); await copy(); await wait(1100); const last = await copy();
  const now = await list();
  assert.equal(now.length, 2); assert.equal(now[0].name, last.name);
  await good('DELETE', '/api/backup/copies', { name: now[1].name });
  assert.equal((await list()).length, 1);
  ok(`${what}: probar, tres copias, leer, bajar y borrar en ${Math.round((Date.now() - s) / 1000)} s`);
  return last;
}
let place = 'local';
const dav = await remote('WebDAV', { kind: 'webdav', url: 'http://127.0.0.1:8088/dav', user: 'ana', password: 'clave de ana', folder: 'Copias de Ana/Señal nº 1' }, [
  [{ password: 'otra' }, /usuario o la contraseña/, 'password'], [{ url: 'http://127.0.0.1:9/dav' }, /no acepta/, 'url'], [{ url: 'http://no-existe.invalid/dav' }, /No se encuentra ese equipo/, 'url'],
]);
r = await restore(dav.name, ['history']);
assert.ok(r.history.events > 0);
ok('historial recuperado desde WebDAV');
await remote('carpeta compartida', { kind: 'smb', host: '\\\\127.0.0.1\\copias\\radar\\casa', user: 'ana', password: 'clave de ana' }, [
  [{ password: 'otra' }, /usuario o la contraseña/, 'password'], [{ host: '127.0.0.1', share: 'no-esta' }, /ninguna carpeta compartida/, 'share'], [{ host: '127.0.0.1', share: 'lectura' }, /no se puede escribir/, 'folder'], [{ host: 'no-existe.invalid', share: 'x' }, /No se encuentra ese equipo/, 'host'],
]);

// Una programada: se finge que la última que tocaba aún no se ha hecho.
const state = async (change) => db.query("update state set value = value || $1::jsonb where key = 'backup'", [JSON.stringify(change)]);
await good('PUT', '/api/backup/plan', { ...(await good('GET', '/api/backup')).plan, on: true, every: 'week', days: [1, 2, 3, 4, 5, 6, 7], time: '00:00' });
const until = async (test, what) => { for (let i = 0; ; i++) { assert.ok(i < 100, what); const x = await good('GET', '/api/backup'); if (test(x)) return x; await wait(1000); } };
await state({ mark: new Date(Date.now() - 3 * 864e5) });
v = await until((x) => x.last.auto, 'la programada no se hace');
assert.ok(v.last.ok && new Date(v.next) > new Date(), JSON.stringify(v.last));
ok('la programada se hace sola, y la siguiente es', v.next);
// El destino deja de funcionar.
console.log('PARA-SAMBA');
for (let i = 0; i < 30; i++) { if ((await call('GET', '/api/backup/copies')).status === 400) break; await wait(1000); }
r = await finish(await good('POST', '/api/backup/run', {}));
assert.equal(r.ok, false);
v = await good('GET', '/api/backup');
assert.ok(!v.last.ok && v.last.good, JSON.stringify(v.last));
const [{ value: st }] = await q("select value from state where key = 'backup'");
await state({ mark: new Date(Date.now() - 3 * 864e5), failed: { slot: new Date(new Date().setUTCHours(0, 0, 0, 0)), n: 2, at: new Date(Date.now() - 36e5) } });
await until((x) => x.last.auto && !x.last.ok, 'la programada no falla');
const [{ value: end }] = await q("select value from state where key = 'backup'");
assert.equal(end.failed.n, 3); assert.equal(+new Date(end.mark), +new Date(end.failed.slot));
ok(`el fallo se cuenta y a la tercera se deja: ${end.last.error}`);

// Las nubes, hasta donde se puede sin una cuenta: el permiso lo pide el servicio de verdad y un código falso no vale.
for (const [kind, host, more] of [['onedrive', 'login.microsoftonline.com', {}], ['box', 'account.box.com', {}], ['drive', 'accounts.google.com', { id: '1234-abc.apps.googleusercontent.com', secret: 'GOCSPX-inventado1' }]]) {
  const u = new URL((await good('POST', '/api/backup/account', { kind, ...more })).url);
  assert.ok(u.hostname === host || u.hostname.endsWith('.box.com'), u.hostname);
  if (kind === 'drive') assert.deepEqual([u.searchParams.get('client_id'), u.searchParams.get('scope')], [more.id, 'https://www.googleapis.com/auth/drive.file']);
  assert.match(u.searchParams.get('redirect_uri'), /^http:\/\/(localhost|127\.0\.0\.1):53682\//);
  const e = await fails(/no ha dado el permiso/, 'address', 'POST', '/api/backup/account/finish', { address: `http://localhost:53682/?code=inventado&state=${u.searchParams.get('state')}`, folder: 'Radar', current: PASS });
  ok(`${kind}: pide permiso en ${u.hostname}; con un código falso: ${e}`);
}
assert.equal((await good('GET', '/api/backup')).place.kind, 'smb');
await db.end();
process.exit(0);
