import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-principal-'));
Object.assign(process.env, { PGHOST: 'postgresql', CONFIG_DIR: dir });
const fake = await import('./fake-docker.mjs');
fake.delay.ms = 20;
const docker = await import('../src/docker.js');
fake.boxes.get('radar').id = docker.ME; // dentro de la imagen, el suyo de verdad
const { stateOf, check, WARMUP } = await import('../src/containers.js');
const { clean } = await import('../src/settings.js');

after(() => { http.globalAgent.destroy(); fs.rmSync(dir, { recursive: true, force: true }); });

test('contenedores: cómo está cada uno', () => {
  const now = Date.now();
  const up = (ago) => ({ state: 'running', since: new Date(now - ago).toISOString() });
  assert.equal(stateOf(true, undefined, now), 'on');
  assert.equal(stateOf(false, undefined, now), 'mute');
  assert.equal(stateOf(true, up(WARMUP * 2), now), 'on');
  assert.equal(stateOf(false, up(5e3), now), 'starting');
  assert.equal(stateOf(false, up(WARMUP * 2), now), 'mute');
  assert.equal(stateOf(true, { state: 'exited' }, now), 'off', 'manda Docker, aunque la última señal sea reciente');
  assert.equal(stateOf(false, null, now), 'missing');
});
test('contenedores: los nombres que faltan son los de la instalación normal, y vacío vale', () => {
  assert.deepEqual(clean('containers', {}).names, { crowdsec: 'crowdsec', db: 'postgresql', console: 'crowdsec-web-ui' });
  const { names } = clean('containers', { names: { db: '', crowdsec: 'cs-1', console: 'mal nombre', web: 'radar-web' } });
  assert.deepEqual(names, { crowdsec: 'cs-1', db: '', console: 'crowdsec-web-ui' }, 'los de versiones anteriores que ya no hay se quitan');
});
test('contenedores: qué nombres se admiten', () => {
  const good = { crowdsec: 'c', db: '', console: 'a' };
  assert.deepEqual(check(good, { all: ['a', 'b', 'c'] }), good);
  const field = (v, o) => { try { check({ ...good, ...v }, o); } catch (e) { return e.field; } };
  assert.equal(field({ crowdsec: '../x' }), 'crowdsec');
  assert.equal(field({ db: 'c' }), 'db', 'dos veces el mismo');
  assert.equal(field({ db: 'nadie' }, { all: ['a', 'b', 'c'] }), 'db');
  assert.equal(field({ db: 'mando' }, { all: null, self: 'mando' }), 'db');
});
test('docker: hace lo que se le pide, solo con los elegidos', async () => {
  docker.choose(['radar', 'crowdsec', '../../images', 7]);
  await docker.perform('parar', 'crowdsec');
  const seen = await docker.look();
  assert.equal(seen.boxes.crowdsec.state, 'exited');
  assert.equal(seen.self, 'radar');
  assert.ok(!seen.boxes['nginx-pm'] && seen.all.includes('nginx-pm'), 'de los demás solo dice el nombre');
  await docker.perform('arrancar', 'crowdsec');
  await docker.perform('reiniciar', 'crowdsec');
  assert.deepEqual(fake.calls, ['stop crowdsec', 'start crowdsec', 'restart crowdsec']);
  fake.calls.length = 0;
  for (const [action, name] of [['parar', 'nginx-pm'], ['parar', 'radar'], ['borrar', 'crowdsec'], ['constructor', 'crowdsec'], ['parar', '../../images'], ['parar', undefined], ['parar', ['crowdsec']]]) await assert.rejects(docker.perform(action, name), `${action} ${name}`);
  assert.deepEqual(fake.calls, [], 'nada de eso llega a Docker');
});
test('docker: dice por qué no ha podido', async () => {
  fake.boxes.get('crowdsec').broken = 'port is already allocated';
  await assert.rejects(docker.perform('reiniciar', 'crowdsec'), /port is already allocated/);
  fake.boxes.get('crowdsec').broken = null;
});
test('principal: lanza las dos partes, levanta la que se cae y obedece a la web', async () => {
  // Una web y un colector de mentira junto al principal de verdad.
  for (const f of ['main.js', 'docker.js']) fs.copyFileSync(new URL(`../src/${f}`, import.meta.url), path.join(dir, f));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  fs.writeFileSync(path.join(dir, 'collector.js'), `import fs from 'node:fs'; const seen = fs.existsSync('caido'); console.log('colector'); if (!seen) { fs.writeFileSync('caido', ''); process.exit(3); } setTimeout(() => fs.writeFileSync('levantado', ''), 300); setInterval(() => {}, 1e3);`);
  // Cada orden, cuando ha acabado la anterior.
  fs.writeFileSync(path.join(dir, 'web.js'), `import fs from 'node:fs';
    const next = { a: { id: 'b', action: 'parar', name: 'nginx-pm' }, b: { id: 'c', action: 'reiniciar', name: null } };
    const asked = new Set();
    const ask = (act) => { if (act?.id === 'c' && !fs.existsSync('levantado')) return setTimeout(ask, 100, act); if (act && !asked.has(act.id)) { asked.add(act.id); process.send({ act }); } };
    process.on('message', ({ state }) => {
      console.log('estado ' + JSON.stringify(state));
      if (state.doing) return;
      if (!state.last) { if (state.boxes.crowdsec) ask({ id: 'a', action: 'parar', name: 'crowdsec' }); } else ask(next[state.last.id]);
    });
    process.send({ names: ['crowdsec'] });`);
  fs.chmodSync(dir, 0o777); // en la imagen el principal es administrador y las dos partes no
  const main = spawn(process.execPath, ['main.js'], { cwd: dir, env: { ...process.env, RADAR_CONTROL_DEV: '1' } });
  let out = '';
  for (const s of [main.stdout, main.stderr]) s.on('data', (d) => (out += d));
  for (let i = 0; i < 400 && !(/"last":{"id":"c"/.test(out) && out.match(/^colector$/gm)?.length > 2); i++) await new Promise((r) => setTimeout(r, 100));
  const last = (id) => JSON.parse(out.split('\n').findLast((l) => l.startsWith('estado ') && l.includes(`"last":{"id":"${id}"`)).slice(7)).last;
  main.kill();
  await new Promise((r) => main.on('exit', r));
  assert.match(out, /collector: se ha parado \(código 3\)/);
  assert.equal(last('a').ok, true);
  assert.match(last('b').error, /no está entre los elegidos/);
  assert.equal(last('c').ok, true, 'reiniciar Radar lo cuenta la web nueva');
  assert.equal(out.match(/^colector$/gm).length, 3, 'arrancado, levantado tras caerse y reiniciado');
});

test('ni Radar ni su base de datos se pueden parar desde la web', async () => {
  const { actionsFor } = await import('../src/containers.js');
  for (const state of ['on', 'off', 'mute']) for (const role of ['radar', 'db']) assert.deepEqual(actionsFor(role, state), ['reiniciar']);
  assert.deepEqual(actionsFor('crowdsec', 'on'), ['reiniciar', 'parar']);
  assert.deepEqual(actionsFor('console', 'off'), ['arrancar']);
});
