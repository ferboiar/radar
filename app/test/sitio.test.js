import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PAGES } from '../src/manual-pages.js';

// En la imagen no está: solo sirve para publicar el manual.
const tool = new URL('../tools/sitio.mjs', import.meta.url);
const skip = !fs.existsSync(tool);
test('web del manual: está entera y ningún enlace sale de su carpeta ni se rompe', { skip }, async () => {
  const { build, fileOf, HOME } = await import(tool);
  const to = fs.mkdtempSync(path.join(os.tmpdir(), 'sitio-'));
  try {
    assert.equal(build(to), PAGES.length);
    const read = (f) => fs.readFileSync(path.join(to, f), 'utf8');
    const ids = new Map();
    const idsOf = (f) => ids.get(f) ?? ids.set(f, new Set([...read(f).matchAll(/ id="([^"]+)"/g)].map((m) => m[1]))).get(f);
    const base = new URL(HOME).pathname;
    for (const f of [...PAGES.map((p) => fileOf(p.slug)), '404.html']) {
      const html = read(f).replace(/<pre[\s\S]*?<\/pre>/g, '');
      for (const [, attr, raw] of html.matchAll(/ (href|src|data-index)="([^"]*)"/g)) {
        if (/^https:\/\//.test(raw)) continue;
        assert.ok(!raw.startsWith('/') || (f === '404.html' && raw.startsWith(base)), `${f}: ${attr} ${raw}`);
        const [file, id] = raw.replace(base, '').split('#');
        const at = file === '' && !raw.includes(base) ? f : file === './' || file === '' ? 'index.html' : file;
        assert.ok(fs.existsSync(path.join(to, at)), `${f}: ${raw}`);
        if (id) assert.ok(idsOf(at).has(id), `${f}: ${raw}`);
      }
      assert.doesNotMatch(html, /Abrir Radar|data-index="\//, f);
    }
    for (const f of fs.readdirSync(to).filter((x) => /\.(css|js)$/.test(x))) {
      for (const [, u] of read(f).matchAll(/url\(([^)]+)\)|from '([^']+)'/g)) if (u) assert.ok(/^data:/.test(u) || fs.existsSync(path.join(to, u)), `${f}: ${u}`);
      for (const [, u] of read(f).matchAll(/from '\.\/([^']+)'/g)) assert.ok(fs.existsSync(path.join(to, u)), `${f}: ${u}`);
    }
    for (const p of JSON.parse(read('indice.json'))) assert.ok(p.url === './' || fs.existsSync(path.join(to, p.url)), p.url);
    assert.equal(read('sitemap.xml').match(/<loc>/g).length, PAGES.length);
  } finally {
    fs.rmSync(to, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
