// Lo lanza lists-live.sh: descarga las listas del catálogo y comprueba que se cuentan bien.
import assert from 'node:assert/strict';
import { pool, waitForDb, setState } from '../src/db.js';
import { write, read } from '../src/settings.js';
import { CATALOG } from '../src/lists-catalog.js';
import * as lists from '../src/lists.js';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import * as zones from '../src/zones.js';
import * as gate from '../src/gate.js';
import { contains, ipNumber } from '../src/net.js';

const ok = (...a) => console.log('OK', ...a);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await waitForDb();
await waitForDb(); // las tablas se pueden crear dos veces
await write('entries', { list: [{ id: 'casa', name: 'Casa', software: 'iptables', match: ['/logs/router.log'], guard: true }, { id: 'web', name: 'Web', software: 'npm', match: ['/entradas/web/*'], guard: true }] });
const event = (ip, n, port = 23) => pool.query("insert into events(ts,ip,proto,sport,dport) select now(), $1, 'TCP', 1, $3 from generate_series(1,$2)", [ip, n, port]);
await event('8.8.8.8', 30);
assert.deepEqual(lists.view && (await lists.view()).together, []);
await lists.count();
assert.equal((await pool.query('select count(*)::int n from lists_seen')).rows[0].n, 0, 'sin listas no se cuenta');

const from = Date.now();
await Promise.all(CATALOG.map((l) => lists.choose(l.id, true)));
assert.deepEqual((await read('lists')).on.sort(), CATALOG.map((l) => l.id).sort(), 'activar varias a la vez no pierde ninguna');
let v;
for (let i = 0; i < 90; i++) {
  v = await lists.view();
  if (v.lists.every((l) => !l.busy && (l.at || l.error))) break;
  await wait(500);
}
for (const l of v.lists) console.log(' ', l.name, l.error ?? `${l.nets} redes, ${l.ips} IP`);
assert.ok(v.lists.every((l) => l.at && !l.error), 'alguna no se ha podido descargar');
assert.ok(v.lists.every((l) => l.guess.total === 30 && l.guess.hits === 0));
ok(`descargadas las ${v.lists.length} en ${((Date.now() - from) / 1000).toFixed(1)} s`);

// Una IP que está en IPsum: así se sabe qué esperar.
const { rows: [{ ranges }] } = await pool.query("select ranges from lists where key='ipsum'");
const bad = [24, 16, 8, 0].map((s) => (ranges.readUInt32BE(0) >>> s) & 255).join('.');
const seen = await lists.check(bad);
assert.ok(seen.lists.includes('IPsum, nivel 3') && !seen.safe && seen.checked === CATALOG.length);
assert.equal(await lists.check('no'), null);
await lists.count(); // desde aquí se cuenta
await setState(pool, 'exposure', { ports: [{ proto: 'TCP', from: 443, to: 443 }] });
await Promise.all([event(bad, 5), event(bad, 2, 443), event('8.8.8.8', 13)]);
await pool.query("insert into detections(id,created,ip,scenario,events,source) values (1, now() - interval '3 minutes' + interval '1 second', $1, 'x', 1, '/entradas/web/a.log'), (2, now() - interval '3 minutes' + interval '1 second', $1, 'x', 1, '/logs/router.log')", [bad]);
await wait(1500);
await Promise.all([lists.count(), lists.count()]);
await lists.count();
v = await lists.view();
const [casa, web] = v.lists.find((l) => l.id === 'ipsum').seen;
assert.deepEqual([casa.name, casa.hits, casa.total, casa.ips, casa.open, casa.main], ['Casa', 7, 20, 1, 2, true]);
assert.deepEqual([web.name, web.hits, web.total, web.main], ['Web', 1, 1, false], 'las detecciones del router no se cuentan dos veces');
assert.deepEqual([v.together[0].hits, v.together[0].total], [7, 20]);
assert.equal((await lists.who('ipsum'))[0].ip, bad);
ok('se cuenta una sola vez, por entrada y con los puertos abiertos');

await write('allow', { seeded: true, nets: true, list: [{ value: bad, note: 'prueba' }] });
await event(bad, 4);
await wait(5200); // la lista de «Nunca bloquear» se recuerda unos segundos
await lists.count();
v = await lists.view();
assert.deepEqual([v.together[0].hits, v.together[0].total], [7, 24], 'lo protegido no cuenta como cortado');
assert.equal((await lists.check(bad)).safe, true);
ok('se respeta «Nunca bloquear»');

// --- Cortar ---
const router = async () => gunzipSync((await zones.forRouter()).body).toString().split('\n');
const door = async () => {
  await gate.sync();
  const data = fs.readFileSync(`${process.env.RADAR_GATE}/lista/lista.bin`);
  const body = data.subarray(data.indexOf(10) + 1);
  return Array.from({ length: body.length / 4 }, (_, i) => body.readUInt32LE(i * 4));
};
for (const d of ['lista', 'estado']) fs.mkdirSync(`${process.env.RADAR_GATE}/${d}`, { recursive: true });
assert.deepEqual([(await zones.forRouter()).version, (await door()).length], ['vacia', 0], 'observar no corta');
await assert.rejects(lists.setCut('ipsum', ['otra']), /no se puede bloquear/);
assert.deepEqual(await lists.setCut('ipsum', ['casa', 'web']), { added: ['casa', 'web'], removed: [] });
await lists.setCut('firehol1', ['casa']);
const has = (ranges, ip) => contains(ranges, ipNumber(ip));
assert.equal(has(await door(), bad), false, 'lo protegido no se corta');
await write('allow', { seeded: true, nets: true, list: [] });
await wait(5200);
assert.ok(has(await door(), bad), 'corta en el proxy');
const text = await router();
const [, version, total] = text[0].split(' ');
const nets = text.slice(1, -2);
assert.ok(version !== 'vacia' && nets.length === +total && text.at(-2) === '# fin' && nets.every((n) => /^\d+\.\d+\.\d+\.\d+\/([89]|[12]\d|3[0-2])$/.test(n)), 'el router lo entiende tal cual');
assert.ok(+total > 15000 && !(await zones.applied()).ok && (await zones.applied()).left.length === 0);
assert.deepEqual((await lists.cutting()).find((l) => l.id === 'ipsum').entries.map((e) => e.name), ['Casa', 'Web']);
assert.equal(lists.holding(bad, await lists.cuttingAt('web'))[0].id, 'ipsum');
assert.deepEqual((await lists.view()).lists.find((l) => l.id === 'ipsum').cut, ['casa', 'web']);
ok(`cortan: ${total} redes para el router, ${((await door()).length) / 2} tramos para el proxy`);
for (const l of CATALOG) await lists.setCut(l.id, ['casa', 'web']);
const t0 = performance.now();
const all = await zones.forRouter();
ok(`con las seis: ${all.count} redes, ${(all.body.length / 1e6).toFixed(1)} MB comprimida, preparada en ${Math.round(performance.now() - t0)} ms`);
assert.ok(all.body.length < 8e6 && all.count < 500000);
for (const l of CATALOG) await lists.setCut(l.id, []);
assert.deepEqual([(await zones.forRouter()).version, (await door()).length], ['vacia', 0]);
ok('al dejar de cortar, se vacía');

// --- Añadir, cambiar y quitar ---
const mine = await lists.add({ name: 'DROP', url: 'https://www.spamhaus.org/drop/drop_v4.json', what: '' });
await assert.rejects(lists.add({ name: 'drop', url: 'https://ejemplo.net/a' }), /ese nombre/);
await assert.rejects(lists.add({ name: 'Página', url: 'https://www.iana.org/' }), /no es una lista/);
await lists.setCut(mine.id, ['casa']);
assert.equal((await zones.forRouter()).count, mine.nets);
await lists.edit(mine.id, { name: 'DROP', url: 'https://feeds.dshield.org/block.txt', what: '' });
await wait(50);
assert.ok((await zones.forRouter()).count > 0 && (await lists.cutting())[0].ranges.length / 2 < 30, 'corta con lo de la dirección nueva');
await lists.drop(mine.id);
assert.deepEqual([(await zones.forRouter()).version, (await read('lists')).own.length, (await lists.view()).lists.length], ['vacia', 0, CATALOG.length]);
await lists.edit('turris', { name: 'Turris', url: 'https://www.spamhaus.org/drop/drop_v4.json' });
assert.equal((await lists.sources()).find((x) => x.id === 'turris').nets, mine.nets);
await lists.original('turris');
for (let i = 0; i < 60 && (await lists.sources()).find((x) => x.id === 'turris').nets === mine.nets; i++) await wait(300);
assert.ok((await lists.sources()).find((x) => x.id === 'turris').nets > 3000, 'vuelve a la original');
// --- Quitar una de serie, actualizar a mano y pararlas ---
await lists.setCut('turris', ['casa']);
await lists.drop('turris');
assert.deepEqual([(await zones.forRouter()).version, (await lists.panel()).gone, (await lists.panel()).lists.length], ['vacia', ['Turris Sentinel'], CATALOG.length - 1], 'quitada deja de bloquear');
await lists.recover();
assert.equal((await lists.panel()).lists.find((l) => l.id === 'turris').on, false, 'vuelve apagada');
await lists.choose('turris', true);
for (let i = 0; i < 60 && !(await lists.sources()).find((l) => l.id === 'turris').at; i++) await wait(300);
assert.equal(await lists.updateNow(), 0, 'recién descargadas no se piden otra vez');
await pool.query("update lists set at = now() - interval '4 days', error = 'No se ha podido.' where key = 'ipsum'");
assert.deepEqual((({ stale, error }) => [stale, error])((await lists.sources()).find((l) => l.id === 'ipsum')), [true, 'No se ha podido.']);
assert.equal(await lists.updateNow(), 1, 'la que ha fallado, sí');
assert.equal((await lists.sources()).find((l) => l.id === 'ipsum').busy, true);
for (let i = 0; i < 60 && (await lists.sources()).some((l) => l.busy); i++) await wait(300);
assert.deepEqual((({ stale, error }) => [stale, error])((await lists.sources()).find((l) => l.id === 'ipsum')), [false, null]);
await assert.rejects(lists.updateNow('otra'), /Activa antes/);
await lists.setAuto(false);
assert.deepEqual([(await lists.panel()).auto, (await read('lists')).on.length], [false, CATALOG.length]);
await lists.setAuto(true);
ok('se añaden, se cambian, se quitan, se recuperan y se actualizan a mano');

const real = globalThis.fetch;
const old = (await lists.view()).lists.find((l) => l.id === 'ipsum').nets;
globalThis.fetch = async () => new Response('<html>Error</html>');
await lists.refresh('ipsum');
let l = (await lists.view()).lists.find((x) => x.id === 'ipsum');
assert.ok(/no es una lista/.test(l.error) && l.nets === old);
globalThis.fetch = async () => new Response('1.2.3.4\n5.6.7.8\n');
await lists.refresh('ipsum');
l = (await lists.view()).lists.find((x) => x.id === 'ipsum');
assert.ok(/de golpe/.test(l.error) && l.nets === old);
await pool.query("update lists set odd = now() - interval '3 days' where key='ipsum'");
await lists.refresh('ipsum');
l = (await lists.view()).lists.find((x) => x.id === 'ipsum');
assert.deepEqual([l.nets, l.error], [2, null], 'si sigue así, se acepta');
globalThis.fetch = real;
ok('una descarga mala deja la anterior');

await Promise.all(CATALOG.map((x) => lists.choose(x.id, false)));
await lists.count();
assert.equal((await pool.query('select count(*)::int n from lists')).rows[0].n, 0);
assert.equal((await pool.query("select count(*)::int n from state where key='lists.mark'")).rows[0].n, 0);
assert.equal((await pool.query('select count(*)::int n from zones')).rows[0].n + (await pool.query("select count(*)::int n from state where key='zones'")).rows[0].n, 0, 'nada llega a lo que corta');
ok('al quitarlas no queda nada', `memoria ${Math.round(process.memoryUsage().rss / 1e6)} MB`);
process.exit(0);
