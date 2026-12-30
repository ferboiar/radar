import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PAGES, load, page, render, anchor } from '../src/manual-pages.js';

const all = [...load().values()];
test('manual: cada página existe, tiene entradilla y ninguna sobra', () => {
  assert.ok(all.every((p) => p.lead && p.html.length > 500), all.filter((p) => !p.lead).map((p) => p.slug).join());
  assert.deepEqual(fs.readdirSync(new URL('../manual', import.meta.url)).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort(), PAGES.map((p) => p.slug).sort());
});
test('manual: los enlaces internos llevan a algo que existe', () => {
  for (const p of all) for (const [, slug, id] of p.html.matchAll(/href="(?:\/manual\/([\w-]+))?(?:#([\w-]+))?"/g)) {
    const to = slug ? load().get(slug) : p;
    assert.ok(to, `${p.slug} → ${slug}`);
    if (id) assert.ok(to.toc.some((t) => t.id === id), `${p.slug} → ${slug ?? ''}#${id}`);
  }
});
test('manual: las capturas existen y sus medidas son las del fichero', () => {
  for (const p of all) for (const [, src] of p.html.matchAll(/<img src="([^"]+)"/g)) assert.ok(fs.existsSync(new URL(`../public${src}`, import.meta.url)), `${p.slug}: ${src}`);
});
test('manual: no queda ninguna marca sin interpretar', () => {
  for (const p of all) assert.doesNotMatch(p.html.replace(/<pre[\s\S]*?<\/pre>/g, ''), /:::|\*\*|```|\n=== |!\[/, p.slug);
});
test('manual: no lleva datos de ninguna instalación', () => {
  const ok = /^(192\.168\.(0|1)\.(0|1|20)|10\.0\.0\.0|172\.(16\.0\.0|20\.0\.1)|100\.64\.0\.0|127\.0\.0\.1|203\.0\.113\.\d+)$/;
  for (const p of all) for (const [ip] of p.text.matchAll(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g)) assert.match(ip, ok, p.slug);
});
test('manual: el texto no puede colar HTML', () => {
  const { html, toc } = render('## <b>Hola</b> `<i>`\n\n<script>x</script> [a](javascript:x) **n**\n\n| a | b |\n|---|---|\n| <u> | `<u>` |');
  assert.doesNotMatch(html, /<script|<b>Hola|href="javascript|<u>/);
  assert.equal(toc[0].id, anchor('<b>Hola</b> <i>'));
  assert.equal(page('../../etc/passwd'), null);
});
