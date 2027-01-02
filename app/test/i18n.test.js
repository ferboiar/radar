import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { translator } from '../public/i18n.js';
import { BASE, codes, load, translate, fill, textsCode, langOf } from '../src/i18n.js';
import { widthOf, ROWS, ROOM } from './anchos.js';

const PLURAL = /_(zero|one|two|few|many|other)$/;
const stem = (key) => key.replace(PLURAL, '');
// clave → sus formas: una, o varias si cambia con el número.
function forms(texts) {
  const m = new Map();
  for (const [key, text] of Object.entries(texts)) if (!key.startsWith('_')) m.set(stem(key), [...(m.get(stem(key)) ?? []), text]);
  return m;
}
const holes = (text) => [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((x) => x[1]))].sort().join();
const widest = (list) => Math.max(...list.map(widthOf));
const base = forms(load(BASE));

// Devuelve las traducciones que no caben donde cabe el español.
function tooWide(texts) {
  const sum = (from, row) => row.reduce((n, k) => n + widest(from.get(k)), 0);
  return [...texts].filter(([key, list]) => {
    if (key.includes('.aria.')) return false; // no se ve: lo leen los lectores de pantalla
    if (widest(list) <= widest(base.get(key)) + 0.01) return false;
    if (ROOM.some(([re, room]) => re.test(key) && widest(list) <= room)) return false;
    const rows = ROWS.filter((r) => r.includes(key));
    return !rows.length || rows.some((r) => sum(texts, r) > sum(base, r));
  }).map(([key, list]) => `${key}: «${list.at(-1)}» no cabe donde va «${base.get(key).at(-1)}»`);
}

test('hay español e inglés, y cada idioma dice su nombre', () => {
  assert.ok(codes().includes(BASE) && codes().includes('en-GB'));
  for (const lang of codes()) assert.ok(load(lang)._name, lang);
});

for (const lang of codes()) {
  const texts = load(lang);
  const mine = forms(texts);
  test(`${lang}: están todos los textos y ninguno de más`, () => {
    assert.deepEqual([...mine.keys()].sort(), [...base.keys()].sort());
  });
  test(`${lang}: cada plural tiene las formas que pide el idioma`, () => {
    const rules = new Intl.PluralRules(lang);
    const need = new Set(Array.from({ length: 200 }, (_, n) => rules.select(n)).concat('other'));
    for (const key of Object.keys(texts).filter((k) => PLURAL.test(k))) for (const f of need) assert.ok(texts[`${stem(key)}_${f}`], `${stem(key)}_${f}`);
  });
  test(`${lang}: los huecos son los mismos y no hay HTML`, () => {
    for (const [key, list] of mine) {
      for (const text of list) {
        assert.equal(holes(text), holes(base.get(key)[0]), key);
        assert.doesNotMatch(text, /[<>]|&\w+;/, key);
      }
    }
  });
  if (lang !== BASE) test(`${lang}: nada ocupa más que en español`, () => assert.deepEqual(tooWide(mine), []));
}

test('la prueba del ancho caza lo que no cabe', () => {
  const bad = new Map(base).set('analysis.open_ports', ['Nur die vom Router geöffneten Ports']).set('day.2', ['Mittwochnachmittag']).set('list.less', ['Weniger davon anzeigen']);
  assert.deepEqual(tooWide(bad).map((x) => x.split(':')[0]).sort(), ['analysis.open_ports', 'day.2', 'list.less']);
});

test('lo que piden las páginas existe, y no sobra nada', () => {
  const dir = new URL('../public/', import.meta.url);
  const code = fs.readdirSync(dir).filter((f) => /\.(js|html)$/.test(f) && f !== 'i18n.js').map((f) => fs.readFileSync(new URL(f, dir), 'utf8')).join('\n');
  // Toda cadena que empiece como una clave («heat.…») lo es, también las que se eligen con una condición.
  const spaces = new Set([...base.keys()].filter((k) => k.includes('.')).map((k) => k.split('.')[0]));
  const asked = [...code.matchAll(/'([a-z]+\.[\w.]+)'|\{\{([\w.]+)\}\}/g)].map((x) => x[1] ?? x[2]).filter((k) => k !== 'lang' && !k.endsWith('.js') && (spaces.has(k.split('.')[0]) || code.includes(`{{${k}}}`)));
  assert.ok(asked.includes('heat.busiest_mean') && asked.includes('nav.map'));
  for (const key of asked) assert.ok(base.has(key), key);
  const starts = [...code.matchAll(/\bt\(`([\w.]+\.)\$\{/g)].map((x) => x[1]);
  for (const key of base.keys()) assert.ok(code.includes(`'${key}'`) || code.includes(`{{${key}}}`) || starts.some((s) => key.startsWith(s)), `${key} no se usa`);
});

test('números, plurales y huecos', () => {
  const t = translator({ a_one: '{n} intento', a_other: '{n} intentos', b: 'De {who}: {what}' }, 'es-ES');
  assert.equal(t('a', { n: 1 }), '1 intento');
  assert.equal(t('a', { n: 1234 }), '1.234 intentos');
  assert.equal(t('a', { n: '2' }), '2 intentos', 'la base de datos da los números grandes como texto');
  assert.equal(t('a', { n: 1e6 }), '1.000.000 intentos', 'sin la forma de los millones vale la general');
  assert.equal(t('b', { who: '{what}', what: 'x' }), 'De {what}: x', 'lo que llega de fuera no se vuelve a rellenar');
  const link = {};
  assert.deepEqual(t.nodes('b', { who: link, what: 'x' }), ['De ', link, ': ', 'x']);
  assert.equal(t('no.existe'), 'no.existe');
  assert.equal(translate('en-GB')('unit.attempts', { n: 1234 }), '1,234 attempts');
});

test('la página y el código salen en el idioma pedido, sin poder colar HTML', () => {
  assert.equal(fill('<html lang="{{lang}}"><a>{{nav.map}}</a>', 'en-GB'), '<html lang="en"><a>Map</a>');
  assert.equal(fill('<a>{{nav.map}}</a>', BASE), '<a>Mapa</a>');
  assert.equal(fill('{{<b>}}', BASE), '{{<b>}}');
  assert.doesNotMatch(textsCode(BASE).replaceAll('\\u003c', ''), /</);
  for (const f of fs.readdirSync(new URL('../public/', import.meta.url)).filter((x) => x.endsWith('.html'))) {
    assert.doesNotMatch(fill(fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8'), BASE), /\{\{/, f);
  }
});

test('sin el modo de pruebas siempre es español', () => {
  assert.equal(langOf({ query: { lang: 'en-GB' }, headers: { cookie: 'radar-lang=en-GB' } }, {}), BASE);
});
