// Bases de geolocalización en miniatura y un DB-IP de mentira, para probar sin descargar nada.
import http from 'node:http';
import { gzipSync } from 'node:zlib';
import { randomBytes } from 'node:crypto';

const int = (n, size) => { const b = Buffer.alloc(size); b.writeUIntBE(n, 0, size); return b; };
const head = (type, size) => {
  const small = Math.min(size, 29);
  const first = type < 8 ? [(type << 5) | small] : [small, type - 7];
  return Buffer.concat([Buffer.from(first), size > 28 ? int(size - 29, 1) : Buffer.alloc(0)]);
};
const encode = (v) => {
  if (typeof v === 'string') return Buffer.concat([head(2, Buffer.byteLength(v)), Buffer.from(v)]);
  if (typeof v === 'number') return Number.isInteger(v) ? Buffer.concat([head(6, 4), int(v, 4)]) : (() => { const b = Buffer.alloc(8); b.writeDoubleBE(v); return Buffer.concat([head(3, 8), b]); })();
  if (Array.isArray(v)) return Buffer.concat([head(11, v.length), ...v.map(encode)]);
  return Buffer.concat([head(7, Object.keys(v).length), ...Object.entries(v).flatMap(([k, x]) => [encode(k), encode(x)])]);
};
// Dos mitades de Internet, cada una con su ficha. «fat» la hace pesar más.
export function mini(kind, build, { low, high, type, fat = 0 } = {}) {
  const place = (cc, name, lat, lon) => ({ country: { iso_code: cc, names: { en: name, es: name } }, city: { names: { en: name } }, location: { latitude: lat, longitude: lon } });
  const [a, b] = kind === 'city' ? [low ?? place('ES', 'España', 40.5, -3.5), high ?? place('FR', 'Francia', 48.5, 2.5)]
    : [low ?? { autonomous_system_number: 64500, autonomous_system_organization: 'Uno' }, high ?? { autonomous_system_number: 64501, autonomous_system_organization: 'Dos' }];
  const first = encode(a);
  const data = Buffer.concat([first, encode(b), randomBytes(fat)]);
  const tree = Buffer.concat([int(1 + 16, 3), int(1 + 16 + first.length, 3)]);
  return Buffer.concat([tree, Buffer.alloc(16), data, Buffer.from('abcdef', 'hex'), Buffer.from('MaxMind.com'), encode({
    binary_format_major_version: 2, binary_format_minor_version: 0, build_epoch: Math.floor(new Date(build) / 1000),
    database_type: type ?? (kind === 'city' ? 'DBIP-City-Lite' : 'DBIP-ASN-Lite'), ip_version: 4, node_count: 1, record_size: 24, languages: ['es'], description: { es: 'prueba' },
  })]);
}
// files: { 'city-2026-12': Buffer } ya comprimidos; una función puede contestar a su manera.
export function serve(files, { port = 0, chunk = 0, pause = 0 } = {}) {
  const asked = [];
  const server = http.createServer(async (req, res) => {
    const m = /\/dbip-(\w+)-lite-(\d{4}-\d\d)\.mmdb\.gz$/.exec(req.url);
    asked.push(`${req.method} ${m?.[1]}-${m?.[2]}`);
    const f = files[`${m?.[1]}-${m?.[2]}`];
    if (typeof f === 'function') return f(req, res);
    if (!f) return res.writeHead(404).end();
    res.writeHead(200, { 'content-length': f.length });
    if (req.method === 'HEAD') return res.end();
    for (let i = 0; chunk && i < f.length; i += chunk) {
      res.write(f.subarray(i, i + chunk));
      await new Promise((r) => setTimeout(r, pause));
    }
    res.end(chunk ? undefined : f);
  });
  return new Promise((r) => server.listen(port, '127.0.0.1', () => r({ url: `http://127.0.0.1:${server.address().port}`, asked, close: () => { server.closeAllConnections(); server.close(); } })));
}
export const zip = (b) => gzipSync(b, { level: 1 });
