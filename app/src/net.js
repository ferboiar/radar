import { BlockList, isIP } from 'node:net';

// Las de cualquier red de casa u oficina: van en «Nunca bloquear» desde el principio, y se pueden quitar.
export const PRIVATE = [['10.0.0.0/8', 'red privada'], ['172.16.0.0/12', 'red privada'], ['192.168.0.0/16', 'red privada']];
export const TAILSCALE = ['100.64.0.0/10', 'Tailscale'];
// Estas no son de nadie (el propio equipo, enlace local, multidifusión): bloquearlas solo puede romper algo.
const NEVER = ['0.0.0.0/8', '127.0.0.0/8', '169.254.0.0/16', '224.0.0.0/3'];
// Todo lo que no es Internet: de aquí no se cuentan intentos ni se pregunta fuera.
const RESERVED = [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.168.0.0/16', '224.0.0.0/3',
];

export function parseTarget(value) {
  const m = /^(\d{1,3}(?:\.\d{1,3}){3})(?:\/(\d{1,2}))?$/.exec(String(value ?? '').trim());
  if (!m || isIP(m[1]) !== 4) return null;
  const prefix = m[2] === undefined ? 32 : +m[2];
  if (prefix > 32) return null;
  const start = (toInt(m[1]) & mask(prefix)) >>> 0;
  return { ip: toIp(start), prefix, start, end: (start + 2 ** (32 - prefix) - 1) };
}

export const formatTarget = (t) => (t.prefix === 32 ? t.ip : `${t.ip}/${t.prefix}`);

// Devuelve el motivo por el que no se puede bloquear, o null si es válido.
export function refuseBlock(value, allowlist = [], names = {}) {
  const t = parseTarget(value);
  if (!t) return 'La IP o el rango no es válido (solo IPv4).';
  if (t.prefix < 16) return 'El rango es demasiado amplio: el máximo es /16.';
  for (const net of [...NEVER, ...allowlist]) {
    const a = parseTarget(net);
    if (a && t.start <= a.end && a.start <= t.end) return `No se puede bloquear: incluye ${net}, que está protegida${names[net] ? ` por ${names[net]}` : ''}.`;
  }
  return null;
}

// Una dirección suelta de Internet, o null.
export const usableIp = (v) => {
  const t = parseTarget(v);
  return t && t.prefix === 32 && !isPrivate(t.ip) ? t.ip : null;
};
export function isPrivate(ip) {
  return list.check(ip, 'ipv4');
}
const list = new BlockList();
for (const n of RESERVED) {
  const [a, p] = n.split('/');
  list.addSubnet(a, +p, 'ipv4');
}

// --- Conjuntos de direcciones: listas planas [inicio, fin, inicio, fin…] ordenadas y sin solapes ---
export function union(lists) {
  const pairs = [];
  for (const l of lists) for (let i = 0; i < l.length; i += 2) pairs.push([l[i], l[i + 1]]);
  pairs.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [s, e] of pairs) {
    if (out.length && s <= out.at(-1) + 1) out[out.length - 1] = Math.max(out.at(-1), e);
    else out.push(s, e);
  }
  return out;
}
export function subtract(from, not) {
  const out = [];
  let j = 0;
  for (let i = 0; i < from.length; i += 2) {
    let s = from[i];
    const e = from[i + 1];
    while (j < not.length && not[j + 1] < s) j += 2;
    for (let k = j; k < not.length && not[k] <= e; k += 2) {
      if (not[k] > s) out.push(s, not[k] - 1);
      s = Math.max(s, not[k + 1] + 1);
    }
    if (s <= e) out.push(s, e);
  }
  return out;
}
export function contains(ranges, n) {
  let lo = 0;
  let hi = ranges.length / 2 - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (n < ranges[2 * m]) hi = m - 1;
    else if (n > ranges[2 * m + 1]) lo = m + 1;
    else return true;
  }
  return false;
}
export function toCidrs(ranges) {
  const out = [];
  for (let i = 0; i < ranges.length; i += 2) {
    let s = ranges[i];
    while (s <= ranges[i + 1]) {
      let size = 1;
      let prefix = 32;
      while (prefix > 1 && s % (size * 2) === 0 && s + size * 2 - 1 <= ranges[i + 1]) {
        size *= 2;
        prefix--;
      }
      out.push(`${toIp(s)}/${prefix}`);
      s += size;
    }
  }
  return out;
}
export const protectedRanges = (allow = []) => union([...NEVER, ...allow].map(parseTarget).filter(Boolean).map((t) => [t.start, t.end]));
export const ipNumber = (ip) => toInt(ip);

const mask = (p) => (p === 0 ? 0 : (0xffffffff << (32 - p)) >>> 0);
const toInt = (ip) => ip.split('.').reduce((n, o) => ((n << 8) | +o) >>> 0, 0);
const toIp = (n) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
export const reservedRanges = union(RESERVED.map(parseTarget).map((t) => [t.start, t.end]));
