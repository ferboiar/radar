// Puertos que el router acepta desde Internet. Los envía ensure.sh cada 5 minutos: «udp/51820 udp/41641! tcp/80>10.0.5.5:80».
// La «!» marca los que acepta antes de que la regla de Radar pueda anotarlos.
const TOKEN = /^(tcp|udp|all)\/(\d{1,5})(?:-(\d{1,5}))?(!)?(?:>([\d.]{7,15})(?::(\d{1,5})(?:-(\d{1,5}))?)?)?$/;
const FORGET = 24 * 3600e3;
export const MAX_PORTS = 64;
const MAX_GONE = 128;

export function parseExposure(text) {
  const out = [];
  for (const t of text.trim().split(/\s+/).slice(0, MAX_PORTS)) {
    const m = TOKEN.exec(t);
    if (!m) continue;
    const [from, to] = [+m[2], +(m[3] ?? m[2])];
    if (from < 1 || to > 65535 || to < from) continue;
    const dest = m[5] ? { ip: m[5], from: +(m[6] ?? from), to: +(m[7] ?? m[6] ?? to) } : null;
    if (dest && (dest.from < 1 || dest.to > 65535)) continue;
    out.push({ proto: m[1].toUpperCase(), from, to, logged: !m[4], dest });
  }
  return out;
}
export const portKey = (p) => `${p.proto}/${p.from}-${p.to}>${p.dest?.ip ?? ''}`;

// Lo que ya estaba conserva su fecha. Lo del primer informe no la tiene: no se sabe desde cuándo está.
// Un puerto que se cierra se recuerda un día: reiniciar un servicio no es abrir uno nuevo.
export function mergeExposure(before, ports, at) {
  const now = new Set(ports.map(portKey));
  const seen = new Set();
  const gone = [
    ...(before?.ports ?? []).map(({ proto, from, to, dest, since }) => ({ proto, from, to, dest, since, last: before.at })),
    ...(before?.gone ?? []).filter((p) => new Date(at) - new Date(p.last) < FORGET),
  ].filter((p) => {
    const k = portKey(p);
    if (now.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, MAX_GONE);
  const known = new Map([...(before?.gone ?? []).filter((p) => new Date(at) - new Date(p.last) < FORGET), ...(before?.ports ?? [])].map((p) => [portKey(p), p.since]));
  return { at, gone, ports: ports.map((p) => ({ ...p, since: known.has(portKey(p)) ? known.get(portKey(p)) : before ? at : null })) };
}

// Condición SQL. Los valores están validados arriba: tipos cerrados y números. Lo redirigido se anota
// con el puerto del equipo de destino, así que se busca por ese.
export const exposedSql = (ports, a) => (ports.length
  ? `(${ports.map((p) => `(${p.proto === 'ALL' ? '' : `${a}.proto='${p.proto === 'TCP' ? 'TCP' : 'UDP'}' and `}${a}.dport between ${+(p.dest ?? p).from} and ${+(p.dest ?? p).to})`).join(' or ')})`
  : 'false');
