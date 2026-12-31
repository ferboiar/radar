import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CHANGELOG } from '../public/changelog.js';

const at = (f) => new URL(`../${f}`, import.meta.url);
test('todos los ficheros dicen la misma versión', (t) => {
  const v = CHANGELOG[0].v;
  const lock = JSON.parse(fs.readFileSync(at('package-lock.json')));
  assert.deepEqual([lock.version, lock.packages[''].version, JSON.parse(fs.readFileSync(at('package.json'))).version], [v, v, v]);
  // Dentro de la imagen no está el resto del repositorio.
  if (!fs.existsSync(at('../compose.yml'))) return t.skip('sin compose.yml');
  assert.match(fs.readFileSync(at('../compose.yml'), 'utf8'), new RegExp(`image: ghcr\\.io/ferboiar/radar:${v.replaceAll('.', '\\.')}$`, 'm'));
});
test('los enlaces y las imágenes de la portada existen', (t) => {
  if (!fs.existsSync(at('../README.md'))) return t.skip('sin README.md');
  for (const page of ['README.md', 'CONTRIBUTING.md', 'SECURITY.md']) {
    for (const [, to] of fs.readFileSync(at(`../${page}`), 'utf8').matchAll(/\]\((?!https?:|#)([^)#]+)/g)) assert.ok(fs.existsSync(at(`../${to}`)), `${page}: ${to}`);
  }
});
