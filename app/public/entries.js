// Entradas: cada sitio por el que llega tráfico de Internet (un router, un proxy inverso, un honeypot…).
// CrowdSec dice de qué registro salió cada detección; con eso se sabe a qué entrada pertenece.
export const KINDS = { router: 'Router o cortafuegos', proxy: 'Proxy inverso o web', honeypot: 'Honeypot', other: 'Otro' };
// Lo que CrowdSec necesita para leer cada programa: su colección, el tipo de registro y un fichero de ejemplo.
export const SOFTWARE = {
  iptables: { name: 'OpenWrt u otro Linux (iptables)', kind: 'router', collection: 'crowdsecurity/iptables', type: 'syslog', file: '*.log' },
  mikrotik: { name: 'MikroTik', kind: 'router', collection: 'a1ad/mikrotik', type: 'mikrotik', file: '*.log' },
  npm: { name: 'Nginx Proxy Manager', kind: 'proxy', collection: 'crowdsecurity/nginx-proxy-manager', type: 'nginx-proxy-manager', file: '*_access.log', also: '*_error.log' },
  zoraxy: { name: 'Zoraxy', kind: 'proxy', collection: 'Raithmir/zoraxy', type: 'zoraxy', file: 'zr_*.log' },
  traefik: { name: 'Traefik', kind: 'proxy', collection: 'crowdsecurity/traefik', type: 'traefik', file: '*.log' },
  caddy: { name: 'Caddy', kind: 'proxy', collection: 'crowdsecurity/caddy', type: 'caddy', file: '*.log' },
  haproxy: { name: 'HAProxy', kind: 'proxy', collection: 'crowdsecurity/haproxy', type: 'haproxy', file: '*.log' },
  nginx: { name: 'nginx', kind: 'proxy', collection: 'crowdsecurity/nginx', type: 'nginx', file: '*.log' },
  apache: { name: 'Apache', kind: 'proxy', collection: 'crowdsecurity/apache2', type: 'apache2', file: '*.log' },
  cowrie: { name: 'Cowrie (SSH y Telnet falsos)', kind: 'honeypot', collection: 'PumbaLP/cowrie', type: 'cowrie', file: 'cowrie.json' },
  endlessh: { name: 'Endlessh', kind: 'honeypot', collection: 'crowdsecurity/endlessh', type: 'endlessh', file: 'endlessh.log' },
  sshesame: { name: 'sshesame', kind: 'honeypot', collection: 'thespad/sshesame', type: 'sshesame', file: 'sshesame.log' },
  other: { name: 'Otro programa', kind: 'other' },
};
// Con qué icono se ve una entrada. Las cuatro formas son las de siempre; los demás son de icons.js.
export const ICONS = {
  house: 'Casa', router: 'Router', wifi: 'Punto de acceso wifi', 'brick-wall-fire': 'Cortafuegos', waypoints: 'Proxy inverso', server: 'Servidor web', globe: 'Internet', bug: 'Honeypot',
  square: 'Cuadrado', circle: 'Círculo', hexagon: 'Hexágono', diamond: 'Rombo', none: 'Ninguno',
};
export const FORMS = ['square', 'circle', 'hexagon', 'diamond'];
const BY_KIND = { router: 'square', proxy: 'circle', honeypot: 'hexagon', other: 'diamond' };
export const defaultIcon = (software) => BY_KIND[SOFTWARE[software]?.kind] ?? 'diamond';
// Cómo se sabe la IP pública de una entrada (src/publicip.js).
export const IP_FROM = ['logs', 'here', 'name', 'no'];
// Tres colores que se distinguen siempre, también con daltonismo. El nombre va siempre escrito.
export const COLORS = ['Azul', 'Ámbar', 'Magenta'];
// El registro que escribe el colector de Radar.
export const MAIN = '/logs/router.log';
export const DEFAULTS = [{ id: 'router', name: 'Router', software: 'iptables', network: '', color: 1, match: [MAIN], guard: true, icon: 'square', notes: '', ip: { how: null, name: '' } }];
export const UNKNOWN = { id: '-', name: 'Sin asignar', software: 'other', network: '', color: 0, match: [], guard: false, icon: 'diamond' };

const line = (v, max) => (typeof v === 'string' ? v.replace(/[\0-\x1f\x7f]/g, '').trim().slice(0, max) : '');
export function cleanEntries(list) {
  if (!Array.isArray(list)) return DEFAULTS;
  const seen = new Set();
  const out = [];
  for (const e of list.slice(0, 20)) {
    const id = line(e?.id, 16);
    const name = line(e?.name, 40);
    if (!/^[a-z0-9]+$/.test(id) || seen.has(id) || !name) continue;
    seen.add(id);
    const software = Object.hasOwn(SOFTWARE, e.software) ? e.software : 'other';
    const host = line(e.ip?.name, 253).toLowerCase();
    const named = /^(?=.*\.[a-z])[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host);
    out.push({
      id, name, network: line(e.network, 60), software,
      icon: Object.hasOwn(ICONS, e.icon ?? '') ? e.icon : defaultIcon(software),
      notes: typeof e.notes === 'string' ? e.notes.replace(/[\0-\x08\x0b-\x1f\x7f]/g, '').trim().slice(0, 1000) : '',
      ip: { how: IP_FROM.includes(e.ip?.how) && (e.ip.how !== 'name' || named) ? e.ip.how : null, name: e.ip?.how === 'name' && named ? host : '' },
      color: [1, 2, 3].includes(+e.color) ? +e.color : 1,
      match: [...new Set((Array.isArray(e.match) ? e.match : []).map((m) => line(m, 200)).filter(Boolean))].slice(0, 10),
      guard: !!e.guard,
    });
  }
  return out.length ? out : DEFAULTS;
}
// El identificador de una entrada nueva, a partir de su nombre.
export function newId(name, entries) {
  const base = name.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 12) || 'entrada';
  let id = base;
  for (let i = 2; id === 'nueva' || entries.some((e) => e.id === id); i++) id = base + i;
  return id;
}
// «*» vale por cualquier texto. Se compara trozo a trozo: una expresión regular con muchos asteriscos podría tardar minutos.
export function matches(pattern, text) {
  const parts = pattern.split('*');
  if (parts.length === 1) return pattern === text;
  const [first, last] = [parts[0], parts.at(-1)];
  if (text.length < first.length + last.length || !text.startsWith(first) || !text.endsWith(last)) return false;
  let at = first.length;
  for (const p of parts.slice(1, -1)) {
    const i = text.indexOf(p, at);
    if (i < 0) return false;
    at = i + p.length;
  }
  return at <= text.length - last.length;
}
export const entryOf = (source, entries) => (source && entries.find((e) => e.match.some((m) => matches(m, source)))) || UNKNOWN;
// El router cuyos registros recibe el propio Radar, y el proxy que lleva su filtro. Puede no haberlos.
export const mainEntry = (entries) => entries.find((e) => e === entryOf(MAIN, entries)) ?? null;
export const gateEntry = (entries) => entries.find((e) => e.software === 'npm') ?? null;
// Sin elegirlo: el router lo dice en sus registros, y el proxy que lleva el filtro está en este mismo servidor.
export function ipOf(e, entries) {
  const how = e.ip?.how === 'logs' && e !== mainEntry(entries) ? null : e.ip?.how;
  return { how: how ?? (e === mainEntry(entries) ? 'logs' : e === gateEntry(entries) ? 'here' : 'no'), name: how === 'name' ? e.ip.name : '' };
}
export const kindOf = (e) => SOFTWARE[e.software]?.kind ?? 'other';
