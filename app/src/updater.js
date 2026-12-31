// Poner la última versión de Radar. Solo lo usa main.js, que es quien habla con Docker.
// La web solo puede pedir «actualiza»: aquí se decide qué versión es, siempre la oficial y siempre más nueva que la que hay.
//   1. Con Radar en marcha se descargan la imagen y los ficheros del cambio del código del que ha salido.
//   2. Un contenedor temporal cambia los ficheros y el contenedor de Radar (actualizar.sh). Si no responde, lo deja como estaba.
//   3. El Radar que quede en marcha, el nuevo o el de antes, lee cómo ha acabado y borra el contenedor temporal.
import fs from 'node:fs';
import path from 'node:path';
import { ask, ME } from './docker.js';
import { REPO, VERSION, newer, published, fetchFrom } from './releases.js';

const IMAGE = process.env.RADAR_IMAGE ?? `ghcr.io/${REPO}`; // otra, solo en las pruebas
const FILES = process.env.RADAR_FILES ?? `https://codeload.github.com/${REPO}/tar.gz/`;
// Las herramientas oficiales de Docker. La huella asegura que son siempre estas.
const TOOLS = ['docker', 'sha256:625d9431a9f54c5a2bc90f24f0e1c3d55b1349fd857dd85035f98c2c9acbdd4d']; // 28.5.2-cli
const SOCKET = '/var/run/docker.sock';
const MARK = 'radar.actualiza';
const REVISION = 'org.opencontainers.image.revision';
const isRevision = (r) => /^[0-9a-f]{40}$/.test(r ?? '');
export const helperOf = (self) => `${self}-actualizador`;

const fine = ({ status, body }, what) => {
  if (status >= 400) throw new Error(`${what}: ${body?.message ?? `Docker ha contestado ${status}`}.`.replace(/\.\.$/, '.'));
  return body;
};

// --- ¿Se puede? ---
// Por qué no, en una palabra que la web sabe explicar.
export function whyNot(c, image) {
  const l = c?.Config?.Labels ?? {};
  const folder = l['com.docker.compose.project.working_dir'];
  const files = (l['com.docker.compose.project.config_files'] ?? '').split(',').filter(Boolean);
  if (c?.Config?.Image !== `${IMAGE}:${VERSION}` || !isRevision(image?.Config?.Labels?.[REVISION])) return 'own'; // construida aquí o cambiada
  if (!folder?.startsWith('/') || folder === '/' || l['com.docker.compose.service'] !== 'radar') return 'compose';
  // Con otros ficheros habría que saber cómo se combinan.
  if (!files.includes(`${folder}/compose.yml`) || files.some((f) => ![`${folder}/compose.yml`, `${folder}/compose.override.yml`].includes(f))) return 'files';
  if (l['com.docker.compose.project.environment_file'] && l['com.docker.compose.project.environment_file'] !== `${folder}/.env`) return 'files';
  if (!socketOf(c)) return 'compose';
  return null;
}
const socketOf = (c) => c?.Mounts?.find((m) => m.Destination === SOCKET)?.Source;
let mine = null; // cómo se arrancó este contenedor: no cambia mientras funciona
async function me() {
  if (mine) return mine;
  const c = fine(await ask('GET', `/containers/${ME}/json`), 'No se ha podido mirar el contenedor de Radar');
  const image = fine(await ask('GET', `/images/${encodeURIComponent(c.Image)}/json`), 'No se ha podido mirar la imagen de Radar');
  return (mine = { c, revision: image?.Config?.Labels?.[REVISION], why: whyNot(c, image) });
}

// --- Cómo va y cómo acabó ---
let here = null; // lo que hace este proceso: { id, v, step, done, total }
let away = null; // lo que hace el contenedor temporal
let last = null; // { id, at, ok, v, from, back, error, more, yours }
const FAILED = {
  carpeta: 'no se encuentran los ficheros de Radar en su carpeta', paquete: 'los ficheros descargados no son los de esa versión',
  compose: 'compose.yml tiene cambios tuyos, y se perderían. Pásalos a compose.override.yml y deja el original',
  escribir: 'no se puede escribir en la carpeta de Radar', config: 'compose.override.yml no vale para la versión nueva',
  arranque: 'la versión nueva no ha arrancado', respuesta: 'la versión nueva no respondía',
  parado: 'ni la versión nueva ni la de antes responden. Mira «docker compose logs radar» en el servidor', cortado: 'se ha cortado a medias. Los ficheros de antes están en la carpeta copias',
};
// Lo que ha ido contando el contenedor temporal.
export function readLog(text, running) {
  const lines = String(text ?? '').split(/\r?\n/).map((l) => l.trim());
  const end = lines.findLast((l) => l.startsWith('FIN '))?.split(' ').slice(1).filter(Boolean);
  if (running && !end) return { step: lines.findLast((l) => /^PASO [a-z]+$/.test(l))?.slice(5) ?? 'copiar' };
  const [how, ...rest] = end ?? ['mal', 'cortado'];
  const yours = lines.map((l) => /^TUYO ([\w./-]{1,120})$/.exec(l)?.[1]).filter(Boolean).slice(0, 20);
  if (how === 'bien') return { ok: true, more: rest.filter((s) => /^[\w.-]{1,60}$/.test(s)), yours };
  return { ok: false, back: how === 'vuelta', error: FAILED[rest[0]] ?? 'algo ha fallado' };
}
export async function look(self) {
  if (!self) return { can: false, why: 'compose', job: null, last };
  const { why } = await me();
  if (!here) await follow(helperOf(self));
  const job = here ?? away;
  return { can: !why, why, job: job && { id: job.id, v: job.v ?? null, step: job.step, done: job.done, total: job.total }, last };
}
async function follow(name) {
  const { status, body: h } = await ask('GET', `/containers/${name}/json`);
  const l = h?.Config?.Labels;
  // Recién creado y sin arrancar es que se está preparando, o que se quedó en eso: empezar otra vez lo quita.
  if (status !== 200 || !l?.[MARK] || h.State.Status === 'created') return void (away = null);
  const running = !!h.State.Running;
  const { body: text } = await ask('GET', `/containers/${name}/logs?stdout=1&stderr=1&tail=200`);
  const r = readLog(text, running);
  if (r.step) return void (away = { id: l[MARK], v: l[`${MARK}.a`], step: r.step });
  away = null;
  if (last?.id !== l[MARK]) {
    last = { id: l[MARK], at: new Date().toISOString(), v: l[`${MARK}.a`], from: l[`${MARK}.de`], ...r };
    console.log(`actualizar a la ${last.v}: ${last.ok ? 'hecho' : `${last.error}${last.back ? '. Se ha vuelto a la de antes' : ''}`}`);
    if (!last.ok) for (const x of String(text).split(/\r?\n/).filter((x) => x.startsWith('|'))) console.log(x);
  }
  if (!running) await tidy(name, l);
}
async function tidy(name, labels) {
  await ask('DELETE', `/containers/${name}?v=1&force=1`, { ms: 60e3 });
  if (labels[`${MARK}.trajo`]) await ask('DELETE', `/images/${encodeURIComponent(labels[`${MARK}.trajo`])}`, { ms: 60e3 });
}

// --- Hacerlo ---
// Docker cuenta la descarga capa a capa, y va sabiendo lo que ocupa cada una.
export function counter() {
  const layers = new Map();
  return (m) => {
    const { current, total } = m.progressDetail ?? {};
    if (m.id && /^(Downloading|Download complete|Pull complete|Already exists)/.test(m.status ?? '')) {
      const old = layers.get(m.id) ?? { done: 0, total: 0 };
      layers.set(m.id, m.status === 'Downloading' ? { done: current ?? old.done, total: total ?? old.total } : { done: old.total, total: old.total });
    }
    const all = [...layers.values()];
    return { done: all.reduce((n, l) => n + l.done, 0), total: all.reduce((n, l) => n + l.total, 0) };
  };
}
async function pull(name, tag, say = () => {}) {
  const count = counter();
  let error = null;
  const { status, body } = await ask('POST', `/images/create?fromImage=${encodeURIComponent(name)}&tag=${encodeURIComponent(tag)}`, { ms: 120e3, line: (m) => {
    if (m.error) error = m.error;
    else say(count(m));
  } });
  if (status >= 400 || error) throw new Error(`No se ha podido descargar: ${error ?? body?.message ?? status}.`);
}
export async function run(id, self, changed) {
  if (here || away) return;
  const say = (step, more) => {
    here = { id, v: here?.v, step, ...more };
    changed();
  };
  say('mirar');
  const name = helperOf(self);
  let made = false;
  try {
    const { c, why, revision } = await me();
    if (why) throw new Error('Este Radar no se puede actualizar desde aquí.');
    const [next] = await published();
    if (!next || !newer(next.v, VERSION)) throw new Error('Ya tienes la última versión.');
    here.v = next.v;
    say('descargar');
    await pull(IMAGE, next.v, (n) => say('descargar', n));
    const image = fine(await ask('GET', `/images/${encodeURIComponent(`${IMAGE}:${next.v}`)}/json`), 'No se ha podido mirar la versión descargada');
    const coming = image.Config?.Labels?.[REVISION];
    if (!isRevision(coming)) throw new Error('La versión descargada no dice de qué código sale.');
    say('preparar');
    // También los de la versión puesta: comparándolos se sabe qué ficheros has cambiado tú.
    const files = await Promise.all([coming, revision].map((r) => fetchFrom(FILES + r, { ms: 120e3, max: 60e6 })));
    const tools = TOOLS.join('@');
    const had = (await ask('GET', `/images/${encodeURIComponent(tools)}/json`)).status === 200;
    if (!had) await pull(...TOOLS);
    const folder = c.Config.Labels['com.docker.compose.project.working_dir'];
    const pack = REPO.split('/')[1];
    const env = {
      NUEVA: next.v, ANTES: VERSION, IMAGEN: IMAGE, FICHEROS: `${pack}-${coming}`, FICHEROS_ANTES: `${pack}-${revision}`,
      COMPOSE_PROJECT_NAME: c.Config.Labels['com.docker.compose.project'],
      ...(process.env.RADAR_PLAZO && { PLAZO: process.env.RADAR_PLAZO }), // solo en las pruebas
    };
    await ask('DELETE', `/containers/${name}?v=1&force=1`, { ms: 60e3 }); // el de otra vez, si quedó
    fine(await ask('POST', `/containers/create?name=${name}`, { ms: 60e3, json: {
      Image: tools, Entrypoint: ['sh', '-c', fs.readFileSync(path.join(import.meta.dirname, 'actualizar.sh'), 'utf8')], Cmd: [], WorkingDir: folder, Tty: true,
      Env: Object.entries(env).map(([k, v]) => `${k}=${v}`),
      Labels: { 'com.centurylinklabs.watchtower.enable': 'false', [MARK]: id, [`${MARK}.a`]: next.v, [`${MARK}.de`]: VERSION, ...(!had && { [`${MARK}.trajo`]: tools }) },
      HostConfig: {
        NetworkMode: 'none', LogConfig: { Type: 'json-file', Config: {} }, SecurityOpt: ['no-new-privileges:true'],
        Mounts: [{ Type: 'bind', Source: socketOf(c), Target: SOCKET }, { Type: 'bind', Source: folder, Target: folder }],
      },
    } }), 'No se ha podido preparar el cambio');
    made = true;
    for (const data of files) fine(await ask('PUT', `/containers/${name}/archive?path=/srv`, { ms: 60e3, data }), 'No se han podido preparar los ficheros');
    fine(await ask('POST', `/containers/${name}/start`, { ms: 60e3 }), 'No se ha podido empezar el cambio');
    away = { id, v: next.v, step: 'copiar' }; // desde aquí lo cuenta el contenedor temporal
  } catch (e) {
    if (made) await ask('DELETE', `/containers/${name}?v=1&force=1`).catch(() => {});
    last = { id, at: new Date().toISOString(), ok: false, back: false, v: here.v ?? null, from: VERSION, error: e.message.replace(/\.$/, '') };
    console.error(`actualizar: ${e.message}`);
  }
  here = null;
  changed();
}
