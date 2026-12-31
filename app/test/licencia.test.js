import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { COMPONENTS, SOURCE } from '../public/components.js';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r/g, '');
const notices = read('public/avisos.txt');
test('licencia: la de la web es la del repositorio, entera', (t) => {
  const mine = read('public/licencia.txt');
  assert.match(mine, /GNU AFFERO GENERAL PUBLIC LICENSE\n +Version 3/);
  assert.match(mine, /13\. Remote Network Interaction/);
  assert.equal(JSON.parse(read('package.json')).license, 'AGPL-3.0-or-later');
  if (!fs.existsSync(new URL('../../LICENSE', import.meta.url))) return t.skip('en la imagen solo está la de la web');
  assert.equal(mine, read('../LICENSE'));
});
test('avisos: están todas las dependencias, con licencias compatibles', () => {
  const all = Object.entries(JSON.parse(read('package-lock.json')).packages).filter(([k, v]) => k && !v.dev);
  for (const [dir, v] of all) {
    const name = dir.replace(/^.*node_modules\//, '');
    assert.ok(notices.includes(`--- ${name} ${v.version} (${v.license}) ---`), `falta ${name} ${v.version}: ejecuta npm run avisos`);
    assert.ok(['MIT', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD'].includes(v.license), `${name}: ${v.license}`);
  }
  for (const n of ['Hanken Grotesk', 'Instrument Sans', 'Lucide']) assert.ok(notices.includes(`--- ${n} ---`), n);
});
test('acerca de: cada pieza dice su licencia y el código está enlazado', () => {
  assert.ok(COMPONENTS.every((c) => c.length === 4 && c.every(Boolean)));
  assert.match(SOURCE, /^https:\/\//);
});
