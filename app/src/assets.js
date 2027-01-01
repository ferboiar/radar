// Páginas, código y estilos. Se guardan comprimidos en memoria y las páginas los piden con una dirección que cambia
// con su contenido (/_/a1b2c3/dashboard.js): el navegador los conserva para siempre y al volver no pide nada.
// Como el código se importa con rutas relativas, basta cambiar la dirección en la página.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const TYPES = { '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8' };
const TEXT = new Set(['.js', '.css', '.html', '.svg', '.json', '.txt']);

// Los que necesita cada página, también los que importan otros: se piden todos a la vez y no uno tras otro.
export function graph(name, read, seen = new Set()) {
  if (seen.has(name)) return seen;
  seen.add(name);
  for (const [, file] of read(name).matchAll(/^(?:import|export)\s[^;]*?from\s+'\.\/([\w-]+\.js)'/gm)) graph(file, read, seen);
  return seen;
}

// langOf y fill ponen los textos de cada página en el idioma de quien la pide.
// root: carpeta de las páginas. extra: { prefijo: carpeta } de las bibliotecas. live: los ficheros cambian mientras se programa.
export function assets(root, extra, { live = false, dynamic = [], langOf = () => '', fill = (html) => html } = {}) {
  const files = new Map(); // fichero → { data, gzip, etag, type, stamp }
  let version = '';
  function get(file) {
    const old = files.get(file);
    if (old && !live) return old;
    let s;
    try {
      s = fs.statSync(file);
    } catch {
      return null;
    }
    if (!s.isFile()) return null;
    const stamp = `${s.mtimeMs}:${s.size}`;
    if (old?.stamp === stamp) return old;
    const ext = path.extname(file);
    const data = fs.readFileSync(file);
    const f = { data, stamp, type: TYPES[ext] ?? 'application/octet-stream', gzip: TEXT.has(ext) && data.length > 1000 ? zlib.gzipSync(data, { level: 9 }) : null, etag: `"${crypto.createHash('sha256').update(data).digest('hex').slice(0, 16)}"` };
    files.set(file, f);
    return f;
  }
  // Nada fuera de sus carpetas, ni ocultos.
  function find(url) {
    let name;
    try {
      name = decodeURIComponent(url);
    } catch {
      return null;
    }
    if (/\0|\\|(^|\/)\.|\/$/.test(name)) return null;
    const lib = Object.keys(extra).find((p) => name.startsWith(p));
    const [base, rest] = lib ? [extra[lib], name.slice(lib.length)] : [root, name.slice(1)];
    const file = path.join(base, rest);
    return file.startsWith(base + path.sep) ? file : null;
  }
  const text = (name) => get(path.join(root, name))?.data.toString('utf8') ?? '';
  // De las bibliotecas basta la lista de ficheros con su tamaño: leer cientos de banderas al arrancar no aporta nada.
  const libs = Object.entries(extra).map(([prefix, dir]) => fs.readdirSync(dir).sort().map((f) => prefix + f + fs.statSync(path.join(dir, f)).size).join()).join();
  function stamp() {
    const hash = crypto.createHash('sha256').update(libs);
    for (const f of fs.readdirSync(root).filter((n) => /\.(js|css|svg)$/.test(n)).sort()) hash.update(f).update(get(path.join(root, f)).data);
    return (version = hash.digest('hex').slice(0, 10));
  }
  stamp();
  const pages = new Map();
  function page(name, lang) {
    if (live) stamp();
    const key = `${lang} ${name}`;
    const old = pages.get(key);
    if (old && !live) return old;
    const source = get(path.join(root, name))?.data.toString('utf8');
    if (source == null) return null;
    const at = `/_/${version}`;
    const main = /<script type="module" src="\/([\w-]+\.js)">/.exec(source)?.[1];
    const all = main ? [...graph(main, text)].filter((f) => f !== main) : [];
    const html = fill(source, lang)
      .replace(/(<script [^>]*src=|<link rel="stylesheet" href=|<img src=)"(\/(?!theme\.css)[\w./-]+\.(?:js|css|svg))"/g, (_, tag, url) => `${tag}"${at}${url}"`)
      .replace('</head>', () => `${all.map((f) => `<link rel="modulepreload" href="${at}/${f}">\n`).join('')}</head>`);
    const data = Buffer.from(html);
    const p = { data, gzip: zlib.gzipSync(data, { level: 9 }), type: TYPES['.html'], etag: `"${crypto.createHash('sha256').update(data).digest('hex').slice(0, 16)}"` };
    pages.set(key, p);
    return p;
  }
  function send(req, res, f, cache) {
    res.set({ 'content-type': f.type, 'cache-control': cache, etag: f.etag });
    if (f.gzip) res.vary('Accept-Encoding');
    if (req.fresh) return res.status(304).end();
    const zipped = f.gzip && req.acceptsEncodings('gzip', 'identity') === 'gzip';
    if (zipped) res.set('content-encoding', 'gzip');
    const body = zipped ? f.gzip : f.data;
    res.set('content-length', body.length);
    res.end(req.method === 'HEAD' ? undefined : body);
  }
  return function serve(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const own = /^\/_\/([0-9a-f]{10})(\/.+)$/.exec(req.path);
    if (own) {
      // Lo que depende de quien ha entrado lo contesta la web, con la misma dirección relativa.
      if (dynamic.includes(own[2])) {
        req.url = own[2];
        return next();
      }
      const file = find(own[2]);
      const f = file && !file.endsWith('.html') && get(file);
      // Una página abierta desde antes de actualizar pide la versión anterior: recibe la de ahora, sin conservarla.
      return f ? send(req, res, f, own[1] === version ? 'public, max-age=31536000, immutable' : 'no-cache') : next();
    }
    if (dynamic.includes(req.path)) return next();
    const name = req.path === '/' ? 'index.html' : /^\/([\w-]+)(?:\.html)?$/.exec(req.path)?.[1] + '.html';
    const p = /^[\w-]+\.html$/.test(name) && page(name, langOf(req, res));
    if (p) return send(req, res, p, 'no-cache');
    const file = find(req.path);
    const f = file && get(file);
    if (!f) return next();
    send(req, res, f, [...Object.keys(extra), '/fonts/'].some((x) => req.path.startsWith(x)) ? 'public, max-age=604800' : 'no-cache');
  };
}
