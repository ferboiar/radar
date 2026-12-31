import { safeHop } from './outside.js';

// Listas públicas de IP que atacan. Pocas y que aporten cosas distintas: FireHOL ya trae dentro las de Spamhaus y DShield.
// «terms»: lo que pide quien la hace. Todas se bajan dos veces al día, por debajo de lo que admiten.
export const CATALOG = [
  { id: 'firehol1', name: 'FireHOL, nivel 1', what: 'Redes enteras dedicadas a atacar. Pensada para equivocarse poco.', url: 'https://iplists.firehol.org/files/firehol_level1.netset', site: 'https://iplists.firehol.org/?ipset=firehol_level1', terms: 'Incluye la de DShield, solo para uso no comercial.' },
  { id: 'ipsum', name: 'IPsum, nivel 3', what: 'IP que salen a la vez en 3 o más listas de otros.', url: 'https://raw.githubusercontent.com/stamparm/ipsum/master/levels/3.txt', site: 'https://github.com/stamparm/ipsum', terms: 'Uso libre.' },
  { id: 'cinsscore', name: 'CINS Army', what: 'IP con mala fama según los sensores de Sentinel IPS.', url: 'https://cinsscore.com/list/ci-badguys.txt', site: 'https://cinsscore.com/', terms: 'Uso gratuito.' },
  { id: 'blocklistde', name: 'blocklist.de', what: 'IP que han atacado a otros servidores en las últimas 48 horas.', url: 'https://lists.blocklist.de/lists/all.txt', site: 'https://www.blocklist.de/en/export.html', terms: 'Uso gratuito, sin garantías.' },
  { id: 'turris', name: 'Turris Sentinel', what: 'IP que han atacado a los routers Turris.', url: 'https://view.sentinel.turris.cz/greylist-data/greylist-latest.csv', site: 'https://view.sentinel.turris.cz/', terms: 'Solo para uso no comercial.' },
  { id: 'abuseipdb', name: 'AbuseIPDB', what: 'Las IP más denunciadas de la última semana. Es la más grande, y también la que más puede equivocarse.', url: 'https://raw.githubusercontent.com/borestad/blocklist-abuseipdb/main/abuseipdb-s100-7d.ipv4', site: 'https://github.com/borestad/blocklist-abuseipdb', terms: 'Es una copia de otra persona: puede desaparecer. AbuseIPDB solo es gratis para uso no comercial.' },
];
const original = (id) => CATALOG.find((l) => l.id === id);
export const OWN_ID = /^own-[a-f0-9]{8}$/;
export const MAX_OWN = 20;

const line = (v, max) => (typeof v === 'string' ? v.replace(/[\0-\x1f\x7f]/g, ' ').trim().slice(0, max) : '');
// Solo HTTPS, a un servidor público y sin usuario ni contraseña en la dirección.
export function cleanUrl(v) {
  try {
    const u = new URL(line(v, 1000));
    return safeHop(u) && !u.username && !u.password && (!u.port || u.port === '443') ? u.href : null;
  } catch {
    return null;
  }
}
const source = (v) => ({ name: line(v?.name, 40), what: line(v?.what, 160), url: cleanUrl(v?.url) });
const good = (s) => !!(s.name && s.url);

// Lo que se guarda: cuáles se observan (on), dónde bloquea cada una (cut), lo cambiado en las de serie (edits), las propias (own), las de
// serie que se han quitado (gone) y si se actualizan solas (auto).
export function cleanLists(v) {
  const own = [];
  for (const x of Array.isArray(v.own) ? v.own : []) {
    const s = source(x);
    if (OWN_ID.test(x?.id) && good(s) && !own.some((o) => o.id === x.id) && own.length < MAX_OWN) own.push({ id: x.id, ...s });
  }
  const edits = {};
  for (const [id, x] of Object.entries(v.edits ?? {})) if (original(id) && good(source(x))) edits[id] = source(x);
  const gone = [...new Set(Array.isArray(v.gone) ? v.gone : [])].filter(original);
  const exists = (id) => (original(id) ? !gone.includes(id) : own.some((o) => o.id === id));
  const on = [...new Set((Array.isArray(v.on) ? v.on : []).filter(exists))];
  const cut = {};
  for (const id of on) {
    const at = [...new Set((Array.isArray(v.cut?.[id]) ? v.cut[id] : []).filter((e) => /^[a-z0-9]{1,16}$/.test(e)))].slice(0, 20);
    if (at.length) cut[id] = at; // solo corta lo que se observa
  }
  return { on, cut, edits, own, gone, auto: v.auto !== false };
}
// Todas las que hay, tal como están ahora. Quien cambia la dirección de una de serie ya no baja la de su autor: sus condiciones no valen.
export function merged({ edits, own, gone = [] }) {
  return [
    ...CATALOG.filter((l) => !gone.includes(l.id)).map((l) => {
      const e = edits[l.id];
      if (!e) return { ...l, own: false, edited: false };
      return { ...l, ...e, ...(e.url !== l.url && { site: null, terms: null }), own: false, edited: true };
    }),
    ...own.map((l) => ({ ...l, site: null, terms: null, own: true, edited: false })),
  ];
}
