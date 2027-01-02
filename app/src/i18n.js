// Los idiomas: un fichero por cada uno en app/i18n, con su nombre dentro (_name). Añadir uno es añadir su fichero.
// El español es el original: con él está ajustada la maquetación, y lo que falte en otro idioma sale en español.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { translator } from '../public/i18n.js';

export const DIR = path.resolve(import.meta.dirname, '../i18n');
export const BASE = 'es-ES';
const FILE = /^([a-z]{2,3}(?:-[A-Z]{2})?)\.json$/;
export const codes = () => fs.readdirSync(DIR).map((f) => FILE.exec(f)?.[1]).filter(Boolean).sort();
export const load = (lang) => JSON.parse(fs.readFileSync(path.join(DIR, `${lang}.json`), 'utf8'));

const LIVE = !!process.env.RADAR_TRY_LANG;
let known;
function all() {
  if (known && !LIVE) return known;
  const base = load(BASE);
  return (known = new Map(codes().map((lang) => {
    const texts = lang === BASE ? base : { ...base, ...load(lang) };
    return [lang, { texts, t: translator(texts, lang) }];
  })));
}
export const translate = (lang) => all().get(lang).t;

// Aún no se puede elegir en Ajustes: solo Análisis está pasada. Al programar se prueba con ?lang=en-GB, y se recuerda.
export function langOf(req, res) {
  if (!LIVE) return BASE;
  const has = (x) => (all().has(x) ? x : null);
  const asked = has(req.query?.lang);
  if (asked) res.cookie('radar-lang', asked, { sameSite: 'strict' });
  return asked ?? has(/(?:^|; )radar-lang=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1]) ?? BASE;
}

// Las páginas llevan {{clave}} donde va cada texto. Una traducción es siempre texto, nunca HTML.
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const fill = (html, lang) => html.replace(/\{\{([\w.]+)\}\}/g, (_, key) => esc(key === 'lang' ? lang.split('-')[0] : translate(lang)(key)));
// Lo mismo para el código de las páginas, como módulo.
export const textsCode = (lang) => `export const LANG = ${JSON.stringify(lang)};\nexport const TEXTS = ${JSON.stringify(all().get(lang).texts).replaceAll('<', '\\u003c')};\n`;
const modules = new Map();
export function sendTexts(req, res) {
  const lang = langOf(req, res);
  if (LIVE || !modules.has(lang)) modules.set(lang, zlib.gzipSync(textsCode(lang), { level: 9 }));
  res.set('cache-control', 'no-cache').type('js').vary('Accept-Encoding');
  if (req.acceptsEncodings('gzip', 'identity') === 'gzip') res.set('content-encoding', 'gzip').send(modules.get(lang));
  else res.send(textsCode(lang));
}
