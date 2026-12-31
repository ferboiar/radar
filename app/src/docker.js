// Lo que Radar sabe hacer con Docker: mirar, arrancar, parar y reiniciar, y solo los contenedores que usa Radar.
// Solo lo usa main.js. La web no puede: quien manda en Docker manda en el servidor.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';

const SOCKET = process.env.RADAR_DOCKER_SOCKET || '/var/run/docker.sock';
export const NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const ACTIONS = { arrancar: 'start', parar: 'stop?t=30', reiniciar: 'restart?t=30' };

// ms: sin recibir nada. json o data: lo que se manda. line: para las respuestas largas, que llegan línea a línea.
export const ask = (method, url, { ms = 25e3, json, data, line } = {}) => new Promise((done, fail) => {
  const sent = json ? Buffer.from(JSON.stringify(json)) : data;
  const headers = { host: 'docker', ...(sent && { 'content-type': json ? 'application/json' : 'application/x-tar', 'content-length': sent.length }) };
  const req = http.request({ socketPath: SOCKET, method, path: url, headers, timeout: ms }, (res) => {
    let text = '';
    res.setEncoding('utf8').on('data', (d) => {
      text += d;
      if (!line || res.statusCode >= 400) return;
      const lines = text.split('\n');
      text = lines.pop();
      for (const l of lines) if (l.trim()) try { line(JSON.parse(l)); } catch { /* no es para nosotros */ }
    }).on('error', fail).on('aborted', () => fail(new Error('Docker ha cortado la respuesta.'))).on('end', () => {
      let body = null;
      // Los registros de un contenedor no son JSON: van tal cual.
      try { body = JSON.parse(text); } catch { body = text || null; }
      done({ status: res.statusCode, body });
    });
  });
  req.on('timeout', () => req.destroy(new Error('Docker no ha contestado a tiempo.'))).on('error', fail).end(sent);
});
export const explain = (e) => ({
  EACCES: 'Radar no tiene permiso para usar Docker.',
  ENOENT: 'Radar no tiene acceso a Docker.',
  ECONNREFUSED: 'Docker no responde.',
})[e.code] ?? e.message;
const zero = (d) => (!d || d.startsWith('0001') ? null : d);

// Cuál es el contenedor de Radar. El nombre del equipo no basta: puede haberse cambiado, o ser el de otro si comparten red.
export const ME = (() => {
  try { return /\/containers\/([0-9a-f]{64})\//.exec(fs.readFileSync('/proc/self/mountinfo', 'utf8'))?.[1]; } catch { return null; }
})() ?? os.hostname();
// Dónde está en el servidor una carpeta del contenedor de Radar. No cambia mientras funciona.
let mounts = null;
export async function folderOf(inside) {
  mounts ??= (await ask('GET', `/containers/${ME}/json`)).body?.Mounts ?? null;
  return mounts?.find((m) => m.Destination === inside)?.Source ?? null;
}
let names = []; // los que usa Radar: los reconoce la web (containers.js)
export const choose = (list) => (names = (Array.isArray(list) ? list : []).filter((n) => typeof n === 'string' && NAME.test(n)).slice(0, 20));

export async function look() {
  try {
    const { status, body } = await ask('GET', '/containers/json?all=1');
    if (status !== 200 || !Array.isArray(body)) throw new Error(body?.message ?? `Docker ha contestado ${status}.`);
    // De cada uno, lo justo para saber cuál es: cómo se le llama y por dónde se llega a él.
    const named = body.map((c) => {
      const nets = Object.values(c.NetworkSettings?.Networks ?? {});
      return {
        id: c.Id, name: String(c.Names?.[0] ?? '').slice(1), service: c.Labels?.['com.docker.compose.service'] ?? '', image: String(c.Image ?? ''),
        helper: !!c.Labels?.['radar.actualiza'], // el que cambia de versión: solo está mientras dura
        nets: Object.keys(c.NetworkSettings?.Networks ?? {}).filter((n) => !['none', 'host'].includes(n)), ips: nets.flatMap((n) => [n?.IPAddress, n?.GlobalIPv6Address]).filter(Boolean), ports: (c.Ports ?? []).map((p) => p.PublicPort).filter(Boolean),
      };
    }).filter((c) => NAME.test(c.name) && !c.helper);
    const all = named.map((c) => c.name).sort();
    const boxes = {};
    for (const name of names.filter((n) => all.includes(n))) {
      const { body: c } = await ask('GET', `/containers/${name}/json`);
      if (c?.State) boxes[name] = { state: c.State.Status, since: zero(c.State.StartedAt), ended: zero(c.State.FinishedAt) };
    }
    return { self: named.find((c) => c.id.startsWith(ME))?.name ?? null, all, list: named.map(({ id, helper, ...c }) => c), boxes, error: null };
  } catch (e) {
    return { self: null, all: [], list: [], boxes: {}, error: explain(e) };
  }
}
export async function perform(action, name) {
  if (!Object.hasOwn(ACTIONS, action)) throw new Error('Radar no sabe hacer eso.');
  if (!names.includes(name)) throw new Error('Ese contenedor no es de Radar.');
  const { self, boxes, error } = await look();
  if (error) throw new Error(error);
  if (name === self) throw new Error('Radar no puede pararse a sí mismo.');
  // Uno en pausa no puede cerrarse bien: primero se despierta.
  const paused = boxes[name]?.state === 'paused';
  if (paused && action === 'reiniciar') await ask('POST', `/containers/${name}/unpause`, { ms: 30e3 });
  const { status, body } = await ask('POST', `/containers/${name}/${action === 'arrancar' && paused ? 'unpause' : ACTIONS[action]}`, { ms: 90e3 });
  if (status === 404) throw new Error(`No hay ningún contenedor llamado ${name}.`);
  if (status >= 400) throw new Error(body?.message ?? `Docker ha contestado ${status}.`); // 304: ya estaba así
}
// Docker avisa cuando algo cambia, también si se hace desde otro sitio.
export function listen(changed) {
  const again = () => setTimeout(() => listen(changed), 5e3).unref();
  const filters = encodeURIComponent(JSON.stringify({ type: ['container'], event: ['create', 'destroy', 'die', 'pause', 'rename', 'start', 'unpause'] }));
  http.get({ socketPath: SOCKET, path: `/events?filters=${filters}`, headers: { host: 'docker' } }, (res) => {
    let timer = null;
    res.on('data', () => { clearTimeout(timer); timer = setTimeout(changed, 300); }).on('error', () => {}).on('close', again);
  }).on('error', again);
}
