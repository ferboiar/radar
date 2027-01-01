// Información pública de una IP y de su operador, en la página de detalle.
import { el, api, num, plural, ago, country, swap, portName, portInfo, toastError } from './common.js';
import { verdict } from './verdict.js';

const long = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' });
const when = (d) => (d ? long.format(new Date(d)) : null);
const NAMES = {
  registry: 'el registro oficial', route: 'RIPEstat (rutas)', abuse: 'RIPEstat (contacto)', dns: 'el DNS', shodan: 'Shodan', dshield: 'DShield', tor: 'Tor', drop: 'Spamhaus', peering: 'PeeringDB', reach: 'RIPEstat (tamaño)', feeds: 'las listas de atacantes', ipsum: 'IPsum', abuseipdb: 'AbuseIPDB', virustotal: 'VirusTotal',
};
const TAGS = {
  scanner: 'escáner', cloud: 'nube', vpn: 'VPN', proxy: 'proxy', tor: 'Tor', cdn: 'CDN', compromised: 'comprometida', malware: 'programas maliciosos', c2: 'servidor de control de malware', honeypot: 'trampa para atacantes',
  database: 'base de datos', iot: 'dispositivo conectado', ics: 'control industrial', 'eol-product': 'software sin soporte', 'self-signed': 'certificado autofirmado', starttls: 'correo cifrado', devops: 'herramientas de desarrollo', videogame: 'videojuegos',
};
const out = (href, text, props = {}) => el('a', { href, target: '_blank', rel: 'noreferrer', ...props }, text);
// La dirección la escribe el dueño de la IP: no puede añadir destinatarios ni texto al correo.
const mail = (m) => el('a', { href: `mailto:${encodeURIComponent(m).replace('%40', '@')}` }, m);
const lines = (list) => list.flatMap((x, i) => (i ? [el('br'), x] : [x]));
// Filas [nombre, valor, señal]: las que no tienen dato no se pintan.
const facts = (rows) => el('dl', { class: 'known' }, rows.filter(([, v]) => v && !(Array.isArray(v) && !v.length))
  .map(([k, v, flag]) => el('div', {}, el('dt', {}, k), el('dd', { class: flag ? 'flag' : null }, v))));
const part = (title, ...kids) => el('div', {}, el('h3', {}, title), ...kids);

// Contexto que no penaliza por sí mismo, pero cambia cómo leer lo demás.
function context(d) {
  const say = [];
  if (d.scanner) say.push(`Es ${d.scanner}, un buscador conocido que recorre todo Internet para catalogar servicios abiertos.`);
  if (d.tor && !d.tor.exit) say.push('Es un nodo de la red Tor.');
  if (d.reputation?.abuseipdb?.trusted) say.push('AbuseIPDB la tiene entre las direcciones de confianza.');
  return say.join(' ');
}
const LEVEL = { bad: 'Mala reputación', some: 'Con señales en contra', none: 'Nada en su contra' };
const KEYED = { abuseipdb: 'AbuseIPDB', virustotal: 'VirusTotal' };
function fame(d, v) {
  const missing = Object.keys(KEYED).filter((k) => !d.asks.includes(k) && !d.reputation?.[k]).map((k) => KEYED[k]);
  const extra = context(d);
  const doubt = Object.keys({ ...d.failed, ...d.reputation?.failed }).some((k) => ['drop', 'dshield', 'feeds', 'ipsum', 'abuseipdb', 'virustotal'].includes(k));
  return el('div', { class: `fame ${v.level}` },
    el('div', { class: 'judgement' },
      el('h3', {}, 'Reputación'),
      el('strong', {}, v.level === 'none' && (missing.length || doubt) ? 'Sin confirmar' : LEVEL[v.level]),
      el('p', {}, v.against.length ? `La ${v.against.length === 1 ? 'señala 1 fuente' : `señalan ${v.against.length} fuentes`}.` : 'Ninguna de las fuentes consultadas la señala. Las IP nuevas tardan en aparecer.'),
      extra && el('p', {}, extra)),
    el('div', {},
      v.against.length > 0 && el('ul', { class: 'against' }, v.against.map((x) => el('li', { class: x.serious ? 'serious' : null },
        out(x.href, x.from),
        el('span', {}, x.figure && el('b', {}, x.figure), x.figure && ' ', x.what, x.last && el('small', {}, `Última vez ${ago(x.last)}.`))))),
      v.clean.length > 0 && el('p', { class: 'muted' }, `Sin nada en contra: ${v.clean.join(', ')}.`),
      missing.length > 0 && el('p', { class: 'note' }, `${missing.join(' y ')} no se ${missing.length > 1 ? 'consultan' : 'consulta'}: falta ${missing.length > 1 ? 'su clave gratuita' : 'la clave gratuita'}. `, el('a', { href: '/settings#reputacion' }, 'Añadirla en Ajustes'))));
}

function address(d) {
  const r = d.registry ?? {};
  return part('La IP', facts([
    ['Nombre', d.dns && (d.dns.names.length ? [lines(d.dns.names), !d.dns.confirmed && el('small', {}, el('br'), 'Sin confirmar: el nombre no apunta de vuelta a esta IP')] : 'No tiene')],
    ['Red', [d.route?.prefix ?? r.cidr?.[0], r.name && el('small', {}, ` ${r.name}`)].filter(Boolean)],
    ['Rango asignado', r.range],
    ['Asignada a', r.org && [r.org, r.address && el('small', {}, el('br'), r.address)]],
    ['País de registro', r.country && country(r.country)],
    ['Registrada', r.registered && `${when(r.registered)}${r.registry ? `, en ${r.registry}` : ''}`],
    ['Último cambio', when(r.changed)],
    ['Dónde denunciar', (d.abuse?.length ? d.abuse : r.abuse ? [r.abuse] : []).length ? lines((d.abuse?.length ? d.abuse : [r.abuse]).map(mail)) : null],
  ]));
}
function company(d) {
  const o = d.operator;
  if (!o) return part('El operador', el('p', { class: 'muted' }, 'Ningún operador anuncia ahora esta red.'));
  const p = o.peering ?? {};
  const r = o.registry ?? {};
  const name = p.name ?? r.org ?? d.route?.holder ?? r.name;
  return part('El operador', facts([
    ['Nombre', [name, el('small', {}, ` AS${d.asn}`)].filter(Boolean)],
    ['Empresa', r.org !== name && r.org],
    ['A qué se dedica', p.types?.length && p.types.join(', ')],
    ['Web', p.web && out(p.web, p.web.replace(/^https?:\/\/(www\.)?|\/$/g, ''))],
    ['Sede', r.address ?? (r.country && country(r.country))],
    ['Tamaño', o.reach?.ips && `${plural(o.reach.ips, 'IP', 'IP')} en ${plural(o.reach.prefixes, 'red', 'redes')}`],
    ['Tráfico declarado', p.traffic],
    ['En Internet desde', when(o.reach?.since ?? r.registered)],
    ['En tu Radar', d.mine.asn && el('a', { href: `/?range=all&asn=${d.mine.asn}` }, `${plural(d.mine.n, 'intento', 'intentos')} desde ${plural(d.mine.ips, 'IP', 'IP')}`)],
  ]));
}
function open(d) {
  if (d.failed.shodan && !d.shodan) return part('Qué tiene abierto', el('p', { class: 'muted' }, 'Shodan no ha respondido.'));
  const s = d.shodan;
  if (!s) return part('Qué tiene abierto', el('p', { class: 'muted' }, 'Shodan no ha visto ningún servicio abierto en esta IP.'));
  return part('Qué tiene abierto', facts([
    ['Puertos', s.ports.length && el('ul', { class: 'ports' }, s.ports.map((p) => {
      const info = portInfo({ dport: p });
      return el('li', {}, el('b', {}, portName({ dport: p })), info && ` ${info}`);
    }))],
    ['Programas', s.software.join(', ')],
    ['Etiquetas', s.tags.map((t) => TAGS[t] ?? t).join(', '), s.tags.some((t) => ['compromised', 'malware', 'c2'].includes(t))],
    ['Otros nombres', s.hostnames.filter((h) => !d.dns?.names.includes(h)).length && lines(s.hostnames.filter((h) => !d.dns?.names.includes(h)))],
    ['Fallos conocidos', s.vulns.length && el('details', {}, el('summary', {}, `${num(s.vulns.length)} posibles`),
      el('p', { class: 'muted' }, 'Shodan los deduce de la versión del programa: puede que ya estén corregidos.'),
      el('p', { class: 'cves' }, s.vulns.flatMap((v) => [out(`https://nvd.nist.gov/vuln/detail/${v}`, v), ' '])))],
  ]));
}

// said recibe el veredicto cada vez que se sabe algo más.
export async function intel(ip, box, said = () => {}) {
  let shown = '';
  const load = async (refresh, quiet = false) => {
    if (!quiet) box.setAttribute('aria-busy', 'true');
    let d;
    try {
      d = await api(`/ip/${encodeURIComponent(ip)}/intel${refresh ? '?refresh=1' : ''}`);
    } catch (e) {
      box.removeAttribute('aria-busy');
      if (quiet) return;
      if (refresh) return toastError(e);
      said(null);
      return swap(box, el('h2', {}, 'Qué se sabe de ella'), el('p', { class: 'error' }, e.message));
    }
    box.removeAttribute('aria-busy');
    const missing = JSON.stringify([Object.keys(d.failed), Object.keys(d.operator?.failed ?? {}), Object.keys(d.reputation?.failed ?? {})]);
    if (quiet && missing === shown) return;
    shown = missing;
    const again = el('button', { type: 'button', class: 'plain', 'data-key': 'again', onclick: async () => {
      again.disabled = true;
      await load(true);
      again.disabled = false;
    } }, 'Volver a consultar');
    const lost = [...new Set([...Object.keys(d.failed), ...Object.keys(d.operator?.failed ?? {}), ...Object.keys(d.reputation?.failed ?? {})])].map((k) => NAMES[k] ?? k);
    const v = verdict(d, ip);
    said(d, v);
    // Las que la señalan ya se enlazan arriba, junto a lo que dicen de ella.
    const sites = [['AbuseIPDB', `https://www.abuseipdb.com/check/${ip}`], ['VirusTotal', `https://www.virustotal.com/gui/ip-address/${ip}`], ['GreyNoise', `https://viz.greynoise.io/ip/${ip}`], ['Shodan', `https://www.shodan.io/host/${ip}`],
      ['DShield', `https://isc.sans.edu/ipinfo/${ip}`], ['bgp.tools', `https://bgp.tools/${d.route?.prefix ? `prefix/${d.route.prefix}` : `search?q=${ip}`}`]].filter(([name]) => !v.against.some((x) => x.from === name));
    swap(box,
      el('h2', {}, 'Qué se sabe de ella'),
      fame(d, v),
      el('div', { class: 'intel' }, address(d), company(d), open(d)),
      lost.length > 0 && el('p', { class: 'note', style: 'margin:20px 0 0' }, `No ${lost.length === 1 ? 'ha' : 'han'} respondido ahora: ${lost.join(', ')}. Vuelve a intentarlo dentro de unos minutos.`),
      el('div', { class: 'elsewhere' },
        el('span', {}, 'Ver en'),
        sites.map(([name, href]) => out(href, name)),
        el('small', {}, `Consultado ${ago(d.at)}`), again));
  };
  await load(false);
  // El servidor sigue esperando a las fuentes lentas: se recoge lo que falte.
  for (const s of [6, 16]) if (shown.length > 10) await new Promise((r) => setTimeout(r, s * 1000)).then(() => load(false, true));
}
