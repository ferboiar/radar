import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { CHANGELOG } from '../public/changelog.js';

process.env.CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-version-'));
const fake = await import('./fake-docker.mjs');
const { web, releases } = await import('./fake-releases.mjs');
const docker = await import('../src/docker.js');
fake.boxes.get('radar').id = docker.ME;
fake.update.pace = 40;
const { newer, clean, bodyOf, notesOf, published, VERSION } = await import('../src/releases.js');
const updater = await import('../src/updater.js');
const { due, pendingOf } = await import('../src/version.js');
const { versionJob } = await import('../src/jobs.js');
const settings = await import('../src/settings.js');
after(() => { http.globalAgent.destroy(); fs.rmSync(process.env.CONFIG_DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

test('versiones: cuál es más nueva', () => {
  assert.ok(newer('0.34.0', '0.33.9') && newer('0.33.10', '0.33.9') && newer('1.0.0', '0.99.99'));
  assert.ok(!newer('0.33.0', '0.33.0') && !newer('0.9.0', '0.33.0'));
});
test('versiones: solo cuentan las publicadas de verdad', () => {
  assert.deepEqual(clean(releases).map((r) => r.v), ['99.1.0', '99.0.0', '0.1.0']);
  assert.deepEqual(clean([{ tag_name: 'v1.2.3; rm -rf /' }, { tag_name: 'v1.2' }, { tag_name: 'v9.9.9', draft: true }, null, 3]), []);
  assert.deepEqual(clean({ message: 'otra cosa' }), []);
  assert.deepEqual(pendingOf(clean(releases), '99.0.0').map((r) => r.v), ['99.1.0']);
  assert.deepEqual(pendingOf(undefined), []);
});
test('versiones: las novedades llegan como se escriben', () => {
  const c = CHANGELOG[0];
  assert.deepEqual(notesOf(bodyOf(c)), { title: c.title, items: c.items });
  assert.deepEqual(notesOf(null), { title: '', items: [] });
});
test('versiones: se buscan una vez al día, y antes si falló', () => {
  const now = Date.now();
  const ago = (h) => new Date(now - h * 3600e3).toISOString();
  assert.ok(due(now, { auto: true }) && due(now, { auto: true, tried: ago(25) }) && due(now, { auto: true, tried: ago(1), error: 'x' }));
  assert.ok(!due(now, { auto: false }) && !due(now, { auto: true, tried: ago(5) }) && !due(now, { auto: true, tried: ago(0.5), error: 'x' }));
  assert.deepEqual([settings.clean('update', {}), settings.clean('update', { auto: false })], [{ auto: true }, { auto: false }]);
  assert.equal(settings.clean('alerts', {}).version.on, true);
});
test('versiones: el aviso por Telegram no se repite', async () => {
  const st = { version: '99.1.0' };
  await versionJob(st, async () => pendingOf(clean(releases)));
  await versionJob(st, async () => []);
  assert.equal(st.version, '99.1.0');
});
test('versiones: si GitHub falla se dice', async () => {
  web.status = 500;
  await assert.rejects(published(), /error \(500\)/);
  web.status = 403;
  await assert.rejects(published(), /esperar un rato/);
  web.status = 200;
});

const { whyNot, readLog, counter } = updater;
test('actualizar: quién puede y quién no', () => {
  const good = { Config: { Image: `ghcr.io/ferboiar/radar:${VERSION}`, Labels: fake.update.labels }, Mounts: [{ Destination: '/var/run/docker.sock', Source: '/var/run/docker.sock' }] };
  const image = { Config: { Labels: { 'org.opencontainers.image.revision': fake.revision.now } } };
  const why = (labels = {}, o = {}, img = image) => whyNot({ ...good, ...o, Config: { ...good.Config, ...o.Config, Labels: { ...good.Config.Labels, ...labels } } }, img);
  assert.equal(why(), null);
  assert.equal(why({}, {}, { Config: { Labels: null } }), 'own', 'construida aquí');
  assert.equal(why({}, { Config: { Image: `radar:${VERSION}` } }), 'own');
  assert.equal(why({ 'com.docker.compose.project.working_dir': undefined }), 'compose');
  assert.equal(why({ 'com.docker.compose.project.working_dir': 'C:\\radar' }), 'compose');
  assert.equal(why({ 'com.docker.compose.project.config_files': '/srv/radar/compose.yml,/srv/radar/otro.yml' }), 'files');
  assert.equal(why({ 'com.docker.compose.project.environment_file': '/etc/radar.env' }), 'files');
  assert.equal(why({}, { Mounts: [] }), 'compose');
});
test('actualizar: lo que cuenta el contenedor temporal', () => {
  assert.deepEqual(readLog('', true), { step: 'copiar' });
  assert.deepEqual(readLog('PASO copiar\r\nPASO cambiar\r\n', true), { step: 'cambiar' });
  assert.deepEqual(readLog('PASO copiar\r\nTUYO crowdsec/acquis.yaml\r\nPASO comprobar\r\nFIN bien crowdsec $(x) \r\n', false), { ok: true, more: ['crowdsec'], yours: ['crowdsec/acquis.yaml'] });
  assert.deepEqual(readLog('PASO volver\nFIN vuelta respuesta', false), { ok: false, back: true, error: 'la versión nueva no respondía' });
  assert.match(readLog('PASO cambiar', false).error, /se ha cortado/);
});
test('actualizar: por dónde va la descarga', () => {
  const count = counter();
  count({ id: 'a', status: 'Downloading', progressDetail: { current: 5, total: 10 } });
  assert.deepEqual(count({ id: 'b', status: 'Downloading', progressDetail: { current: 1, total: 20 } }), { done: 6, total: 30 });
  assert.deepEqual(count({ id: 'b', status: 'Download complete', progressDetail: {} }), { done: 25, total: 30 });
  assert.deepEqual(count({ id: '0.33.0', status: 'Pulling from ferboiar/radar' }), { done: 25, total: 30 });
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function whole(id) {
  fake.calls.length = 0;
  const steps = new Set();
  // De una en una, como main.js: a la vez, una respuesta vieja taparía a la nueva.
  let turn = Promise.resolve();
  const see = () => (turn = turn.then(async () => { const u = await updater.look('radar'); if (u.job) steps.add(u.job.step); return u; }));
  await updater.run(id, 'radar', () => { see(); });
  let u;
  for (let i = 0; i < 100; i++) {
    u = await see();
    if (u.last?.id === id && !u.job && !fake.update.made) break; // y ya recogido
    await wait(15);
  }
  return { ...u, steps: [...steps] };
}
test('actualizar: entera, con la versión que elige el proceso principal', async () => {
  assert.equal((await updater.look('radar')).can, true);
  fake.update.pace = 250; // los pasos se miran cada poco: que ninguno dure menos que una mirada lenta
  const u = await whole('uno');
  fake.update.pace = 40;
  assert.deepEqual([u.last.ok, u.last.v, u.last.from, u.last.more], [true, '99.1.0', VERSION, ['crowdsec']]);
  assert.deepEqual(u.steps, ['mirar', 'descargar', 'preparar', 'copiar', 'cambiar', 'comprobar']);
  assert.deepEqual(fake.calls, ['pull ghcr.io/ferboiar/radar:99.1.0', 'pull docker:sha256:625d943', 'create radar-actualizador', 'delete radar-actualizador', 'borrar docker@sha256:']);
  assert.deepEqual(fake.update.sent, ['ficheros bb', 'ficheros aa'], 'los de la versión nueva y los de la puesta');
});
test('actualizar: el contenedor temporal tiene lo justo', async () => {
  fake.update.pace = 400;
  const running = updater.run('dos', 'radar', () => {});
  await updater.run('otra', 'radar', () => {}); // a la vez, no hace nada
  await running;
  const { Env, HostConfig, WorkingDir, Labels, Image, Entrypoint } = fake.update.made;
  assert.match(Image, /^docker@sha256:[0-9a-f]{64}$/);
  assert.equal(Entrypoint[2], fs.readFileSync(new URL('../src/actualizar.sh', import.meta.url), 'utf8'));
  assert.deepEqual([WorkingDir, HostConfig.NetworkMode, HostConfig.Mounts.map((m) => m.Target)], ['/srv/radar', 'none', ['/var/run/docker.sock', '/srv/radar']]);
  assert.ok(Env.includes('NUEVA=99.1.0') && Env.includes(`ANTES=${VERSION}`) && Labels['radar.actualiza'] === 'dos');
  assert.ok(!(await docker.look()).all.includes('radar-actualizador'));
  fake.update.pace = 40;
  await wait(200);
  assert.equal((await updater.look('radar')).last.id, 'dos');
});
test('actualizar: los fallos se cuentan y no dejan nada', async () => {
  fake.update.fate = 'FIN vuelta respuesta';
  assert.deepEqual([(await whole('tres')).last].map((l) => [l.ok, l.back, l.error]), [[false, true, 'la versión nueva no respondía']]);
  fake.update.noPull = 'no space left on device';
  let { last } = await whole('cuatro');
  assert.match(last.error, /no space left/);
  assert.deepEqual([last.ok, last.back, fake.update.made], [false, false, null]);
  delete fake.update.noPull;
  web.status = 500;
  ({ last } = await whole('cinco'));
  assert.match(last.error, /GitHub ha respondido/);
  assert.ok(!fake.calls.some((c) => c.startsWith('pull')));
  web.status = 200;
});

// El guion, con un Docker de mentira y ficheros de verdad.
const sh = process.platform !== 'win32'; // en Windows tarda minutos
test('actualizar: el guion cambia los ficheros y sabe volver', { skip: !sh && 'solo en Linux' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-guion-'));
  const put = (f, text) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), text); };
  const get = (f) => { try { return fs.readFileSync(path.join(root, f), 'utf8'); } catch { return null; } };
  const compose = (v) => `services:\n  radar:\n    image: x/radar:${v}\n`;
  const script = fs.readFileSync(new URL('../src/actualizar.sh', import.meta.url), 'utf8').replaceAll('/srv/', '../srv/').replaceAll('/tmp/', '../tmp/').replaceAll('sleep 3', ':');
  // Responde la versión que diga compose.yml, salvo la que esté en MALA.
  put('bin/docker', `#!/bin/sh
v=$(sed -n 's#.*/radar:##p' compose.yml)
case "$*" in
  *"config --hash"*) echo "radar x$v"; echo "crowdsec c$CS$v" | sed "s/c1.*/c1/" ;;
  "compose ps"*) echo abc ;;
  *".Config.Image"*) echo "x/radar:$v" ;;
  *healthz*) [ "$v" != "$MALA" ] ;;
esac
`);
  fs.chmodSync(path.join(root, 'bin/docker'), 0o755);
  const go = (env = {}) => {
    const r = spawnSync('sh', ['-c', script], { cwd: path.join(root, 'casa'), encoding: 'utf8', timeout: 25e3, env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PATH')), PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}`, NUEVA: '2.0.0', ANTES: '1.0.0', IMAGEN: 'x/radar', FICHEROS: 'n', FICHEROS_ANTES: 'v', PLAZO: '5', CS: '1', ...env } });
    return r.stdout.trim().split(/\r?\n/).filter((l) => !l.startsWith('|'));
  };
  const reset = () => {
    for (const d of ['casa', 'srv', 'tmp']) fs.rmSync(path.join(root, d), { recursive: true, force: true });
    fs.mkdirSync(path.join(root, 'tmp'));
    for (const [d, v] of [['casa', '1.0.0'], ['srv/v', '1.0.0'], ['srv/n', '2.0.0']]) put(`${d}/compose.yml`, compose(v));
    for (const d of ['casa', 'srv/v']) for (const f of ['app/a.js', 'quieto', 'tocado', 'chocan', 'sobra', 'sobra-tocado']) put(`${d}/${f}`, 'viejo');
    for (const f of ['app/a.js', 'chocan', 'nuevo/b.js']) put(`srv/n/${f}`, 'nuevo');
    for (const f of ['quieto', 'tocado']) put(`srv/n/${f}`, 'viejo');
    for (const f of ['tocado', 'chocan', 'sobra-tocado']) put(`casa/${f}`, 'mío');
    put('casa/.env', 'CLAVE=1');
    put('srv/n/.github/x', 'no');
  };
  reset();
  assert.deepEqual(go(), ['PASO copiar', 'TUYO chocan', 'PASO cambiar', 'PASO comprobar', 'FIN bien']);
  assert.deepEqual(['compose.yml', 'app/a.js', 'nuevo/b.js', 'quieto', 'tocado', 'chocan', 'sobra', 'sobra-tocado', '.env', '.github/x'].map((f) => get(`casa/${f}`)), [compose('2.0.0'), 'nuevo', 'nuevo', 'viejo', 'mío', 'nuevo', null, 'mío', 'CLAVE=1', null]);
  assert.deepEqual([get('casa/copias/antes-de-2.0.0/chocan'), get('casa/copias/antes-de-2.0.0/app/a.js')], ['mío', 'viejo']);
  reset();
  assert.equal(go({ CS: '2' }).at(-1), 'FIN bien crowdsec', 'dice qué más cambia');
  reset();
  assert.deepEqual(go({ MALA: '2.0.0' }), ['PASO copiar', 'TUYO chocan', 'PASO cambiar', 'PASO comprobar', 'PASO volver', 'FIN vuelta respuesta']);
  assert.deepEqual(['compose.yml', 'app/a.js', 'nuevo/b.js', 'tocado', 'chocan', 'sobra'].map((f) => get(`casa/${f}`)), [compose('1.0.0'), 'viejo', null, 'mío', 'mío', 'viejo']);
  reset();
  put('casa/compose.yml', `${compose('1.0.0')}# mío\n`);
  assert.deepEqual([go().at(-1), get('casa/app/a.js')], ['FIN mal compose', 'viejo'], 'con un compose.yml cambiado no toca nada');
  fs.rmSync(root, { recursive: true, force: true });
});
