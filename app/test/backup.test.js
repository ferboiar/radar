// Copias de seguridad, sin base de datos: el fichero, cuándo toca, cuáles sobran y los destinos con un rclone de mentira.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-copias-'));
const at = (...p) => path.join(dir, ...p);
for (const d of ['config', 'backup', 'nube']) fs.mkdirSync(at(d));
process.env.CONFIG_DIR = at('config');
process.env.BACKUP_DIR = at('backup');
process.env.RADAR_FAKE_CLOUD = at('nube');
process.env.RADAR_RCLONE = `${process.platform === 'win32' ? 'node' : process.execPath} ${path.relative(process.cwd(), path.join(import.meta.dirname, 'fake-rclone.mjs')).replaceAll('\\', '/')}`;
process.env.RADAR_GRAPH = 'http://127.0.0.1:53691';
process.env.TELEGRAM_BOT_TOKEN = '';
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { writeCopy, readCopy, headOf } = await import('../src/backup-file.js');
const { summary, TABLES } = await import('../src/backup-data.js');
const places = await import('../src/backup-places.js');
const { slots, due } = await import('../src/backup.js');
const { clean } = await import('../src/settings.js');
const config = await import('../src/config.js');

const head = { made: '2026-12-31T04:30:00.000Z', version: '0.34.0', instance: 'abc123', parts: ['config', 'blocks', 'history'], secrets: true };
const rows = Array.from({ length: 5000 }, (_, i) => ['2026-12-30 10:00:00.123456+01', `203.0.113.${i % 250}`, 'TCP', String(i), 'ñandú «raro» \n "x"']);
const lines = [
  { k: 'settings', v: { data: { retention: 30 } } }, { k: 'secrets', v: { telegram: { token: 'secreto-que-no-se-ve' }, router: { key: 'x' }, reputation: {} } },
  { k: 'blocks', v: [{ value: '203.0.113.9' }] }, { k: 'zones', v: [{ kind: 'cc', key: 'XX' }] },
  { k: 'table', name: 'events', cols: ['ts', 'ip', 'proto', 'dport', 'x'] }, { k: 'rows', v: rows }, { k: 'rows', v: rows }, { k: 'table', name: 'pg_authid', cols: ['a'] }, { k: 'rows', v: [['1']] },
];
const all = async (it) => { const out = []; for await (const x of it) out.push(x); return out; };

test('una copia se lee igual que se escribió, comprimida o no y con contraseña o sin ella', async () => {
  const size = {};
  for (const gzip of [false, true]) for (const password of [undefined, 'una contraseña larga']) {
    const f = at(`c-${gzip}-${!!password}`);
    const w = await writeCopy(f, { head, gzip, password, lines });
    assert.equal(w.size, fs.statSync(f).size);
    size[`${gzip}-${!!password}`] = w.size;
    const [h, ...rest] = await all(readCopy(f, password));
    assert.deepEqual([h.version, h.parts, h.locked, h.gzip, h.secrets], ['0.34.0', head.parts, !!password, gzip, true]);
    assert.deepEqual(rest, lines);
    if (process.platform !== 'win32') assert.equal(fs.statSync(f).mode & 0o777, 0o644);
    const raw = fs.readFileSync(f);
    if (password) assert.ok(!raw.includes('secreto-que-no-se-ve') && !raw.includes('203.0.113.9'));
    const { has } = await summary(readCopy(f, password));
    assert.deepEqual(has, { config: { sections: 1, secrets: ['telegram', 'router'] }, blocks: { ips: 1, zones: 1 }, history: { events: 10000 } });
  }
  assert.ok(size['true-false'] < size['false-false'] / 5, 'comprimir sirve de algo');
});
test('sin la contraseña no se abre, y una copia tocada o cortada se descubre', async () => {
  const f = at('cerrada');
  await writeCopy(f, { head, gzip: true, password: 'la buena de verdad', lines });
  await assert.rejects(all(readCopy(f)), { field: 'password' });
  await assert.rejects(all(readCopy(f, 'otra')), { field: 'password' });
  const good = fs.readFileSync(f);
  const broken = (change) => { const b = Buffer.from(good); const r = change(b) ?? b; fs.writeFileSync(at('rota'), r); return all(readCopy(at('rota'), 'la buena de verdad')); };
  const first = good.indexOf(10) + 1;
  await assert.rejects(broken((b) => { b[first + 50] ^= 1; }), /dañada/);
  await assert.rejects(broken((b) => { b[b.length - 1] ^= 1; }), /dañada/);
  await assert.rejects(broken((b) => b.subarray(0, b.length - 200)), /dañada/);
  await assert.rejects(broken((b) => Buffer.from(b.toString('latin1').replace('"0.34.0"', '"0.01.0"'), 'latin1')), /dañada/); // la primera línea también va protegida
  for (const gzip of [true, false]) {
    await writeCopy(at('abierta'), { head, gzip, lines });
    const b = fs.readFileSync(at('abierta'));
    fs.writeFileSync(at('rota'), b.subarray(0, b.length - 90));
    await assert.rejects(all(readCopy(at('rota'))), /dañada/);
    fs.writeFileSync(at('rota'), Buffer.from(b.toString('latin1').replace(/203\.0\.113\.9/, '203.0.113.8'), 'latin1'));
    if (!gzip) await assert.rejects(all(readCopy(at('rota'))), /dañada/);
  }
  fs.writeFileSync(at('rota'), 'esto no es nada\n');
  await assert.rejects(all(readCopy(at('rota'))), /no es una copia/);
  fs.writeFileSync(at('rota'), '{"radar":2,"parts":[]}\n');
  await assert.rejects(all(readCopy(at('rota'))), /más nueva/);
  assert.equal(headOf(Buffer.from('{"radar":1')), null);
});
test('si la lectura de los datos falla, la copia falla con ese motivo', async () => {
  async function* bad() { yield lines[0]; throw new Error('se ha ido la base de datos'); }
  await assert.rejects(writeCopy(at('x'), { head, gzip: true, password: 'una contraseña', lines: bad() }), /se ha ido la base/);
  await assert.rejects(writeCopy(at('no', 'hay'), { head, gzip: true, lines }), { code: 'ENOENT' });
});

const plan = (v) => clean('backup', { on: true, time: '04:30', ...v });
const local = (d) => d && `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
test('cuándo toca: varios días de la semana, un día del mes y el último', () => {
  const thu = new Date(2026, 11, 31, 12, 0); // jueves
  let s = slots(plan({ every: 'week', days: [1, 4] }), thu);
  assert.deepEqual([local(s.last), local(s.next)], ['2026-12-31 4:30', '2027-01-04 4:30']);
  s = slots(plan({ every: 'week', days: [4] }), new Date(2026, 11, 31, 4, 0));
  assert.deepEqual([local(s.last), local(s.next)], ['2026-12-24 4:30', '2026-12-31 4:30']);
  s = slots(plan({ every: 'week', days: [7] }), thu);
  assert.deepEqual([local(s.last), local(s.next)], ['2026-12-27 4:30', '2027-01-03 4:30']);
  s = slots(plan({ every: 'month', day: 31 }), new Date(2027, 1, 10));
  assert.deepEqual([local(s.last), local(s.next)], ['2027-01-31 4:30', '2027-02-28 4:30']);
  s = slots(plan({ every: 'month', day: 1 }), thu);
  assert.deepEqual([local(s.last), local(s.next)], ['2026-12-01 4:30', '2027-01-01 4:30']);
});
test('se hace una vez por turno, también si Radar estaba apagado, y un fallo espera media hora', () => {
  const p = plan({ every: 'week', days: [4] });
  const now = new Date(2026, 11, 31, 9, 0);
  const slot = new Date(2026, 11, 31, 4, 30);
  assert.equal(due(p, {}, now), null);
  assert.equal(+due(p, { mark: new Date(2026, 11, 30) }, now), +slot);
  assert.equal(due(p, { mark: slot }, now), null);
  assert.equal(due({ ...p, on: false }, { mark: new Date(2026, 11, 30) }, now), null);
  const failed = (min) => ({ mark: new Date(2026, 11, 30), failed: { slot: slot.toISOString(), n: 1, at: new Date(+now - min * 60e3) } });
  assert.equal(due(p, failed(10), now), null);
  assert.equal(+due(p, failed(31), now), +slot);
});
test('la programación no admite cualquier cosa', () => {
  assert.deepEqual(clean('backup', {}), { on: false, every: 'week', days: [7], day: 1, time: '04:30', parts: ['config', 'blocks', 'history'], gzip: true, keep: 3 });
  const v = clean('backup', { days: [3, '1', 9, 3, 'x'], day: 40, time: '25:00', parts: ['history', 'otra'], keep: 9 });
  assert.deepEqual([v.days, v.day, v.time, v.parts, v.keep], [[1, 3], 1, '04:30', ['history'], 3]);
});
test('solo sobran las más antiguas de esta instalación', () => {
  const n = (day, who = 'abc123') => places.nameOf(new Date(2026, 11, day, 4, 30), who);
  const list = [n(3), n(1), n(9), n(5), n(2, 'ffffff'), 'fotos.zip', 'radar_2026-12-01_nota.copia', '../radar_2026-12-01_04-30-00_abc123.copia'];
  assert.deepEqual(places.extra(list, 'abc123', 2), [n(3), n(1)]);
  assert.deepEqual(places.extra(list, 'abc123', 5), []);
  assert.deepEqual(places.extra(list, 'abc123', 0), [n(5), n(3), n(1)]); // nunca se queda sin ninguna
});

test('las direcciones se entienden como se escriben en Windows, en un Mac o por partes', () => {
  const p = (v) => places.cleanPlace({ kind: 'smb', user: 'ana', ...v });
  const want = { kind: 'smb', host: 'nas', share: 'copias', folder: 'radar/casa', user: 'ana', domain: '' };
  assert.deepEqual(p({ host: '\\\\nas\\copias\\radar\\casa' }), want);
  assert.deepEqual(p({ host: 'smb://nas/copias/radar/casa/' }), want);
  assert.deepEqual(p({ host: 'nas', share: 'copias', folder: '/radar/casa' }), want);
  assert.deepEqual(p({ host: '192.168.1.10', share: 'copias', user: 'CASA\\ana' }), { ...want, host: '192.168.1.10', folder: '', user: 'ana', domain: 'CASA' });
  for (const [v, field] of [[{ host: 'a b', share: 'x' }, 'host'], [{ host: 'nas' }, 'share'], [{ host: 'nas', share: 'x', folder: '../otra' }, 'folder'], [{ host: 'nas', share: 'x', user: 'a\nb' }, 'user'], [{ host: 'nas', share: 'x', user: '' }, 'user']])
    assert.throws(() => p(v), { field });
  assert.equal(places.cleanPlace({ kind: 'webdav', url: 'https://nube/dav/' }).folder, 'Radar');
  for (const url of ['nube', 'ftp://nube', 'https://ana:clave@nube/']) assert.throws(() => places.cleanPlace({ kind: 'webdav', url }), { field: 'url' });
  assert.throws(() => places.cleanPlace({ kind: 'ftp' }));
});

const { name } = { name: places.nameOf(new Date(2026, 11, 31, 4, 30), 'abc123') };
async function goes(p) {
  await writeCopy(at('backup', 'lista'), { head, gzip: true, lines });
  const whole = fs.readFileSync(at('backup', 'lista'));
  await places.put(p, at('backup', 'lista'), name);
  assert.deepEqual(await places.list(p), [{ name, size: whole.length }]);
  assert.equal(headOf(await places.peek(p, name)).version, '0.34.0');
  await places.get(p, name, at('traida'));
  assert.ok(whole.equals(fs.readFileSync(at('traida'))));
  const read = [];
  for await (const d of places.stream(p, name)) read.push(d);
  assert.ok(whole.equals(Buffer.concat(read)));
  await places.remove(p, name);
  assert.deepEqual(await places.list(p), []);
  await assert.rejects(places.remove(p, name));
}
test('la carpeta de Radar: probarla, guardar, leer y borrar', async () => {
  const p = await places.choose({ kind: 'local' });
  await goes(p);
  assert.ok(!fs.existsSync(at('config', 'rclone.conf')));
  assert.deepEqual(fs.readdirSync(at('backup')), []);
});
test('una carpeta compartida: la contraseña no se enseña y no se manda a otro equipo', async () => {
  const v = { kind: 'smb', host: 'nas', share: 'copias', folder: 'radar', user: 'ana' };
  await assert.rejects(places.choose(v), { field: 'password' });
  for (const [more, field] of [[{ password: 'mala' }, 'password'], [{ password: 'x', host: 'no-existe' }, 'host'], [{ password: 'x', share: 'otra' }, 'share']]) await assert.rejects(places.choose({ ...v, ...more }), { field });
  assert.deepEqual(places.place(), { kind: 'local' }); // si no funciona, sigue el de antes
  const p = await places.choose({ ...v, password: 'la de ana' });
  assert.ok(!JSON.stringify(p).includes('la de ana') && !fs.readFileSync(at('config', 'config.json'), 'utf8').includes('la de ana'));
  await goes(p);
  await places.choose({ ...v, folder: 'otra' }); // mismo equipo y usuario: vale la guardada
  await assert.rejects(places.choose({ ...v, host: 'otro' }), { field: 'password' });
  await assert.rejects(places.choose({ ...v, user: 'luis' }), { field: 'password' });
  assert.deepEqual(fs.readdirSync(at('config')).filter((f) => /nuevo|prueba/.test(f)), []);
});
test('webdav, y el sitio que se acaba', async () => {
  await assert.rejects(places.choose({ kind: 'webdav', url: 'https://no-existe/dav', user: 'ana', password: 'x' }), { field: 'url' });
  await goes(await places.choose({ kind: 'webdav', url: 'https://nube.ejemplo.net/remote.php/dav/files/ana', user: 'ana', password: 'x' }));
  const full = await places.choose({ kind: 'webdav', url: 'https://nube.ejemplo.net/dav', user: 'ana', password: 'x', folder: 'llena' });
  fs.writeFileSync(at('backup', 'lista'), 'x');
  await assert.rejects(places.put(full, at('backup', 'lista'), name), /No queda sitio/);
});
test('conectar una cuenta: se pega la dirección de vuelta y el permiso queda guardado', async (t) => {
  const graph = http.createServer((req, res) => res.end(req.headers.authorization === 'Bearer permiso' ? '{"id":"b!disco","driveType":"personal","owner":{"user":{"displayName":"Ana"}}}' : '{}')).listen(53691, '127.0.0.1');
  t.after(() => graph.close());
  await assert.rejects(places.finish({ address: 'http://localhost:53682/?code=bueno&state=x' }), { field: 'address' }); // sin haber empezado
  const go = async (v, more = '') => new URL((await places.connect(v)).url).searchParams.get('state') + more;
  let state = await go({ kind: 'onedrive' });
  for (const address of ['', 'https://ejemplo.net/?code=bueno&state=x', 'http://localhost:53682/?state=x', 'http://localhost:53682/?error=access_denied']) await assert.rejects(places.finish({ address }), { field: 'address' });
  const p = await places.finish({ address: `http://localhost:53682/?code=bueno&state=${state}`, folder: 'Copias/Radar' });
  assert.deepEqual(p, { kind: 'onedrive', folder: 'Copias/Radar', account: 'Ana' });
  assert.match(fs.readFileSync(at('config', 'rclone.conf'), 'utf8'), /type = onedrive\ntoken = \{.*"refresh_token":"otro".*\}\ndrive_id = b!disco\ndrive_type = personal/);
  await goes(p);
  assert.equal((await places.choose({ kind: 'onedrive', folder: 'Otra' })).account, 'Ana');
  await assert.rejects(places.choose({ kind: 'box' }), /Conecta antes/);
  // Google pide un programa propio, y rclone contesta de otra forma.
  await assert.rejects(places.connect({ kind: 'drive', id: 'x', secret: 'y' }), { field: 'id' });
  state = await go({ kind: 'drive', id: '1234-abc.apps.googleusercontent.com', secret: 'GOCSPX-1234567890' });
  await places.finish({ address: `http://127.0.0.1:53682/?state=${state}&code=bueno&scope=x` });
  assert.match(fs.readFileSync(at('config', 'rclone.conf'), 'utf8'), /type = drive\nscope = drive\.file\nclient_id = 1234-abc/);
  state = await go({ kind: 'box' });
  await assert.rejects(places.finish({ address: `http://localhost:53682/?code=malo&state=${state}` }), { field: 'address' });
  assert.equal(places.place().kind, 'drive');
});
test('los fallos de rclone se dicen en cristiano', () => {
  for (const [text, want, field] of [
    ['CRITICAL: couldn\'t fetch token: invalid_grant: maybe token expired?', /caducado/], ['dial tcp 192.168.1.9:445: connect: connection refused', /no acepta/, 'host'],
    ['dial tcp 192.168.1.9:445: i/o timeout', /No responde/, 'host'], ['response error: Access is denied.', /no se puede escribir/, 'folder'], ['googleapi: Error 403: The user\'s Drive storage quota has been exceeded., storageQuotaExceeded', /sitio/],
    ['Failed to copyto: Update mkParentDir failed: 500 Internal Server Error', /error suyo/],
  ]) { const e = places.explain(text); assert.match(e.message, want); assert.equal(e.field, field); }
  assert.equal(places.explain('2026/12/31 10:00:00 ERROR : algo raro').message, 'algo raro');
});
test('la contraseña de las copias y las tablas que se guardan', () => {
  assert.throws(() => config.cleanBackupPassword('corta'), { field: 'next' });
  // Una tabla nueva tiene que decidirse: o va en la copia, o se apunta aquí por qué no.
  const schema = [...fs.readFileSync(new URL('../src/db.js', import.meta.url), 'utf8').matchAll(/create table if not exists (\w+)/g)].map((m) => m[1]);
  const not = { zones: 'sale de la base de geolocalización', lists: 'se descargan otra vez', intel: 'se vuelve a preguntar', state: 'los ajustes van aparte' };
  assert.deepEqual(schema.filter((x) => !not[x]).sort(), [...TABLES].sort());
});
