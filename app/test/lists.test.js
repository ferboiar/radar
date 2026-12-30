import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, suspicious, tally, due, holding, isStale, cutters } from '../src/lists.js';
import { CATALOG, cleanUrl, merged } from '../src/lists-catalog.js';
import { fit } from '../src/zones.js';
import { compile } from '../src/gate.js';
import { listsJob } from '../src/jobs.js';
import { outer } from '../src/outside.js';
import { clean } from '../src/settings.js';
import { union, parseTarget, contains, ipNumber } from '../src/net.js';

const range = (...xs) => union(xs.map((x) => parseTarget(x)).map((t) => [t.start, t.end]));

test('listas: se entienden los formatos que usan', () => {
  const r = parse('# nota\n; otra\nAddress,Tags\n45.226.5.13,http\n1.0.164.165      # TH  AS23969\r\n5.6.0.0/16\n2001:db8::1\n::1/128\n\n');
  assert.equal(r.nets, 3);
  assert.equal(r.ips, 65538);
  assert.ok(contains(r.ranges, ipNumber('5.6.7.8')) && !contains(r.ranges, ipNumber('5.7.0.0')));
});
test('listas: las redes que no son de Internet se quitan', () => {
  const r = parse('0.0.0.0/8\n10.0.0.0/8\n100.64.0.0/10\n224.0.0.0/3\n192.168.1.0/24\n8.8.8.8\n');
  assert.deepEqual([r.nets, r.ips], [1, 1]);
  assert.throws(() => parse('10.0.0.0/8\n192.168.0.0/16'), /vacía/);
});
test('listas: una página de error o algo desmedido no se admite', () => {
  assert.throws(() => parse('<html>\n<h1>502</h1>\n</html>'), /no es una lista/);
  assert.throws(() => parse(''), /no es una lista/);
  assert.throws(() => parse(`1.2.3.4\n${'<p>hola</p>\n'.repeat(20)}`), /no es una lista/);
  assert.throws(() => parse('1.2.3.4\n0.0.0.0/1\n'.repeat(400)), /no es una lista/, 'medio Internet en una línea');
  assert.throws(() => parse(Array.from({ length: 60 }, (_, i) => `${i + 20}.0.0.0/8`).join('\n')), /demasiado grande/);
});
test('listas: un cambio brusco se mira dos veces', () => {
  assert.equal(suspicious(1000, 400), true);
  assert.equal(suspicious(1000, 3500), true);
  assert.equal(suspicious(1000, 700), false);
  assert.equal(suspicious(undefined, 5), false);
  assert.equal(suspicious(20, 5), false);
});
test('listas: cuándo toca bajarlas', () => {
  const now = Date.now();
  assert.equal(due(undefined, now), true);
  assert.equal(due({ tried: new Date(now - 11 * 3600e3) }, now), false);
  assert.equal(due({ tried: new Date(now - 13 * 3600e3) }, now), true);
  assert.equal(due({ tried: new Date(now - 2 * 3600e3), error: 'x' }, now), true);
});
test('listas: se cuenta el total y, aparte, cada IP con las listas en que está', () => {
  const lists = { b: range('5.0.0.0/16'), a: range('5.0.0.1', '9.9.9.9') };
  const rows = [
    { day: '2026-12-30', entry: 'casa', ip: '5.0.0.1', n: 3, open: 1 }, { day: '2026-12-30', entry: 'casa', ip: '5.0.0.2', n: 2, open: 0 },
    { day: '2026-12-30', entry: 'casa', ip: '7.7.7.7', n: 10, open: 0 }, { day: '2026-12-30', entry: 'casa', ip: '9.9.9.9', n: 4, open: 0 },
  ];
  assert.deepEqual(tally(rows, lists, range('9.9.9.0/24')), [
    { day: '2026-12-30', entry: 'casa', ip: '0.0.0.0', keys: ['a', 'b'], hits: 19, open: 1 },
    { day: '2026-12-30', entry: 'casa', ip: '5.0.0.1', keys: ['a', 'b'], hits: 3, open: 1 },
    { day: '2026-12-30', entry: 'casa', ip: '5.0.0.2', keys: ['b'], hits: 2, open: 0 },
  ], 'la protegida cuenta en el total, pero no como cortada');
});
test('listas: el catálogo es válido y solo se guarda lo que está en él', () => {
  for (const l of CATALOG) assert.ok(/^[a-z0-9]{1,16}$/.test(l.id) && l.url.startsWith('https://') && l.site.startsWith('https://') && l.what && l.terms, l.id);
  assert.deepEqual(clean('lists', { on: ['ipsum', 'ipsum', 'otra', 7] }), { on: ['ipsum'], cut: {}, edits: {}, own: [], gone: [], auto: true });
  assert.deepEqual(clean('lists', null), { on: [], cut: {}, edits: {}, own: [], gone: [], auto: true });
});
test('listas: tramos, máscaras, comillas y JSON', () => {
  const nets = (text) => { const r = parse(text); return [r.nets, r.ips]; };
  assert.deepEqual(nets('5.0.0.0-5.0.0.255\n6.0.0.0 - 6.0.0.7'), [2, 264]);
  assert.deepEqual(nets('Start\tEnd\tNetmask\n5.0.0.0\t5.0.0.255\t24\t100'), [1, 256], 'como las da DShield');
  assert.deepEqual(nets('5.0.0.0 255.255.255.0'), [1, 256]);
  assert.deepEqual(nets('5.0.0.1 7.7.7.7 443'), [1, 1], 'la segunda es otro dato');
  assert.deepEqual(nets('"5.0.0.1","malo"\n5.0.0.9:8080\n// nota\n{"cidr":"6.0.0.0/24","rir":"ripe"}'), [3, 258]);
  assert.throws(() => parse('5.0.0.0-200.0.0.0\n'.repeat(30)), /no es una lista/, 'medio Internet en un tramo');
  assert.throws(() => parse('5.0.0.9-5.0.0.1'), /no es una lista/);
});
test('listas: solo direcciones HTTPS que salgan a Internet', () => {
  assert.equal(cleanUrl(' https://Ejemplo.net/a.txt?clave=1 '), 'https://ejemplo.net/a.txt?clave=1');
  for (const bad of ['http://ejemplo.net/a', 'https://10.0.0.1/a', 'https://2130706433/', 'https://[::1]/', 'https://nas/a', 'https://nas.lan/a', 'https://u:p@ejemplo.net/', 'https://ejemplo.net:8443/', 'file:///etc/passwd', '', null, 7]) assert.equal(cleanUrl(bad), null, String(bad));
  assert.deepEqual(['8.8.8.8', '192.168.1.10', '127.0.0.1', '0.0.0.0', '100.64.0.1', '2606:4700::1', 'fd00::1', '::1', '::ffff:10.0.0.1', '2002:c0a8:1::'].map(outer), [true, false, false, false, false, true, false, false, false, false]);
});
test('listas: cambiar una de serie, añadir propias y elegir dónde cortan', () => {
  const own = { id: 'own-00c0ffee', name: 'Mía', what: '', url: 'https://ejemplo.net/a' };
  const v = clean('lists', {
    on: ['ipsum', own.id, 'turris'], own: [own, own, { ...own, id: 'ipsum' }, { ...own, id: 'own-1', url: 'http://x' }], edits: { turris: { name: 'Otra', what: 'x', url: 'https://ejemplo.net/b' }, nada: own, ipsum: { name: '', url: 'https://ejemplo.net' } },
    cut: { ipsum: ['casa', 'casa', '../x'], turris: [], cinsscore: ['casa'] },
  });
  assert.deepEqual(v.own, [own]);
  assert.deepEqual(Object.keys(v.edits), ['turris']);
  assert.deepEqual(v.cut, { ipsum: ['casa'] }, 'lo que no se observa no corta');
  const all = merged(v);
  assert.equal(all.length, CATALOG.length + 1);
  const t = all.find((l) => l.id === 'turris');
  assert.deepEqual([t.name, t.url, t.site, t.terms, t.edited], ['Otra', 'https://ejemplo.net/b', null, null, true]);
  assert.equal(all.at(-1).own, true);
  assert.deepEqual(clean('lists', v), v);
});
test('listas: qué corta y dónde', () => {
  const entries = [{ id: 'nas', name: 'NAS', software: 'npm', match: ['/entradas/*'] }, { id: 'casa', name: 'Casa', software: 'iptables', match: ['/logs/router.log'] }, { id: 'miel', name: 'Miel', software: 'cowrie', match: ['x'] }];
  assert.deepEqual(cutters(entries).map((e) => e.id), ['casa', 'nas']);
  const items = [{ id: 'a', cut: range('5.0.0.0/24') }, { id: 'b', cut: range('5.0.0.7') }];
  assert.deepEqual(holding('5.0.0.7', items).map((l) => l.id), ['a', 'b']);
  assert.deepEqual([holding('5.0.1.0', items), holding('2001:db8::1', items)], [[], []]);
  const cut = compile([{ value: '9.9.9.9' }], [], ['5.0.0.0/25'], [{ ranges: range('5.0.0.0/24') }]);
  assert.deepEqual([contains(cut, ipNumber('5.0.0.1')), contains(cut, ipNumber('5.0.0.200')), contains(cut, ipNumber('9.9.9.9'))], [false, true, true], 'en el proxy manda «Nunca bloquear»');
});
test('listas: si no cabe todo en el router, se deja fuera la mayor', () => {
  const big = { name: 'grande', ranges: range('5.0.0.1', '5.0.0.3', '5.0.0.5') };
  const small = { name: 'chica', ranges: range('6.0.0.1') };
  assert.deepEqual(fit([range('7.0.0.0/8')], [big, small], []), { nets: ['5.0.0.1/32', '5.0.0.3/32', '5.0.0.5/32', '6.0.0.1/32', '7.0.0.0/8'], left: [] });
  assert.deepEqual(fit([range('7.0.0.0/8')], [big, small], [], 3), { nets: ['6.0.0.1/32', '7.0.0.0/8'], left: ['grande'] });
  assert.deepEqual(fit([], [small], range('6.0.0.0/24')), { nets: [], left: [] });
});
test('listas: solo se avisa una vez, y solo de las que bloquean', async () => {
  const now = Date.now();
  assert.deepEqual([isStale(new Date(now - 4 * 86400e3), 3), isStale(new Date(now - 2 * 86400e3), 3), isStale(new Date(now - 4 * 86400e3), 7), isStale(undefined, 3)], [true, false, false, false]);
  assert.deepEqual([clean('alerts', {}).lists, clean('alerts', { lists: { on: false, days: 30 } }).lists, clean('alerts', { lists: { days: 5 } }).lists.days], [{ on: true, days: 3 }, { on: false, days: 30 }, 3]);
  const st = { lists: ['a'] };
  await listsJob(st, async () => [{ id: 'a', on: true, cut: ['casa'], stale: true }, { id: 'b', on: true, cut: [], stale: true }, { id: 'c', on: true, cut: ['casa'], stale: false }]);
  assert.deepEqual(st.lists, ['a'], 'la que se observa no cuenta y la ya avisada no se repite');
  await listsJob(st, async () => [{ id: 'a', on: true, cut: ['casa'], stale: false }]);
  assert.deepEqual(st.lists, []);
});
test('listas: las de serie también se pueden quitar, y vuelven', () => {
  const v = clean('lists', { on: ['ipsum', 'turris'], cut: { ipsum: ['casa'] }, gone: ['ipsum', 'ipsum', 'otra', 'own-00000000'], auto: false });
  assert.deepEqual([v.on, v.cut, v.gone, v.auto], [['turris'], {}, ['ipsum'], false], 'quitada, ni se observa ni bloquea');
  assert.equal(merged(v).length, CATALOG.length - 1);
  assert.ok(!merged(v).some((l) => l.id === 'ipsum') && merged(clean('lists', { ...v, gone: [] })).some((l) => l.id === 'ipsum'));
});
