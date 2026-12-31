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
const { stateOf, check, identify, WARMUP } = await import('../src/containers.js');
const { clean } = await import('../src/settings.js');

after(() => { http.globalAgent.destroy(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

test('contenedores: cómo está cada uno', () => {
  const now = Date.now();
  const up = (ago) => ({ state: 'running', since: new Date(now - ago).toISOString() });
  assert.equal(stateOf(true, undefined, now), 'on');
  assert.equal(stateOf(false, undefined, now), 'mute');
  assert.equal(stateOf(true, up(WARMUP * 2), now), 'on');
  assert.equal(stateOf(false, up(5e3), now), 'starting');
  assert.equal(stateOf(false, up(WARMUP * 2), now), 'mute');
  assert.equal(stateOf(true, { state: 'exited' }, now), 'off', 'manda Docker, aunque la última señal sea reciente');
});
test('contenedores: se reconocen por la conexión que ya usa Radar', () => {
  const c = (name, o = {}) => ({ name, service: '', image: 'x', nets: ['casa'], ips: [], ports: [], ...o });
  const me = c('radar');
  const who = (role, at, list, ips) => identify(role, at, [me, ...list], 'radar', ips);
  assert.equal(who('crowdsec', 'crowdsec', [c('crowdsec'), c('otro')]), 'crowdsec');
  assert.equal(who('crowdsec', 'crowdsec', [c('radar-crowdsec-1', { service: 'crowdsec' })]), 'radar-crowdsec-1', 'por su servicio de Compose');
  assert.equal(who('db', '172.18.0.9', [c('pg', { ips: ['172.18.0.9'] })]), 'pg', 'por su dirección');
  assert.equal(who('db', 'datos', [c('pg', { ips: ['172.18.0.9'] })], ['172.18.0.9']), 'pg', 'por un apodo en la red');
  assert.equal(who('db', 'postgres', [c('postgres', { nets: ['otra'] })]), null, 'uno que se llama igual en otra red no es');
  assert.equal(who('db', 'db', [c('a-db-1', { service: 'db' }), c('b-db-1', { service: 'db' })]), null, 'con dos posibles no elige');
  assert.equal(who('db', '192.168.1.5', [c('pg', { ips: ['172.18.0.9'] })]), null);
  assert.equal(identify('db', 'pg', [c('pg')], null), 'pg', 'sin saber cuál es Radar');
  assert.equal(who('console', '8121', [c('ui', { ports: [8121] }), c('web', { ports: [80] })]), 'ui', 'por el puerto que publica');
  assert.equal(who('console', 'https://ui.casa', [c('ui', { image: 'ghcr.io/x/crowdsec-web-ui:rootless' })]), 'ui', 'por su imagen');
  assert.equal(who('console', '9000', [c('ui')]), null);
  assert.equal(who('console', '8121', [c('crowdsec-web-ui', { nets: ['otra'], ports: [8121] })]), null, 'la de otra instalación no es la suya');
});
test('contenedores: solo se guarda lo que hubo que preguntar', () => {
  assert.deepEqual(clean('containers', { names: { crowdsec: 'cs-1' } }), { picked: {} }, 'los nombres de versiones anteriores ya no valen');
  const { picked } = clean('containers', { picked: { db: { at: '10.0.0.5', name: '' }, crowdsec: { at: '10.0.0.6', name: 'mal nombre' }, web: { at: 'x', name: 'y' }, console: { name: 'z' } } });
  assert.deepEqual(picked, { db: { at: '10.0.0.5', name: '' } });
});
test('contenedores: solo se pregunta por el que falta', () => {
  const s = { self: 'radar', all: ['a', 'cs', 'radar'], error: null };
  const roles = { crowdsec: { name: 'cs', ask: false }, db: { name: null, ask: true }, console: { name: null, ask: true } };
  const fails = (role, name, state = s) => assert.throws(() => check(role, name, roles, state), { name: 'Error' });
  check('db', 'a', roles, s);
  check('db', '', roles, s);
  for (const [role, name] of [['crowdsec', 'a'], ['db', 'radar'], ['db', 'cs'], ['db', '../x'], ['db', undefined], ['constructor', 'a']]) fails(role, name);
  fails('db', 'a', null);
});
test('docker: hace lo que se le pide, solo con los de Radar', async () => {
  docker.choose(['radar', 'crowdsec', '../../images', 7]);
  await docker.perform('parar', 'crowdsec');
  const seen = await docker.look();
  assert.equal(seen.boxes.crowdsec.state, 'exited');
  assert.equal(seen.self, 'radar');
  assert.ok(!seen.boxes['nginx-pm'] && seen.all.includes('nginx-pm'), 'de los demás no dice cómo están');
  assert.deepEqual(seen.list.find((c) => c.name === 'crowdsec-web-ui'), { name: 'crowdsec-web-ui', service: 'crowdsec-web-ui', image: 'prueba/crowdsec-web-ui:1', nets: ['radar_default'], ips: ['172.30.0.5'], ports: [8121] });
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
  fs.mkdirSync(path.join(dir, 'src'));
  for (const f of ['main.js', 'docker.js', 'updater.js', 'releases.js']) fs.copyFileSync(new URL(`../src/${f}`, import.meta.url), path.join(dir, 'src', f));
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module","version":"0.0.1"}');
  fs.writeFileSync(path.join(dir, 'src', 'collector.js'), `import fs from 'node:fs'; const seen = fs.existsSync('caido'); console.log('colector'); if (!seen) { fs.writeFileSync('caido', ''); process.exit(3); } setTimeout(() => fs.writeFileSync('levantado', ''), 300); setInterval(() => {}, 1e3);`);
  // Cada orden, cuando ha acabado la anterior.
  fs.writeFileSync(path.join(dir, 'src', 'web.js'), `import fs from 'node:fs';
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
  const main = spawn(process.execPath, ['src/main.js'], { cwd: dir, env: { ...process.env, RADAR_CONTROL_DEV: '1' } });
  let out = '';
  for (const s of [main.stdout, main.stderr]) s.on('data', (d) => (out += d));
  for (let i = 0; i < 400 && !(/"last":{"id":"c"/.test(out) && out.match(/^colector$/gm)?.length > 2); i++) await new Promise((r) => setTimeout(r, 100));
  const last = (id) => JSON.parse(out.split('\n').findLast((l) => l.startsWith('estado ') && l.includes(`"last":{"id":"${id}"`)).slice(7)).last;
  main.kill();
  await new Promise((r) => main.on('exit', r));
  assert.match(out, /collector: se ha parado \(código 3\)/);
  assert.equal(last('a').ok, true);
  assert.match(last('b').error, /no es de Radar/);
  assert.equal(last('c').ok, true, 'reiniciar Radar lo cuenta la web nueva');
  assert.equal(out.match(/^colector$/gm).length, 3, 'arrancado, levantado tras caerse y reiniciado');
});

test('ni Radar ni su base de datos se pueden parar desde la web', async () => {
  const { actionsFor } = await import('../src/containers.js');
  for (const state of ['on', 'off', 'mute']) for (const role of ['radar', 'db']) assert.deepEqual(actionsFor(role, state), ['reiniciar']);
  assert.deepEqual(actionsFor('crowdsec', 'on'), ['reiniciar', 'parar']);
  assert.deepEqual(actionsFor('console', 'off'), ['arrancar']);
});
test('puesta en marcha: lo que acaba en una orden no puede llevar otra dentro', () => {
  const start = (v) => clean('start', v);
  assert.deepEqual(start({}), { open: false, router: '', extra: [], address: '', folders: { proxy: '', honeypot: '' } }, 'quien ya tenía Radar no la ve');
  for (const address of ['1.1.1.1; reboot', '-oProxyCommand=x', '$(id)', 'a b', '']) assert.equal(start({ address }).address, '', address);
  for (const address of ['192.168.1.1', 'router.lan', 'fritz-box']) assert.equal(start({ address }).address, address);
  assert.deepEqual(start({ router: 'otro', extra: ['honeypot', 'web', 'proxy'], folders: { proxy: '/opt/npm/log/', honeypot: '/a/../etc' } }), { open: false, router: '', extra: ['proxy', 'honeypot'], address: '', folders: { proxy: '/opt/npm/log', honeypot: '' } });
});
