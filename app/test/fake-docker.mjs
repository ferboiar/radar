// Un Docker de mentira con los contenedores de Radar, para probar los botones sin tocar los de verdad. Habla por un socket, como el
// auténtico. Se carga con el proceso principal, y así la interfaz funciona entera en local.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SOCKET = process.platform === 'win32' ? `\\\\.\\pipe\\radar-docker-${process.pid}` : path.join(os.tmpdir(), `radar-docker-${process.pid}.sock`);
const hours = (h) => new Date(Date.now() - h * 3600e3).toISOString();
let last = 1;
// Por dónde llega a ellos la web de desarrollo. RADAR_FAKE_UNKNOWN=db: ese no se puede reconocer, y Radar lo pregunta.
const AT = { crowdsec: '127.0.0.1', postgresql: /^[\d.]+$/.test(process.env.PGHOST ?? '') && process.env.RADAR_FAKE_UNKNOWN !== 'db' && process.env.PGHOST };
const box = (name, h, id = name) => [name, { id, state: 'running', since: hours(h), ended: null, nets: ['radar_default'], ip: (++last, AT[name] || `172.30.0.${last}`), ports: name === 'crowdsec-web-ui' ? [8121] : [] }];
export const boxes = new Map([box('radar', 3, os.hostname()), box('crowdsec', 51), box('postgresql', 610), box('crowdsec-web-ui', 75), box('nginx-pm', 60)]);
export const calls = [];
export const delay = { ms: 1500 };
const listeners = new Set();
// Cambiar de versión, de mentira: descarga, contenedor temporal y lo que va contando. La versión que sale es siempre mucho más nueva.
const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url)));
const IMAGE = 'ghcr.io/ferboiar/radar';
export const revision = { now: 'a'.repeat(40), next: 'b'.repeat(40) };
// fate: cómo acaba. pace: lo que dura cada paso. labels: los del contenedor de Radar.
export const update = {
  fate: process.env.RADAR_FAKE_FATE ?? 'FIN bien crowdsec', pace: 1500, next: '99.1.0', tools: false, made: null, sent: [], start: 0, revision: revision.now, image: `${IMAGE}:${version}`,
  labels: { 'com.docker.compose.project': 'radar', 'com.docker.compose.service': 'radar', 'com.docker.compose.project.working_dir': '/srv/radar', 'com.docker.compose.project.config_files': '/srv/radar/compose.yml,/srv/radar/compose.override.yml' },
};
const SAYS = ['PASO copiar', 'PASO cambiar', 'PASO comprobar'];
async function updating(req, url, res, send) {
  const u = update;
  const path = decodeURIComponent(url.pathname);
  if (path.startsWith('/images/') && req.method === 'GET') {
    const name = path.slice(8, -5);
    const rev = name === `${IMAGE}:${u.next}` ? revision.next : name === 'mia' ? u.revision : null;
    if (rev || (name.startsWith('docker@') && u.tools)) send(200, { Config: { Labels: rev ? { 'org.opencontainers.image.revision': rev } : {} } });
    else send(404, { message: `No such image: ${name}` });
  } else if (path === '/images/create') {
    calls.push(`pull ${url.searchParams.get('fromImage')}:${url.searchParams.get('tag').slice(0, 14)}`);
    res.writeHead(200);
    if (u.noPull) return res.end(`${JSON.stringify({ error: u.noPull })}\n`), true;
    for (let i = 0; i <= 10; i++) {
      res.write(`${JSON.stringify({ id: 'capa1', status: 'Downloading', progressDetail: { current: i * 6e6, total: 6e7 } })}\n`);
      await wait(u.pace / 5);
    }
    if (url.searchParams.get('fromImage') === 'docker') u.tools = true;
    res.end(`${JSON.stringify({ id: 'capa1', status: 'Pull complete' })}\n`);
  } else if (path === '/containers/create') {
    let text = '';
    for await (const d of req) text += d;
    Object.assign(u, { made: JSON.parse(text), sent: [], start: 0 });
    calls.push(`create ${url.searchParams.get('name')}`);
    send(201, { Id: 'temporal' });
  } else if (/^\/images\//.test(path)) {
    calls.push(`borrar ${path.slice(8, 22)}`);
    send(200, []);
  } else if (path.startsWith('/containers/radar-actualizador')) {
    const step = u.start ? Math.floor((Date.now() - u.start) / u.pace) : -1;
    const ended = step >= SAYS.length;
    if (!u.made) return send(404, { message: 'No such container' }), true;
    if (req.method === 'PUT') {
      const all = [];
      for await (const d of req) all.push(d);
      u.sent.push(Buffer.concat(all).toString());
      send(200);
    } else if (path.endsWith('/start')) {
      u.start = Date.now();
      setTimeout(tell, u.pace * SAYS.length + 10);
      send(204);
    } else if (req.method === 'DELETE') {
      u.made = null;
      calls.push('delete radar-actualizador');
      send(204);
    } else if (path.endsWith('/json')) send(200, { State: { Running: u.start > 0 && !ended, Status: !u.start ? 'created' : ended ? 'exited' : 'running' }, Config: { Labels: u.made.Labels } });
    else res.writeHead(200).end([...SAYS.slice(0, step + 1), ...(ended ? ['| algo que dijo Docker', u.fate] : [])].join('\r\n'));
  } else return false;
  return true;
}
const tell = () => listeners.forEach((r) => r.write('{}\n'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://docker');
  const send = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(body && JSON.stringify(body));
  if (url.pathname === '/events') {
    listeners.add(res.writeHead(200));
    return res.on('close', () => listeners.delete(res)).flushHeaders();
  }
  if (url.pathname === '/containers/json') return send(200, [...boxes].map(([name, b]) => ({ Id: b.id, Names: [`/${name}`], State: b.state, Image: `prueba/${name}:1`, Labels: { 'com.docker.compose.service': b.service ?? name },
    Ports: b.state === 'running' ? b.ports.map((p) => ({ PrivatePort: 1, PublicPort: p })) : [], NetworkSettings: { Networks: Object.fromEntries(b.nets.map((n) => [n, { IPAddress: b.state === 'running' ? b.ip : '' }])) } })));
  if (await updating(req, url, res, send) !== false) return;
  const [, name, what] = /^\/containers\/([^/]+)\/(\w+)$/.exec(url.pathname) ?? [];
  const b = boxes.get(name) ?? [...boxes.values()].find((x) => x.id === name);
  if (!b) return send(404, { message: `No such container: ${name}` });
  if (what === 'json') return send(200, { Image: 'mia', Config: { Image: update.image, Labels: update.labels }, Mounts: [{ Destination: '/var/run/docker.sock', Source: '/var/run/docker.sock' }, { Destination: '/backup', Source: '/srv/radar/backup' }], State: { Status: b.state, StartedAt: b.since, FinishedAt: b.ended ?? '0001-01-01T00:00:00Z', ExitCode: 0 } });
  calls.push(`${what} ${name}`);
  await wait(delay.ms);
  if (b.broken) return send(500, { message: b.broken });
  if (what === 'stop') Object.assign(b, { state: 'exited', ended: new Date().toISOString() });
  else Object.assign(b, { state: 'running', since: new Date().toISOString() });
  tell();
  send(204);
}).listen(SOCKET).unref();

process.env.RADAR_DOCKER_SOCKET = SOCKET;
