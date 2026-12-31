// Un Docker de mentira con los contenedores de Radar, para probar los botones sin tocar los de verdad. Habla por un socket, como el
// auténtico. Se carga con el proceso principal, y así la interfaz funciona entera en local.
import http from 'node:http';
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
  const [, name, what] = /^\/containers\/([^/]+)\/(\w+)$/.exec(url.pathname) ?? [];
  const b = boxes.get(name);
  if (!b) return send(404, { message: `No such container: ${name}` });
  if (what === 'json') return send(200, { State: { Status: b.state, StartedAt: b.since, FinishedAt: b.ended ?? '0001-01-01T00:00:00Z', ExitCode: 0 } });
  calls.push(`${what} ${name}`);
  await wait(delay.ms);
  if (b.broken) return send(500, { message: b.broken });
  if (what === 'stop') Object.assign(b, { state: 'exited', ended: new Date().toISOString() });
  else Object.assign(b, { state: 'running', since: new Date().toISOString() });
  tell();
  send(204);
}).listen(SOCKET).unref();

process.env.RADAR_DOCKER_SOCKET = SOCKET;
