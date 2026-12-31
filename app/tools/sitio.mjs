// El manual como web suelta, para GitHub Pages: ficheros fijos y enlaces relativos, así que vale en cualquier carpeta.
//   npm run sitio            la escribe en ../sitio
//   npm run sitio -- CARPETA
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PAGES, page, index } from '../src/manual-pages.js';
import { graph } from '../src/assets.js';
import { variables } from '../public/themes.js';

export const HOME = 'https://ferboiar.github.io/radar/';
const CODE = 'https://github.com/ferboiar/radar';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(root, 'public');
const read = (f) => fs.readFileSync(path.join(pub, f), 'utf8');
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const FIRST = PAGES[0].slug;
export const fileOf = (slug) => (slug === FIRST ? 'index.html' : `${slug}.html`);
const urlOf = (slug) => (slug === FIRST ? './' : `${slug}.html`);
const TITLE = 'Radar: quién intenta entrar en tu red';

// De las direcciones de la web de Radar a las de esta.
const local = (html) => html
  .replace(/(href|src|data-index)="\/manual\/indice\.json"/g, '$1="indice.json"')
  .replace(/href="\/manual(?:\/([\w-]+))?(#[\w-]+)?"/g, (_, slug = FIRST, at = '') => `href="${urlOf(slug)}${at}"`)
  .replace(/(href|src)="\/((?!\/)[\w./-]+)"/g, '$1="$2"');

const foot = `<footer class="site-foot"><p>Manual de Radar ${version}. <a href="${CODE}">Código en GitHub</a> · <a href="licencia.html">Licencia</a> · <a href="avisos.txt">Avisos de terceros</a></p><p>Las IP, los operadores y la ubicación de las capturas son inventados. Geolocalización: <a href="https://db-ip.com">DB-IP</a>.</p></footer>`;
function dress(html, { url, title, lead }) {
  const head = `<meta http-equiv="content-security-policy" content="default-src 'self'; style-src 'self' 'unsafe-inline'">
<link rel="canonical" href="${url}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${lead}">
<meta property="og:image" content="${HOME}capturas/mapa.webp">
<meta property="og:url" content="${url}">
<meta property="og:locale" content="es_ES">
`;
  return local(html)
    .replace(/<title>[^<]*/, () => `<title>${title}`)
    .replace('</head>', () => `${head}</head>`)
    .replace(/<a id="to-app"[^>]*>[^<]*<\/a>/, () => `<a id="to-app" class="button" href="${CODE}">Ver en GitHub</a>`)
    .replace('</main>', () => `${foot}\n  </main>`);
}

export function build(to) {
  fs.mkdirSync(to, { recursive: true });
  const write = (f, data) => {
    fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true });
    fs.writeFileSync(path.join(to, f), data);
  };
  const copy = (f) => write(f, fs.readFileSync(path.join(pub, f)));
  const list = index();
  const shots = new Set(['mapa.webp']);
  for (const p of list) {
    let html = dress(page(p.slug), { url: HOME + (p.slug === FIRST ? '' : fileOf(p.slug)), title: p.slug === FIRST ? TITLE : `${p.title} · Manual de Radar`, lead: p.lead.replace(/"/g, '&quot;') });
    // Quien llega aquí aún no tiene Radar.
    if (p.slug === FIRST) html = html.replace(/(<p class="lead">.*<\/p>)/, (_, lead) => `${lead}\n    <p class="site-start"><a class="button primary" href="requisitos.html">Qué necesitas</a> <a class="button" href="instalacion.html">Instalar Radar</a></p>`);
    for (const [, f] of html.matchAll(/src="capturas\/([\w.-]+)"/g)) shots.add(f);
    write(fileOf(p.slug), html);
  }
  // Se enseña en cualquier dirección que no exista, también más adentro: por eso lleva la dirección entera de la que cuelga todo.
  write('404.html', dress(page(FIRST), { url: HOME, title: 'No existe · Manual de Radar', lead: 'Esa página no existe.' })
    .replace('<meta charset="utf-8">', () => `<meta charset="utf-8">\n<base href="${new URL(HOME).pathname}">\n<meta name="robots" content="noindex">`)
    .replace(/<link rel="canonical"[^>]*>\n/, '').replace(' aria-current="page"', '')
    .replace(/(<a class="skip" href=")#main/, `$1${new URL(HOME).pathname}#main`)
    .replace(/<main[\s\S]*?<\/main>/, () => '<main id="main" tabindex="-1"><h1>Esa página no existe</h1><p class="lead">Puede que haya cambiado de nombre. Búscala arriba o <a href="./">empieza por el principio</a>.</p></main>')
    .replace(/(<aside id="toc"[^>]*>)[\s\S]*?<\/aside>/, '$1</aside>'));
  write('indice.json', JSON.stringify(list.map((p) => ({ ...p, url: urlOf(p.slug) }))));
  write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${list.map((p) => `<url><loc>${HOME}${p.slug === FIRST ? '' : fileOf(p.slug)}</loc></url>`).join('\n')}\n</urlset>\n`);
  write('style.css', read('style.css').replaceAll('url(/fonts/', 'url(fonts/'));
  write('theme.css', `${read('themes/default.css').replaceAll('url(/fonts/', 'url(fonts/')}\n:root{${Object.entries(variables('default', {})).map(([k, v]) => `${k}:${v}`).join(';')}}\n`);
  for (const f of ['manual.css', 'icon.svg', 'licencia.txt', 'avisos.txt', ...graph('manual.js', read)]) copy(f);
  for (const [, f] of `${read('style.css')}${read('themes/default.css')}`.matchAll(/url\(\/(fonts\/[\w.-]+)\)/g)) copy(f);
  copy('fonts/LICENSE.txt');
  for (const f of shots) copy(`capturas/${f}`);
  return list.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const to = path.resolve(process.argv[2] ?? path.join(root, '../sitio'));
  console.log(`${build(to)} páginas en ${to}`);
}
