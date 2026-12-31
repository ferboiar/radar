// Las versiones publicadas, de mentira: para revisar en local el aviso, las novedades y el cambio de versión.
import http from 'node:http';
import { update, revision } from './fake-docker.mjs';

// Como bodyOf, de releases.js: cargarlo aquí le haría leer las direcciones antes de cambiarlas.
const body = (title, ...items) => `**${title}**\n\n${items.map((t) => `- ${t}`).join('\n')}\n`;
export const releases = [
  { tag_name: 'v99.1.0', published_at: '2027-02-03T10:00:00Z', body: body('Más claro en el móvil', 'Los filtros caben en una sola línea.', 'El mapa se mueve mejor con el dedo.') },
  { tag_name: 'v100.0.0', prerelease: true, published_at: '2027-02-04T10:00:00Z', body: '' },
  { tag_name: 'v99.0.0', published_at: '2027-01-20T10:00:00Z', body: body('Avisos por correo', 'Los avisos también llegan por correo, si lo configuras en Ajustes, Avisos.', 'Arreglado: el resumen semanal repetía una entrada.') },
  { tag_name: 'v0.1.0', published_at: '2026-12-01T10:00:00Z', body: '' },
];
export const web = { status: 200 };
export const server = http.createServer((req, res) => {
  if (web.status !== 200) return res.writeHead(web.status).end();
  if (req.url === '/releases') return res.end(JSON.stringify(releases));
  if (req.url === `/files/${revision.next}` || req.url === `/files/${revision.now}`) return res.end(`ficheros ${req.url.slice(7, 9)}`);
  res.writeHead(404).end();
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
server.unref();
const at = `http://127.0.0.1:${server.address().port}`;
Object.assign(process.env, { RADAR_RELEASES: `${at}/releases`, RADAR_FILES: `${at}/files/` });
update.next = '99.1.0';
