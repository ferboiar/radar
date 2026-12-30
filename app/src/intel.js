// Lo que se sabe públicamente de una IP y de su operador. Cada fuente es independiente: si una falla,
// se enseña el resto y se vuelve a intentar pronto.
import { Resolver } from 'node:dns/promises';
import { pool } from './db.js';
import { get, daily } from './outside.js';
import { feeds, ipsum, keyed } from './reputation.js';
import { parseTarget } from './net.js';

const HOUR = 3600e3;
const SOFT = 5000; // lo que se espera a cada fuente antes de enseñar el resto
const str = (v, max = 160) => (typeof v === 'string' && v.trim() ? v.trim().replace(/\s+/g, ' ').slice(0, max).toWellFormed() : null);
const day = (v) => (v && !Number.isNaN(+new Date(v)) ? new Date(v).toISOString() : null);

// --- Registro oficial (RDAP) ---
const REGISTRY = { 'whois.ripe.net': 'RIPE NCC', 'whois.arin.net': 'ARIN', 'whois.apnic.net': 'APNIC', 'whois.lacnic.net': 'LACNIC', 'whois.afrinic.net': 'AFRINIC' };
const card = (e, field) => e.vcardArray?.[1]?.find(([k]) => k === field);
const flat = (list) => (list ?? []).flatMap((e) => [e, ...flat(e.entities)]);
export function readRdap(j) {
  if (!j) return null;
  const all = flat(j.entities);
  const has = (e, role) => e.roles?.includes(role);
  // Solo organizaciones: los nombres de personas que aparezcan en el registro no se enseñan.
  const org = all.find((e) => has(e, 'registrant') && card(e, 'kind')?.[3] === 'org');
  const abuse = all.filter((e) => has(e, 'abuse')).map((e) => card(e, 'email')?.[3]).find((m) => typeof m === 'string' && /^[^\s@<>]+@[^\s@<>]+$/.test(m));
  const when = (a) => day(j.events?.find((e) => e.eventAction === a)?.eventDate);
  const host = j.port43 ?? all.find((e) => e.port43)?.port43 ?? (JSON.stringify(j.links ?? []).includes('lacnic') ? 'whois.lacnic.net' : null);
  return {
    name: str(j.name),
    range: j.startAddress && j.endAddress ? `${str(j.startAddress, 50)} – ${str(j.endAddress, 50)}` : null,
    cidr: j.cidr0_cidrs?.map((c) => c.v4prefix && `${c.v4prefix}/${c.length}`).filter(Boolean).slice(0, 4) ?? [],
    country: /^[A-Z]{2}$/.test(j.country ?? '') ? j.country : null,
    registry: REGISTRY[host] ?? null,
    registered: when('registration'),
    changed: when('last changed'),
    org: org ? str(card(org, 'fn')?.[3]) : null,
    address: org ? str([card(org, 'adr')?.[1]?.label, card(org, 'adr')?.[3]].flat(3).filter((x) => typeof x === 'string' && x).join(', ').replace(/\n/g, ', '), 220) : null,
    abuse: abuse ?? null,
  };
}

// --- Buscadores que recorren todo Internet a la vista de todos ---
const SCANNERS = [
  [/(^|\.)censys(-scanner)?\.(com|io)$/, /\bcensys\b/i, 'Censys'], [/(^|\.)shodan\.io$/, /\bshodan\b/i, 'Shodan'],
  [/(^|\.)shadowserver\.org$/, /shadowserver/i, 'Shadowserver'], [/(^|\.)binaryedge\.ninja$/, /binaryedge/i, 'BinaryEdge'],
  [/(^|\.)stretchoid\.com$/, /stretchoid/i, 'Stretchoid'], [/(^|\.)internet-measurement\.com$/, /driftnet/i, 'Driftnet'],
  [/(^|\.)internet-census\.org$/, /internet census group/i, 'Internet Census Group'], [/(^|\.)rapid7\.com$/, /\brapid7\b/i, 'Rapid7'],
  [/(^|\.)onyphe\.(io|net)$/, /onyphe/i, 'ONYPHE'], [/(^|\.)leakix\.(net|org)$/, /leakix/i, 'LeakIX'],
  [/(^|\.)criminalip\.(io|com)$/, /criminal ?ip/i, 'Criminal IP'], [/(^|\.)netsystemsresearch\.com$/, /net ?systems ?research/i, 'NetSystems Research'],
  [/(^|\.)modat\.io$/, /\bmodat\b/i, 'Modat'], [/(^|\.)cyberresilience\.io$/, /cyberresilience/i, 'CyberResilience'],
];
// El nombre inverso lo pone el dueño de la IP: solo vale si el nombre también apunta a ella.
export function scanner({ names, confirmed }) {
  // Solo cuenta el nombre comprobado: los demás y el texto del registro los escribe quien quiera.
  return SCANNERS.find(([dns]) => confirmed && dns.test(String(names[0] ?? '').toLowerCase()))?.[2] ?? null;
}

// --- Fuentes ---
async function reverse(ip) {
  const dns = new Resolver({ timeout: 2500, tries: 2 });
  const none = (e) => {
    if (['ENOTFOUND', 'ENODATA', 'NXDOMAIN'].includes(e.code)) return [];
    throw new Error('el DNS no responde');
  };
  const names = (await dns.reverse(ip).catch(none)).slice(0, 5).map((n) => str(n, 253)).filter(Boolean);
  const back = names.length ? await dns.resolve4(names[0]).catch(() => []) : [];
  return { names, confirmed: back.includes(ip) };
}
const ripestat = async (what, resource) => (await get(`https://stat.ripe.net/data/${what}/data.json?sourceapp=radar&resource=${resource}`))?.data;
async function route(ip) {
  const d = await ripestat('prefix-overview', ip);
  const a = d?.asns?.[0];
  return { prefix: d?.announced ? str(d.resource, 50) : null, announced: !!d?.announced, asn: a?.asn ?? null, holder: str(a?.holder) };
}
async function abuse(ip) {
  return (await ripestat('abuse-contact-finder', ip))?.abuse_contacts?.filter((m) => /^[^\s@<>]+@[^\s@<>]+$/.test(m)).slice(0, 2) ?? [];
}
async function shodan(ip) {
  const d = await get(`https://internetdb.shodan.io/${ip}`);
  if (!d) return null;
  return {
    ports: (d.ports ?? []).filter(Number.isInteger).slice(0, 60), hostnames: (d.hostnames ?? []).map((h) => str(h, 253)).filter(Boolean).slice(0, 10),
    tags: (d.tags ?? []).map((t) => str(t, 40)).filter(Boolean).slice(0, 12), software: [...new Set((d.cpes ?? []).map(product).filter(Boolean))].slice(0, 12),
    vulns: (d.vulns ?? []).filter((v) => /^CVE-\d{4}-\d{4,}$/.test(v)).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).slice(0, 300),
  };
}
// cpe:/a:openbsd:openssh:7.4 y cpe:2.3:a:openbsd:openssh:7.4:* dicen lo mismo.
export function product(cpe) {
  const p = String(cpe).split(':');
  const [name, version] = p[1] === '2.3' ? [p[4], p[5]] : [p[3], p[4]];
  return name ? str(`${name.replaceAll('_', ' ')}${version && !/^[*-]$/.test(version) ? ` ${version}` : ''}`, 60) : null;
}
async function dshield(ip) {
  const d = (await get(`https://isc.sans.edu/api/ip/${ip}?json`))?.ip ?? {};
  return {
    reports: +d.count || 0, targets: +d.attacks || 0, first: day(d.mindate), last: day(d.maxdate),
    feeds: Object.keys(d.threatfeeds ?? {}).map((f) => str(f, 40)).filter(Boolean).slice(0, 12),
  };
}
async function tor(ip) {
  const d = await get(`https://onionoo.torproject.org/details?search=${ip}&fields=nickname,or_addresses,exit_addresses,flags,first_seen,running`);
  // La búsqueda es por prefijo: 1.2.3.4 también encuentra 1.2.3.45.
  const r = d?.relays?.find((x) => [...(x.or_addresses ?? []).map((a) => a.replace(/:\d+$/, '')), ...(x.exit_addresses ?? [])].includes(ip));
  return r ? { exit: !!r.flags?.includes('Exit'), running: !!r.running, since: day(r.first_seen && `${r.first_seen.replace(' ', 'T')}Z`) } : null;
}
const spamhaus = (file) => daily(`https://www.spamhaus.org/drop/${file}.json`, (t) => t.split('\n').filter(Boolean).map((x) => JSON.parse(x)));
// IANA publica qué registro regional lleva cada bloque: se le pregunta directamente a él.
const services = (file) => daily(`https://data.iana.org/rdap/${file}.json`, (t) => JSON.parse(t).services);
export function registryFor(list, inside) {
  const s = list.find(([blocks]) => blocks.some(inside));
  return s?.[1].find((u) => u.startsWith('https://')) ?? null;
}
async function rdapIp(ip) {
  const t = parseTarget(ip);
  const base = registryFor(await services('ipv4'), (b) => {
    const r = parseTarget(b);
    return r && r.start <= t.start && t.end <= r.end;
  });
  return base ? readRdap(await get(`${base}ip/${ip}`)) : null;
}
async function rdapAsn(asn) {
  const base = registryFor(await services('asn'), (b) => {
    const [from, to = from] = b.split('-').map(Number);
    return from <= asn && asn <= to;
  });
  return base ? readRdap(await get(`${base}autnum/${asn}`)) : null;
}
async function dropNet(ip) {
  const t = parseTarget(ip);
  const hit = (await spamhaus('drop_v4')).find((x) => {
    const r = x.cidr && parseTarget(x.cidr);
    return r && r.start <= t.start && t.end <= r.end;
  });
  return hit ? { cidr: hit.cidr } : null;
}

const TYPES = {
  Content: 'Alojamiento y contenidos', NSP: 'Operador de redes', 'Cable/DSL/ISP': 'Proveedor de acceso a Internet', Enterprise: 'Empresa', 'Educational/Research': 'Educación e investigación',
  'Non-Profit': 'Organización sin ánimo de lucro', Government: 'Administración pública', 'Network Services': 'Servicios de red', 'Route Server': 'Servidor de rutas', 'Route Collector': 'Colector de rutas',
};
async function peering(asn) {
  const n = (await get(`https://www.peeringdb.com/api/net?asn=${asn}`))?.data?.[0];
  if (!n) return null;
  const web = /^https?:\/\//i.test(n.website ?? '') ? n.website : null;
  return { name: str(n.name), aka: str(n.aka), web: str(web, 200), types: (n.info_types ?? [n.info_type]).map((t) => TYPES[t]).filter(Boolean), traffic: str(n.info_traffic, 20), exchanges: +n.ix_count || 0 };
}
async function reach(asn) {
  const d = await ripestat('routing-status', `AS${asn}`);
  return { ips: d?.announced_space?.v4?.ips ?? null, prefixes: d?.announced_space?.v4?.prefixes ?? null, since: day(d?.first_seen?.time) };
}

// Ejecuta las fuentes a la vez y separa lo que ha respondido de lo que no. Si alguna tarda, enseña
// lo que haya y deja en «late» el resultado completo.
export async function gather(jobs, soft = SOFT) {
  const names = Object.keys(jobs);
  const running = names.map((n) => jobs[n]());
  const collect = async (list) => {
    const out = { failed: {} };
    (await Promise.allSettled(list)).forEach((r, i) => {
      if (r.status === 'fulfilled') out[names[i]] = r.value;
      else out.failed[names[i]] = r.reason.message;
    });
    return out;
  };
  let slow = false;
  let timer;
  const limit = new Promise((_, no) => {
    timer = setTimeout(() => {
      slow = true;
      no(new Error('todavía está respondiendo'));
    }, soft);
  });
  limit.catch(() => {});
  const value = await collect(running.map((p) => Promise.race([p, limit])));
  clearTimeout(timer);
  return { value, late: slow ? collect(running) : null };
}

const flying = new Map();
async function cached(key, hours, force, fn) {
  const { rows } = await pool.query('select value, at from intel where key=$1', [key]);
  const old = rows[0];
  // Con fuentes caídas se reintenta a los 10 minutos.
  const life = old && Object.keys(old.value.failed).length ? HOUR / 6 : hours * HOUR;
  const age = old ? Date.now() - old.at : Infinity;
  if (old && age < (force ? 60e3 : life)) return { ...old.value, at: old.at };
  if (!flying.has(key)) {
    flying.set(key, (async () => {
      const { value, late } = await fn();
      late?.then((all) => save(key, all, old)).catch((e) => console.error('información pública:', e.message));
      return save(key, value, old);
    })().finally(() => flying.delete(key)));
  }
  return flying.get(key);
}
async function save(key, value, old) {
  // Lo que ahora falla conserva el último dato bueno.
  for (const k of Object.keys(value.failed)) if (old?.value[k] !== undefined) value[k] = old.value[k];
  const { rows: [r] } = await pool.query('insert into intel(key,value) values($1,$2) on conflict (key) do update set value=excluded.value, at=now() returning at', [key, JSON.stringify(value)]);
  await pool.query("delete from intel where at < now()-interval '60 days'");
  return { ...value, at: r.at };
}

// Al guardar o quitar una clave, lo consultado sin ella (o con ella) deja de valer.
export const forgetReputation = () => pool.query("delete from intel where key like 'rep:%'");
export async function lookup(ip, knownAsn, force = false) {
  const asking = cached(`rep:${ip}`, 24, force, () => gather({ feeds: () => feeds(ip), ipsum: () => ipsum(ip), ...keyed(ip) }));
  asking.catch(() => {}); // si falla, se verá al esperarla
  const net = await cached(ip, 24, force, () => gather({
    registry: () => rdapIp(ip),
    route: () => route(ip), abuse: () => abuse(ip), dns: () => reverse(ip), shodan: () => shodan(ip), dshield: () => dshield(ip), tor: () => tor(ip), drop: () => dropNet(ip),
  }));
  const asn = net.route?.asn ?? knownAsn;
  const operator = asn ? await cached(`AS${asn}`, 24 * 7, force, () => gather({
    registry: () => rdapAsn(asn),
    peering: () => peering(asn), reach: () => reach(asn), drop: async () => (await spamhaus('asndrop')).some((x) => x.asn === asn),
  })) : null;
  const names = net.dns?.names ?? [];
  const { at, ...reputation } = await asking;
  return { ...net, reputation, scanner: scanner({ names, confirmed: net.dns?.confirmed }), asn: asn ?? null, operator };
}
