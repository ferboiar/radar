// Cliente mínimo de la API local de CrowdSec (credenciales de tipo "machine"), con la conexión elegida en Ajustes.
import * as config from './config.js';
import { ports } from './detections.js';

// CrowdSec rechaza con un 401 los clientes cuyo User-Agent no sea «nombre/versión».
const AGENT = { 'user-agent': 'radar/0.1.0', 'content-type': 'application/json' };

let token = null;
let expires = 0;
let used = ''; // con qué conexión se sacó

async function login({ url, login: name, password }) {
  const r = await fetch(`${url}/v1/watchers/login`, {
    method: 'POST',
    headers: AGENT,
    body: JSON.stringify({ machine_id: name, password, scenarios: [] }),
    redirect: 'error', // la contraseña no se reenvía a otro sitio
    signal: AbortSignal.timeout(5000),
  });
  if (!r.ok) throw Object.assign(new Error(`CrowdSec rechazó el acceso (${r.status})`), { status: r.status });
  return r.json();
}

// Escribir puede tardar mucho más que leer si el disco está ocupado: cortar antes deja el cambio a medias.
async function call(method, path, body, retry = true, ms = method === 'GET' ? 8000 : 30000) {
  const c = config.crowdsec();
  if (!c.password) throw new Error('Falta la contraseña de CrowdSec: ponla en Ajustes, Sistema, CrowdSec.');
  const now = JSON.stringify(c);
  if (!token || used !== now || Date.now() > expires) {
    const j = await login(c);
    [token, used, expires] = [j.token, now, new Date(j.expire).getTime() - 60e3];
  }
  const r = await fetch(`${c.url}/v1${path}`, {
    method,
    headers: { ...AGENT, authorization: `Bearer ${token}` },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  });
  if (r.status === 401 && retry) {
    token = null;
    return call(method, path, body, false, ms);
  }
  if (!r.ok) throw new Error(`CrowdSec respondió ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

// De qué registro salió una alerta y qué buscaba. Lo que pide el atacante es texto suyo: se recorta y se limpia.
const plain = (v, max) => String(v ?? '').replace(/[\0-\x1f\x7f]/g, '').slice(0, max) || null;
export function origin(a) {
  const events = (Array.isArray(a.events) ? a.events : []).map((e) => Object.fromEntries((e?.meta ?? []).map((m) => [m.key, m.value])));
  const path = plain(events.find((e) => e.datasource_path)?.datasource_path, 300);
  // Otro equipo con su propio CrowdSec puede mandar aquí sus alertas: su nombre va delante.
  const machine = a.machine_id && a.machine_id !== 'localhost' ? `${plain(a.machine_id, 80)}:` : '';
  const asn = +a.source?.as_number;
  const [lat, lon] = [+a.source?.latitude, +a.source?.longitude];
  const located = (lat || lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  return {
    source: path && machine + path,
    targets: [...new Set(events.filter((e) => e.http_path).map((e) => plain(`${e.target_fqdn ?? ''}${e.http_path}`, 120)))].filter(Boolean).slice(0, 20),
    cc: /^[A-Z]{2}$/.test(a.source?.cn ?? '') ? a.source.cn : null, asn: asn > 0 && asn < 2 ** 31 ? asn : null, org: plain(a.source?.as_name, 200),
    lat: located ? lat : null, lon: located ? lon : null,
  };
}
const slim = (a) => ({
  id: a.id,
  scenario: a.scenario,
  message: a.message,
  created: a.created_at,
  events: a.events_count,
  simulated: !!a.simulated,
  value: a.source?.value ?? a.source?.ip,
  ...origin(a),
});
// Lo que CrowdSec ha detectado él mismo, no los bloqueos que le manda Radar.
export const isDetection = (a) => a.kind === 'crowdsec' || /^(crowdsecurity|radar)\//.test(a.scenario);
// Las últimas alertas, de la más nueva a la más antigua.
export async function newest(limit) {
  return ((await call('GET', `/alerts?include_capi=false&limit=${limit}`, undefined, true, 30000)) ?? []).map((a) => ({ ...slim(a), detected: isDetection(a), ports: ports(a.meta) }));
}

// Lo que CrowdSec ha leído de cada registro desde que arrancó, y cuántas líneas no ha sabido interpretar.
export function readings(text) {
  const out = new Map();
  for (const [, name, labels, n] of text.matchAll(/^cs_(filesource_hits_total|parser_hits_ko_total)\{([^}]*)\} ([\d.e+]+)$/gm)) {
    const source = /(?:^|,)source="([^"]*)"/.exec(labels)?.[1];
    if (!source) continue;
    const r = out.get(source) ?? { source, read: 0, bad: 0 };
    r[name === 'filesource_hits_total' ? 'read' : 'bad'] += Math.round(+n) || 0;
    out.set(source, r);
  }
  return [...out.values()].filter((r) => r.read).slice(0, 200);
}
async function metrics(c) {
  try {
    const r = await fetch(config.metricsUrl(c), { signal: AbortSignal.timeout(4000) });
    return r.ok ? await r.text() : null;
  } catch {
    return null; // sin métricas la página funciona igual
  }
}
export async function logs() {
  const text = await metrics();
  return text == null ? null : readings(text);
}
// Si responde, aunque no publique sus métricas.
export const alive = () => call('GET', '/alerts?limit=1').then(() => true, () => false);
// Cuándo arrancó, o null si no publica sus métricas.
export async function startedAt() {
  const s = +(/^process_start_time_seconds ([\d.e+]+)$/m.exec((await metrics()) ?? '')?.[1] ?? 0);
  return s ? new Date(s * 1000).toISOString() : null;
}

// Prueba una conexión sin cambiar nada: entra, lee y mira si publica sus métricas.
export async function check(c) {
  const { Invalid } = config;
  let j;
  try {
    j = await login(c);
    if (!j?.token) throw new SyntaxError();
    const r = await fetch(`${c.url}/v1/alerts?limit=1`, { headers: { ...AGENT, authorization: `Bearer ${j.token}` }, redirect: 'error', signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw Object.assign(new Error(), { status: r.status });
  } catch (e) {
    const at = new URL(c.url).host;
    if ([401, 403].includes(e.status)) throw new Invalid('CrowdSec no reconoce ese usuario o esa contraseña.', 'password');
    if (e.status || e instanceof SyntaxError) throw new Invalid(`En ${at} responde algo que no es CrowdSec.`, 'url');
    if (e.name === 'TimeoutError') throw new Invalid(`${at} no responde.`, 'url');
    const code = e.cause?.code;
    throw new Invalid(['ENOTFOUND', 'EAI_AGAIN'].includes(code) ? `No se encuentra «${new URL(c.url).hostname}» en la red.` : code === 'ECONNREFUSED' ? `En ${at} no hay nada escuchando.` : `No se puede conectar con ${at}.`, 'url');
  }
  const text = await metrics(c);
  const reads = text != null && /^(cs_|process_start)/m.test(text);
  if (!reads && c.metrics) throw new Invalid('En esa dirección no hay métricas de CrowdSec.', 'metrics');
  return { version: /^cs_info\{[^}]*version="v?([\w.]{1,20})/m.exec(text ?? '')?.[1] ?? null, metrics: reads };
}

export async function alertsFor(ip) {
  return ((await call('GET', `/alerts?ip=${encodeURIComponent(ip)}&limit=50`, undefined, true, 4000)) ?? []).map(slim);
}

// Lo que queda de un bloqueo, en segundos: «719h59m58s».
export const seconds = (d) => [...String(d ?? '').matchAll(/([\d.]+)(h|ms|m|s)/g)].reduce((n, [, v, u]) => n + v * { h: 3600, m: 60, s: 1, ms: 0.001 }[u], 0);
// Bloqueos vigentes. Los simulados no cuentan: no bloquean nada. Una IP bloqueada varias veces sigue
// bloqueada hasta que caduca el último, así que se enseña ese.
export async function activeBlocks() {
  const alerts = (await call('GET', '/alerts?has_active_decision=true&include_capi=false&simulated=false&limit=0')) ?? [];
  const out = new Map();
  for (const a of alerts) {
    for (const d of a.decisions ?? []) {
      if (d.simulated || a.simulated || d.type !== 'ban' || String(d.duration).startsWith('-')) continue;
      if (out.has(d.value) && seconds(out.get(d.value).duration) >= seconds(d.duration)) continue;
      out.set(d.value, { value: d.value, scope: d.scope, duration: d.duration, origin: d.origin, reason: d.scenario, created: a.created_at });
    }
  }
  return [...out.values()];
}

// Lo que CrowdSec ha detectado por sí mismo en las últimas 24 horas.
export async function detections() {
  return ((await call('GET', '/alerts?since=24h&include_capi=false&limit=5000', undefined, true, 30000)) ?? []).filter(isDetection).map(slim);
}

export async function addBlocks(list) {
  const now = new Date().toISOString();
  await call('POST', '/alerts', list.map(({ value, duration, reason, isRange = false }) => {
    const scope = isRange ? 'Range' : 'Ip';
    return {
      scenario: reason, scenario_hash: '', scenario_version: '', message: reason,
      events_count: 1, start_at: now, stop_at: now, capacity: 0, leakspeed: '0', simulated: false,
      events: [], source: { scope, value, ...(isRange ? { range: value } : { ip: value }) },
      decisions: [{ duration, origin: 'cscli', scenario: reason, scope, type: 'ban', value }],
    };
  }));
}
export const addBlock = (value, isRange, duration, reason) => addBlocks([{ value, isRange, duration, reason }]);

export async function removeBlock(value, isRange) {
  const r = await call('DELETE', `/decisions?scopes=${isRange ? 'Range' : 'Ip'}&value=${encodeURIComponent(value)}`);
  return +(r?.nbDeleted ?? 0);
}
