// Dentro de la web de prueba de test/geo-live.sh.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { serve, zip } from './mini-geo.mjs';
import { installed, monthOf } from '../src/geo-files.js';
import { pool } from '../src/db.js';
import * as geodb from '../src/geodb.js';

assert.equal(process.env.PGPASSWORD, 'prueba', 'solo contra los contenedores de prueba');
const start = Date.now();
const ok = (t) => console.log('OK', t, `(${Math.round((Date.now() - start) / 1000)} s)`);
let cookie = '';
const call = async (method, path, body) => {
  const r = await fetch('http://127.0.0.1:8120/api' + path, { method, headers: { cookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  cookie ||= r.headers.get('set-cookie')?.split(';')[0] ?? '';
  return { status: r.status, json: await r.json().catch(() => null) };
};
const until = async (what, fn, s = 60) => {
  for (let i = 0; i < s * 2; i++) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await new Promise((r) => setTimeout(r, 500));
  }
  assert.fail(what);
};
await until('la web no arranca', async () => (await call('POST', '/login', { password: 'prueba-local' })).json?.ok);
const real = await installed('/copia');
const month = monthOf(new Date());
assert.equal(real.edition, month, 'la copia tiene que ser la de este mes');
const { url, asked, close } = await serve(Object.fromEntries(['city', 'asn'].map((k) => [`${k}-${month}`, zip(fs.readFileSync(`/copia/${k}.mmdb`))])), { port: 8122 });
ok('base real preparada para servirla');

let g = (await call('GET', '/geo')).json;
assert.deepEqual([g.now, g.writable, g.auto, g.job], [null, true, false, null]);
await pool.query("insert into ips(ip,first_seen,last_seen,total) select ('9.9.' || (n/250) || '.' || (n%250))::inet, now(), now(), 1 from generate_series(0,4999) n");
const r = await call('POST', '/geo/update');
assert.equal(r.status, 202);
await call('POST', '/geo/update'); // otra vez a la vez: no empieza dos
const seen = new Set();
g = await until('no acaba', async () => { const v = (await call('GET', '/geo')).json; if (v.job) seen.add(v.job.step); return !v.job && v.last && v; });
assert.equal(g.last.error, undefined, g.last.error);
assert.deepEqual([g.now.edition, g.last.edition, asked.filter((a) => a.startsWith('GET')).length], [month, month, 2]);
ok(`descargada, comprobada y puesta; pasos vistos: ${[...seen]}`);
await until('el colector no la coge', async () => (await pool.query("select 1 from state where key='collector' and value->>'geo' is not null")).rows[0], 75);
await geodb.load();
const wrong = async () => (await pool.query('select host(ip) ip, cc, asn, city, org from ips')).rows.filter((x) => { const y = geodb.geo(x.ip); return ['cc', 'asn', 'city', 'org'].some((k) => x[k] !== y[k]); }).length;
await until('las IP no se recolocan', async () => (await wrong()) === 0, 30);
const { rows: [n] } = await pool.query('select count(*) as all, count(cc) as cc from ips');
assert.ok(+n.all === 5000 && +n.cc > 1000);
ok(`el colector la usa sin reiniciarse y las ${n.all} IP guardadas coinciden con ella`);
const z = await until('no se preparan las redes', async () => { const { rows: [x] } = await pool.query("select count(*) filter (where kind='cc') cc, count(*) filter (where kind='asn') asn from zones"); return +x.cc > 200 && x; }, 90);
ok(`redes de ${z.cc} países y ${z.asn} operadores`);
await call('POST', '/geo/update');
g = await until('no acaba la segunda', async () => { const v = (await call('GET', '/geo')).json; return !v.job && v.last.edition === null && v; });
assert.ok(g.last.ok && asked.filter((a) => a.startsWith('GET')).length === 2);
assert.equal((await call('PUT', '/settings/geo', { auto: true })).status, 200);
assert.equal((await call('GET', '/geo')).json.auto, true);
ok('con la última puesta no descarga nada');
close();
process.exit(0);
