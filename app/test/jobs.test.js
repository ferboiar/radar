import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { choose, streak, lasting } from '../src/auto.js';
import { clean } from '../src/settings.js';
import { UNDONE } from '../public/history.js';
import { silence, isPeak, weeklyDue } from '../src/jobs.js';
import { ownColors, variables, themeId, THEMES } from '../public/themes.js';

const at = (min) => new Date(Date.UTC(2026, 11, 27, 10, min));
const d = (value, min, scenario = 'radar/escaneo-lento') => ({ value, scenario, created: at(min) });
const base = { need: 2, active: [], audit: [], allow: ['198.51.100.0/24', '192.168.0.0/16'] };
const ips = (list) => list.map((e) => e.ip);

test('bloqueo automático: exige las detecciones pedidas y ordena por insistencia', () => {
  const list = [d('203.0.113.1', 1), d('203.0.113.2', 1), d('203.0.113.2', 2), d('203.0.113.3', 1), d('203.0.113.3', 2), d('203.0.113.3', 3)];
  assert.deepEqual(ips(choose(list, base)), ['203.0.113.3', '203.0.113.2']);
  assert.equal(choose(list, { ...base, need: 1 }).length, 3);
});
test('bloqueo automático: respeta protegidas, redes propias y lo ya bloqueado', () => {
  const list = ['198.51.100.7', '192.168.1.10', '203.0.113.9', '203.0.113.200'].flatMap((ip) => [d(ip, 1), d(ip, 2)]);
  assert.deepEqual(ips(choose(list, { ...base, active: [{ value: '203.0.113.0/25' }] })), ['203.0.113.200']);
});
test('bloqueo automático: lo desbloqueado a mano no vuelve por detecciones anteriores', () => {
  const list = [d('203.0.113.1', 1), d('203.0.113.1', 2)];
  for (const target of ['203.0.113.1', '203.0.113.0/24']) assert.equal(choose(list, { ...base, audit: [{ ts: at(5), target }] }).length, 0);
  assert.equal(choose([...list, d('203.0.113.1', 6), d('203.0.113.1', 7)], { ...base, audit: [{ ts: at(5), target: '203.0.113.1' }] })[0].n, 2);
});
const DAY = 86400e3;
const T0 = Date.UTC(2027, 0, 1);
const row = (day, action, more) => ({ ts: new Date(T0 + day * DAY), action, actor: 'admin', target: '203.0.113.1', duration: null, reason: null, ...more });
const caught = (day, duration = '24h') => row(day, 'bloquear', { actor: 'automático', duration });
const count = (rows, day) => streak(rows, T0 + day * DAY);
test('castigo creciente: cada vez sube un escalón, con tope en tres meses', () => {
  assert.deepEqual([0, 1, 2, 3, 9].map((n) => lasting('24h', n)), ['24h', '7d', '30d', '90d', '90d']);
  assert.deepEqual([0, 1, 4, 5].map((n) => lasting('4h', n)), ['4h', '24h', '90d', '90d']);
  assert.deepEqual([0, 1, 2].map((n) => lasting('30d', n)), ['30d', '90d', '90d']);
  assert.deepEqual([0, 3].map((n) => lasting('1y', n)), ['1y', '1y'], 'un año no se acorta ni se alarga');
});
test('castigo creciente: solo cuentan los bloqueos automáticos', () => {
  assert.equal(count([], 1), 0);
  assert.equal(count([caught(0)], 2), 1);
  assert.equal(count([caught(0), row(2, 'bloquear', { duration: '30d' }), caught(40, '7d')], 50), 2);
});
test('castigo creciente: desbloquear a mano empieza de cero, y deshacerlo lo deja como estaba', () => {
  assert.equal(count([caught(0), caught(3, '7d'), row(4, 'desbloquear')], 5), 0);
  assert.equal(count([caught(0), row(1, 'desbloquear'), caught(3)], 5), 1);
  assert.equal(count([caught(0), caught(3, '7d'), row(4, 'desbloquear'), row(4.1, 'bloquear', { reason: UNDONE })], 5), 2);
});
test('castigo creciente: se olvida a los 90 días de acabar el último bloqueo', () => {
  assert.equal(count([caught(0)], 90.9), 1, 'acabó el día 1');
  assert.equal(count([caught(0)], 91.1), 0);
  assert.equal(count([caught(0, '90d')], 179), 1, 'cuenta desde que acaba, no desde que empieza');
  assert.equal(count([caught(0), caught(95)], 97), 1, 'lo olvidado no vuelve');
});
test('castigo creciente: encendido al instalar; quien ya lo tenía ajustado lo encuentra apagado', () => {
  assert.equal(clean('auto', {}).grow, true);
  assert.equal(clean('auto', { on: true, level: 'media', duration: '30d' }).grow, false);
  assert.equal(clean('auto', { on: true, level: 'media', duration: '24h', grow: true }).grow, true);
  assert.equal(clean('auto', { duration: '90d' }).duration, '24h', 'los tres meses no se eligen');
});
test('aviso de silencio: una vez al caer y otra al volver', () => {
  const now = +at(30);
  assert.equal(silence({ now, routerAt: at(10), sent: false, minutes: 15 }), 'silent');
  assert.equal(silence({ now, routerAt: at(10), sent: true, minutes: 15 }), null);
  assert.equal(silence({ now, routerAt: at(28), sent: true, minutes: 15 }), 'back');
  assert.equal(silence({ now, routerAt: at(28), sent: false, minutes: 15 }), null);
  assert.equal(silence({ now, routerAt: null, sent: false, minutes: 15 }), null);
});
test('aviso de pico: compara con la media y pide un mínimo', () => {
  assert.equal(isPeak({ last10: 300, day: 7200, hours: 24, factor: 5 }), true); // media 50
  assert.equal(isPeak({ last10: 240, day: 7200, hours: 24, factor: 5 }), false);
  assert.equal(isPeak({ last10: 90, day: 144, hours: 24, factor: 5 }), false);
  assert.equal(isPeak({ last10: 900, day: 100, hours: 1, factor: 5 }), false);
});
test('resumen semanal: lunes por la mañana, una vez', () => {
  const monday = new Date(2026, 11, 28, 9, 1);
  assert.equal(weeklyDue(monday, undefined), true);
  assert.equal(weeklyDue(monday, monday.toDateString()), false);
  assert.equal(weeklyDue(new Date(2026, 11, 28, 22, 0), undefined), true, 'si por la mañana estaba apagado, llega más tarde');
  assert.equal(weeklyDue(new Date(2026, 11, 28, 8, 59)), false);
  assert.equal(weeklyDue(new Date(2026, 11, 27, 9, 1)), false);
});
const light = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
test('temas: todos tienen su hoja de estilo y se leen bien', () => {
  for (const [id, { colors: c }] of Object.entries(THEMES)) {
    const css = readFileSync(new URL(`../public/themes/${id}.css`, import.meta.url), 'utf8');
    const own = (v) => css.match(new RegExp(`${v}: (#[0-9a-f]{6})`))?.[1];
    for (const back of ['--sea', '--shelf']) {
      for (const v of ['--ink', '--link']) assert.ok(contrast(c[v], c[back]) >= 4.5, `${id} ${v} ${back}`);
      for (const v of ['--muted', '--error']) assert.ok(contrast(own(v), c[back]) >= 4.5, `${id} ${v} ${back} ${contrast(own(v), c[back])}`);
    }
    for (const back of ['--sea', '--shelf', '--land']) assert.ok(contrast(c['--signal'], c[back]) >= 2.8, `${id} señal ${back}`);
  }
});
test('temas: solo pasan colores válidos', () => {
  assert.deepEqual(ownColors('default', { '--sea': '#0B2239', '--link': '#ABCDEF', '--ink': 'red;}body{display:none', '--otro': '#000000' }), { '--link': '#abcdef' });
  assert.equal(themeId('constructor'), 'default');
  assert.equal(variables('crowdsec', {})['--control'], undefined);
  assert.ok(variables('crowdsec', { '--link': '#ffffff' })['--control']);
});
