// Quién señala una IP: listas públicas que se descargan una vez al día, y AbuseIPDB y VirusTotal si
// se ha guardado su clave en Ajustes. A estas dos se les pregunta por una IP cada vez.
import { get, daily } from './outside.js';
import { reputation as keys, Invalid } from './config.js';

const LISTS = [
  ['blocklist.de', 'https://lists.blocklist.de/lists/all.txt'],
  ['CINS Army', 'https://cinsscore.com/list/ci-badguys.txt'],
  ['GreenSnow', 'https://blocklist.greensnow.co/greensnow.txt'],
  ['Binary Defense', 'https://www.binarydefense.com/banlist.txt'],
  ['Emerging Threats', 'https://rules.emergingthreats.net/blockrules/compromised-ips.txt'],
];
// Líneas «IP» o «IP veces»; lo demás son comentarios.
export function readList(text) {
  const out = new Map();
  for (const line of text.split('\n')) {
    const m = line.match(/^(\d{1,3}(?:\.\d{1,3}){3})(?:\s+(\d{1,3}))?\s*$/);
    if (m) out.set(m[1], +(m[2] ?? 1));
  }
  return out;
}
const day = (v) => (v && !Number.isNaN(+new Date(v)) ? new Date(v).toISOString() : null);
const count = (v) => (Number.isFinite(+v) && +v > 0 ? Math.round(+v) : 0);

export async function feeds(ip) {
  const got = await Promise.allSettled(LISTS.map(([, url]) => daily(url, readList, { max: 8e6 })));
  if (got.every((r) => r.status === 'rejected')) throw got[0].reason;
  return {
    in: LISTS.filter((_, i) => got[i].value?.has(ip)).map(([name]) => name),
    asked: LISTS.filter((_, i) => got[i].status === 'fulfilled').map(([name]) => name),
  };
}
// IPsum cuenta en cuántas listas de un conjunto de más de 30 aparece cada IP.
export const ipsum = async (ip) => (await daily('https://raw.githubusercontent.com/stamparm/ipsum/master/ipsum.txt', readList, { max: 12e6 })).get(ip) ?? 0;

export function readAbuse(j) {
  const d = j?.data;
  if (!d) throw new Error('respuesta vacía');
  return { score: Math.min(100, count(d.abuseConfidenceScore)), reports: count(d.totalReports), users: count(d.numDistinctUsers), last: day(d.lastReportedAt), trusted: d.isWhitelisted === true };
}
export function readTotal(j) {
  const a = j?.data?.attributes;
  if (!a) throw new Error('respuesta vacía');
  const all = Object.entries(a.last_analysis_results ?? {});
  const names = (category) => all.filter(([, r]) => r?.category === category).map(([n]) => String(n).slice(0, 40).toWellFormed()).slice(0, 12);
  return { malicious: count(a.last_analysis_stats?.malicious), suspicious: count(a.last_analysis_stats?.suspicious), engines: all.length, by: [...names('malicious'), ...names('suspicious')], last: day(a.last_analysis_date * 1000) };
}
const ask = {
  abuseipdb: async (ip, key) => readAbuse(await get(`https://api.abuseipdb.com/api/v2/check?maxAgeInDays=90&ipAddress=${ip}`, { headers: { key } })),
  virustotal: async (ip, key) => readTotal(await get(`https://www.virustotal.com/api/v3/ip_addresses/${ip}`, { headers: { 'x-apikey': key } })),
};
// Solo las que tienen clave.
export const keyed = (ip) => Object.fromEntries(Object.entries(ask).filter(([n]) => keys()[n]).map(([n, fn]) => [n, () => fn(ip, keys()[n])]));

// Comprueba una clave antes de guardarla, con una IP que todo el mundo conoce.
export async function check(name, key) {
  try {
    await ask[name]('8.8.8.8', key);
  } catch (e) {
    if (e.status === 429) return; // la clave vale, pero hoy no le quedan consultas
    throw new Invalid(e.status === 401 || e.status === 403 ? 'No reconoce esa clave. Cópiala entera otra vez.' : `No se ha podido comprobar la clave: ${e.message}.`, name);
  }
}
