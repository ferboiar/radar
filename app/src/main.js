// El proceso principal de Radar. Arranca la web y el colector, los levanta si se caen y es el único que habla con Docker.
// Él es administrador del contenedor, y por eso no hace nada más: ni abre puertos, ni lee registros, ni toca la base de datos.
// Los otros dos van sin privilegios, así que quien entrase en la web no podría llegar a Docker.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import * as docker from './docker.js';
import * as updater from './updater.js';

const ROOT = process.getuid?.() === 0;
const DEV = process.env.RADAR_CONTROL_DEV === '1'; // en desarrollo, con un Docker de mentira
const HERE = import.meta.dirname;
const ONLY = process.env.RADAR_PARTS?.split(','); // en desarrollo, solo la web
const ARGS = process.env.RADAR_NODE_ARGS?.split(' ') ?? []; // en desarrollo, lo que se simula
const BACKUP = process.env.BACKUP_DIR ?? '/backup';
const GRACE = 12e3; // Docker espera 20 segundos antes de cortar, por stop_grace_period en compose.yml
const HEARTBEAT = 20e3;

// --- La web y el colector ---
const parts = Object.fromEntries(['web', 'collector'].filter((n) => !ONLY || ONLY.includes(n)).map((n) => [n, { child: null, wait: 1000, timer: null }]));
let leaving = false;
function launch(name) {
  const p = parts[name];
  const from = Date.now();
  const child = spawn(process.execPath, [...ARGS, path.join(HERE, `${name}.js`)], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], ...(ROOT && { uid: 1000, gid: 1000 }) });
  p.child = child;
  if (name === 'web') child.on('message', (m) => heard(m).catch((e) => console.error('principal:', e.message)));
  let over = false;
  const ended = (why) => {
    if (over) return;
    over = true;
    p.child = null;
    if (leaving || p.stopping) return;
    // Si se cae nada más arrancar, cada vez se espera un poco más.
    p.wait = Date.now() - from > 60e3 ? 1000 : Math.min(p.wait * 2, 30e3);
    if (/EPERM/.test(why)) why = 'faltan SETUID y SETGID en cap_add, en compose.yml';
    console.error(`${name}: se ha parado (${why}). Se vuelve a arrancar en ${p.wait / 1000} s`);
    p.timer = setTimeout(launch, p.wait, name);
  };
  child.on('exit', (code, signal) => ended(signal ?? `código ${code}`)).on('error', (e) => ended(e.message));
}
const halt = (name) => new Promise((done) => {
  const p = parts[name];
  clearTimeout(p.timer);
  if (!p.child) return done();
  p.stopping = true;
  const { child } = p;
  const force = setTimeout(() => child.kill('SIGKILL'), GRACE);
  child.once('exit', () => { clearTimeout(force); p.stopping = false; done(); });
  child.kill('SIGTERM');
});
const restart = () => Promise.all(Object.keys(parts).map(async (name) => {
  await halt(name);
  if (!leaving) launch(name);
}));

// --- Lo que pide la web, y lo que se le cuenta ---
const can = ROOT || DEV; // sin ser administrador no se podría separar a la web de Docker, así que no se usa
const now = { self: null, error: can ? null : 'Radar no tiene permiso para usar Docker.', all: [], list: [], boxes: {}, doing: null, last: null, update: null, folder: null };
const tell = () => { if (parts.web?.child?.connected) parts.web.child.send({ state: now }, () => {}); };
let turn = Promise.resolve();
let said = null; // el último fallo que ya se ha escrito
const report = () => (turn = turn.then(async () => {
  if (can) {
    const seen = await docker.look();
    if (seen.error && seen.error !== now.error) console.error('docker:', seen.error);
    Object.assign(now, seen);
    now.folder ??= seen.error ? null : await docker.folderOf('/backup').catch(() => null);
    now.update = await (seen.error ? Promise.reject() : updater.look(seen.self)).catch((e) => {
      if (e && docker.explain(e) !== said) console.error('actualizar:', (said = docker.explain(e))); // una vez, no cada 20 segundos
      return { can: false, why: 'docker', job: null, last: null };
    });
  }
  tell();
}).catch((e) => console.error('principal:', e.message)));

// Mientras se cambia de versión se mira más a menudo: quien espera lo está viendo.
let soon = null;
const moving = () => {
  if (!soon) soon = setTimeout(() => { soon = null; report().then(() => now.update?.job && moving()); }, 1000);
};
async function heard(m) {
  if (m?.update) {
    if (!/^\w{1,32}$/.test(m.update.id) || !can || now.doing || !now.self) return;
    return updater.run(m.update.id, now.self, moving);
  }
  if (Array.isArray(m?.names)) {
    docker.choose(m.names);
    return report();
  }
  const { id, action, name } = m?.act ?? {};
  // Lo que dice la web no se da por bueno: ni para hacerlo ni para escribirlo en el registro.
  if (!/^\w{1,32}$/.test(id) || !/^[a-z]{1,12}$/.test(action) || (name !== null && !docker.NAME.test(name)) || now.doing || now.update?.job) return;
  now.doing = { id, action, name };
  tell();
  // Reiniciar Radar no necesita a Docker: basta con volver a lanzar sus dos procesos.
  const error = await (async () => {
    if (name === null && action === 'reiniciar') return restart();
    if (!can) throw new Error(now.error);
    return docker.perform(action, name);
  })().then(() => null, docker.explain);
  console.log(`${action} ${name ?? 'Radar'}: ${error ?? 'hecho'}`);
  [now.doing, now.last] = [null, { id, action, name, ok: !error, error }];
  await report();
}

// Al actualizar, la carpeta de las copias aparece a nombre de quien instaló Radar, o del administrador si la crea Docker, y la web no
// podría escribir en ella. Quien sea su dueño puede compartirla con el grupo de Radar: se hace con su usuario, sin permisos de más.
function share(folder) {
  const s = fs.statSync(folder, { throwIfNoEntry: false });
  if (!ROOT || !s || s.uid === 1000 || (s.gid === 1000 && (s.mode & 0o070) === 0o070)) return;
  const code = "const fs = require('node:fs'); const [, d, u] = process.argv; fs.chownSync(d, +u, 1000); fs.chmodSync(d, 0o770)";
  const r = spawnSync(process.execPath, ['-e', code, folder, String(s.uid)], { uid: s.uid, gid: 1000, encoding: 'utf8', timeout: 10e3 });
  if (r.status !== 0) console.error(`copias: Radar no puede escribir en ${folder}: ${/Error: (.*)/.exec(r.stderr ?? '')?.[1] ?? r.error?.message ?? r.status}`);
}
share(BACKUP);
for (const name of Object.keys(parts)) launch(name);
if (can) docker.listen(() => { report(); moving(); });
else console.error('docker:', now.error);
setInterval(report, HEARTBEAT);
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => {
    if (leaving) return;
    leaving = true;
    await Promise.all(Object.keys(parts).map(halt));
    process.exit(0);
  });
}
