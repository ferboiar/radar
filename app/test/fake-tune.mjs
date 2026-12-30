// Hace el papel de crowdsec/vigilar.sh para ver la interfaz en local: acepta lo que se le pide tras un par de segundos.
// Con 13 puertos o veces dice que no, para ver cómo se enseña el error.
import fs from 'node:fs';
import path from 'node:path';
const DIR = process.env.RADAR_CROWDSEC;
const [ORDER, STATE] = [path.join(DIR, 'orden', 'orden.json'), path.join(DIR, 'estado', 'estado.json')];
for (const f of [ORDER, STATE]) fs.mkdirSync(path.dirname(f), { recursive: true });
const rule = (name, capacity, leakspeed, filter = '') => ({ name, capacity, leakspeed, filter });
export const BASE = {
  rules: [rule('radar/escaneo-lento', 8, '30m'), rule('radar/insistencia-puerto', 15, '5m'), rule('radar/puerto-sensible', 4, '30m', "evt.Parsed.dst_port in ['22','23','445','1433','2375','3306','3389','5432','5900','6379','8443','27017']")],
  keep: { max_items: 50000, max_age: '400d' },
  logs: [{ file: 'nginx-pm.yaml', type: 'nginx-proxy-manager', files: ['/entradas/nginx-pm/*_access.log', '/entradas/nginx-pm/*_error.log'] }],
  files: ['d nginx-pm', 'd traefik', 'f nginx-pm/fallback_http_access.log', 'f nginx-pm/proxy-host-3_access.log', 'f nginx-pm/proxy-host-3_error.log', 'f nginx-pm/proxy-host-5_access.log', 'f nginx-pm/proxy-host-5_error.log', 'f traefik/access.log'],
  collections: ['crowdsecurity/iptables', 'crowdsecurity/nginx-proxy-manager'],
};
let [id, error, busy] = ['', '', false];
const report = () => fs.writeFileSync(STATE, JSON.stringify({ at: Math.floor(Date.now() / 1000), id, error, ...BASE }));
report();
setInterval(report, 10e3).unref();
setInterval(() => {
  let o;
  try { o = JSON.parse(fs.readFileSync(ORDER, 'utf8')); } catch { return; }
  if (busy || o.id === id) return;
  busy = true;
  setTimeout(() => {
    [id, error, busy] = [o.id, Object.values(o.rules ?? {}).some((r) => r.capacity === 13) ? 'CrowdSec no ha aceptado el cambio: bad config: capacity' : '', false];
    report();
  }, 1500);
}, 300).unref();
