// Consultas a servicios públicos de Internet, sin cuenta ni clave.
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isPrivate } from './net.js';

// OpenStreetMap pide que cada programa diga cuál es y dónde encontrarlo.
const HEADERS = { 'user-agent': 'Radar (+https://github.com/ferboiar/radar)', accept: 'application/json, application/rdap+json;q=0.9, */*;q=0.5' };
// Una redirección solo puede llevar a otro servidor público por HTTPS, nunca a la red de casa.
export function safeHop(to) {
  const u = new URL(to);
  const h = u.hostname;
  return u.protocol === 'https:' && !h.startsWith('[') && !/^[\d.]+$/.test(h) && h.includes('.') && !/\.(local|lan|internal|home\.arpa)$/i.test(h);
}
// Para direcciones escritas a mano: un nombre público también puede apuntar a un equipo de casa.
export const outer = (ip) => (isIP(ip) === 4 ? !isPrivate(ip) : /^[23]/.test(ip) && !/^2002:|^2001:0?:/i.test(ip));
async function mustBeOuter(url) {
  const found = await lookup(new URL(url).hostname, { all: true }).catch(() => []);
  if (!found.length) throw Object.assign(new Error('no se encuentra ese servidor'), { plain: true });
  if (!found.every((a) => outer(a.address))) throw Object.assign(new Error('ese nombre no lleva a un servidor de Internet'), { final: true });
}
async function request(url, ms, extra, strict) {
  const signal = AbortSignal.timeout(ms);
  for (let hop = 0; ; hop++) {
    if (strict) await mustBeOuter(url);
    const r = await fetch(url, { headers: { ...HEADERS, ...extra }, signal, redirect: 'manual' });
    const to = r.status >= 300 && r.status < 400 && r.headers.get('location');
    if (!to) return r;
    await r.body?.cancel();
    url = new URL(to, url).href;
    // Una clave no se reenvía a otro sitio.
    if (extra || hop >= 3 || !safeHop(url)) return new Response(null, { status: 502 });
  }
}
// Se corta en cuanto se pasa del tamaño, sin cargar la respuesta entera.
async function readText(r, max) {
  const parts = [];
  let size = 0;
  for await (const chunk of r.body ?? []) {
    if ((size += chunk.length) > max) throw new Error('respuesta demasiado grande');
    parts.push(chunk);
  }
  return Buffer.concat(parts).toString('utf8');
}
export async function get(url, { ms = 20e3, text = false, max = 3e6, retry = 2, headers, strict = false } = {}) {
  let r;
  try {
    r = await request(url, ms, headers, strict);
  } catch (e) {
    if (e.name === 'TimeoutError') throw new Error('no ha respondido a tiempo');
    if (e.final) throw e;
    // Un tropiezo del DNS o de la red suele durar un instante.
    if (!retry) throw e.plain ? e : new Error(`sin conexión${e.cause?.code ? ` (${e.cause.code})` : ''}`);
    await new Promise((r) => setTimeout(r, 500));
    return get(url, { ms, text, max, headers, strict, retry: retry - 1 });
  }
  if (r.status === 404) {
    await r.body?.cancel();
    return null;
  }
  if (!r.ok) {
    await r.body?.cancel();
    throw Object.assign(new Error(r.status === 429 ? 'demasiadas consultas seguidas' : `error ${r.status}`), { status: r.status });
  }
  const body = await readText(r, max);
  return text ? body : JSON.parse(body);
}

// Listas que cambian poco: se descargan como mucho una vez al día, que es lo que piden sus autores.
const lists = {};
export async function daily(url, read, options) {
  const l = (lists[url] ??= {});
  if (!l.rows || Date.now() - l.at > 24 * 3600e3) {
    l.load ??= get(url, { text: true, ...options }).then((t) => {
      const rows = read(t ?? '');
      if ((rows.size ?? rows.length) < 5) throw new Error('lista incompleta');
      Object.assign(l, { rows, at: Date.now() });
    }).finally(() => (l.load = null));
    await l.load.catch((e) => {
      if (!l.rows) throw e;
    });
  }
  return l.rows;
}

// Buscador de direcciones. El de OpenStreetMap lo pagan voluntarios: admite como mucho una consulta por segundo. «at» es otro
// servidor Nominatim, el que haya elegido quien usa Radar.
const OSM = 'https://nominatim.openstreetmap.org';
let free = 0;
export async function geocode(q, at) {
  if (!at) await turnFor();
  const found = await get(`${at || OSM}/search?${new URLSearchParams({ format: 'jsonv2', limit: 5, 'accept-language': 'es', q })}`);
  if (at && !Array.isArray(found)) throw new Error('no contesta como un buscador Nominatim');
  return (Array.isArray(found) ? found : []).slice(0, 5).map((x) => ({ name: String(x?.display_name).slice(0, 300), lat: +(+x?.lat).toFixed(6), lon: +(+x?.lon).toFixed(6), box: Array.isArray(x?.boundingbox) ? x.boundingbox.slice(0, 4).map(Number) : undefined }))
    // Una calle larga viene en varios tramos con el mismo nombre: basta el primero.
    .filter((x, i, all) => Number.isFinite(x.lat) && Number.isFinite(x.lon) && all.findIndex((y) => y.name === x.name) === i);
}
async function turnFor() {
  const wait = Math.max(0, free - Date.now());
  if (wait > 5000) throw new Error('tiene demasiadas búsquedas en espera');
  free = Date.now() + wait + 1100;
  if (wait) await new Promise((r) => setTimeout(r, wait));
}
