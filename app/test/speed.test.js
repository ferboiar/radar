// Ficheros comprimidos y conservados, y guardado por lotes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { assets, graph } from '../src/assets.js';
import { aggregate } from '../src/store.js';

test('una página pide de una vez todo el código que usa', () => {
  const src = { 'a.js': "import { x } from './b.js';\nimport {\n  y,\n  z,\n} from './c.js';\n", 'b.js': "export { q } from './c.js';\n", 'c.js': "import { a } from './a.js';\n" };
  assert.deepEqual([...graph('a.js', (f) => src[f])], ['a.js', 'b.js', 'c.js']);
});

test('ficheros: versión, compresión y nada fuera de la carpeta', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-ficheros-'));
  const [root, lib] = [path.join(dir, 'public'), path.join(dir, 'lib')];
  fs.mkdirSync(root);
  fs.mkdirSync(lib);
  const put = (name, text) => fs.writeFileSync(path.join(dir, name), text);
  put('secreto.js', 'secreto');
  put('public/.oculto', 'secreto');
  put('lib/l.js', 'lib');
  put('public/main.js', `import { b } from './b.js';\nimport { P } from './ports.js';\n${'// relleno\n'.repeat(300)}`);
  put('public/b.js', 'export const b = 1;\n');
  put('public/ports.js', 'export const P = 1;\n');
  put('public/index.html', '<head><link rel="stylesheet" href="/theme.css"></head><script src="/lib/l.js"></script><script type="module" src="/main.js"></script>');
  put('public/otra.html', '<head></head>otra');
  const app = express();
  app.use(assets(root, { '/lib/': lib }, { dynamic: ['/ports.js', '/theme.css'] }));
  app.get('/ports.js', (_, res) => res.send('de la sesión'));
  app.use((_, res) => res.status(404).send('no'));
  const server = http.createServer(app).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => { server.close(); server.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); });
  const get = (url, headers = {}) => new Promise((ok, no) => http.get({ port: server.address().port, path: url, headers, agent: false }, (r) => {
    const parts = [];
    r.on('data', (d) => parts.push(d)).on('end', () => ok({ status: r.statusCode, headers: r.headers, body: Buffer.concat(parts) }));
  }).on('error', no));

  const page = (await get('/')).body.toString();
  const at = /\/_\/[0-9a-f]{10}/.exec(page)[0];
  assert.match(page, new RegExp(`modulepreload" href="${at}/b\\.js`));
  assert.match(page, new RegExp(`src="${at}/lib/l\\.js`));
  assert.match(page, /href="\/theme\.css"/, 'el tema depende de los ajustes: no lleva versión');
  assert.equal((await get('/otra')).status, 200);

  const main = await get(`${at}/main.js`, { 'accept-encoding': 'gzip' });
  assert.equal(main.headers['content-encoding'], 'gzip');
  assert.match(main.headers['cache-control'], /immutable/);
  assert.ok(main.body.length < 300);
  assert.equal((await get(`${at}/main.js`)).headers['content-encoding'], undefined, 'sin pedirlo no se comprime');
  assert.equal((await get('/main.js', { 'if-none-match': main.headers.etag })).status, 304);
  assert.equal((await get(`${at}/ports.js`)).body.toString(), 'de la sesión');
  const old = await get('/_/0000000000/main.js');
  assert.deepEqual([old.status, old.headers['cache-control']], [200, 'no-cache'], 'una página abierta antes de actualizar sigue funcionando');
  for (const bad of ['/../secreto.js', '/%2e%2e/secreto.js', '/..%2fsecreto.js', `${at}/..%2fsecreto.js`, '/lib/..%2fsecreto.js', '/.oculto', '/%00', '/%', '/no.js', '/b.js/']) {
    const r = await get(bad);
    assert.ok(r.status === 404 && !r.body.includes('secreto'), bad);
  }
});

test('un lote a caballo de la medianoche separa los días y suma la IP una vez', () => {
  const at = (h, m) => new Date(2026, 11, h, 23 * (h === 28) + 0, m);
  const day = (d) => `2026-12-${d.getDate()}`;
  const hit = (ts, dport) => ({ ts, src: '203.0.113.9', proto: 'TCP', dport });
  const { ips, ports } = aggregate([hit(at(28, 59), 22), hit(at(29, 0), 22), hit(at(29, 1), 22), hit(at(29, 1), 80)], day);
  assert.deepEqual(ips.map((x) => [x.ip, x.n]), [['203.0.113.9', 4]]);
  assert.deepEqual(ports.map((x) => [x.day, x.dport, x.n]), [['2026-12-28', 22, 1], ['2026-12-29', 22, 2], ['2026-12-29', 80, 1]]);
  assert.ok(ips[0].first < ips[0].last);
});
