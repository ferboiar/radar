// Frases de «Qué ha cambiado». Las comparten el panel y la página de análisis.
import { el, num, plural, country, portInfo, portName, shortDate } from './common.js';

const SPAN = { '1h': '1 hora', '24h': '24 horas', '7d': '7 días', '30d': '30 días' };
const before = (r) => (r === '1h' ? 'la hora anterior' : `${r === '24h' ? 'las' : 'los'} ${SPAN[r]} anteriores`);
const was = (x) => (x.p ? `antes ${num(x.p)}` : 'antes ninguno');
const tries = (n) => plural(n, 'intento', 'intentos');

// Devuelve [dirección, contenido] de cada hallazgo.
function phrase(f, r, link) {
  const go = (q, text) => el('a', { href: link(q), 'data-key': q }, text);
  if (f.type === 'total') return [f.pct > 0 ? 'up' : 'down', [`Un ${num(Math.abs(f.pct))} % ${f.pct > 0 ? 'más' : 'menos'} de intentos que en ${before(r)}.`]];
  if (f.type === 'returned') return ['back', [el('a', { href: `/ip?ip=${f.ip}`, 'data-key': f.ip }, f.ip), ` ha vuelto tras terminar su bloqueo: ${tries(f.n)}.`]];
  if (f.type === 'port') return ['up', [f.dport ? go(`port=${f.dport}`, `Puerto ${f.dport}`) : portName(f), f.dport ? ` (${portInfo(f)})` : '', `: ${tries(f.n)}, ${was(f)}.`]];
  if (f.type === 'country') return ['up', [f.cc ? go(`cc=${f.cc}`, country(f.cc)) : 'País desconocido', `: ${tries(f.n)}, ${was(f)}.`]];
  return ['up', [f.asn ? go(`asn=${f.asn}`, f.org ?? `AS${f.asn}`) : 'Operador desconocido', `: ${tries(f.n)}, ${was(f)}.`]];
}
const WORD = { up: 'Sube: ', down: 'Baja: ', back: 'Vuelve: ' };

export function changesNodes(d, link) {
  const note = (t) => [el('p', { class: 'muted' }, t)];
  if (!d.range) return note('Elige un periodo de 30 días o menos para compararlo con el anterior.');
  if (d.retention) return note(`Para comparar con ${before(d.range)} hay que guardar el detalle más de ${d.retention} días. Se cambia en Ajustes, Sistema, Retención.`);
  if (!d.ready) return note(d.readyAt ? `Para comparar hacen falta dos periodos completos de ${SPAN[d.range]}. Podrás verlo a partir del ${shortDate(d.readyAt)}.` : 'Aún no hay intentos con los que comparar.');
  if (!d.findings.length) return note(`Nada fuera de lo habitual respecto a ${before(d.range)}.`);
  return [el('ul', { class: 'findings' }, d.findings.map((f) => {
    const [dir, text] = phrase(f, d.range, link);
    return el('li', { class: dir }, el('span', { class: 'sr' }, WORD[dir]), el('span', {}, text));
  }))];
}

export function versus(x) {
  if (!x.p) return 'nuevo';
  const pct = Math.round((x.n / x.p - 1) * 100);
  const delta = pct === 0 ? 'igual' : pct > 900 ? `${num(Math.round(x.n / x.p))} veces más` : `${pct > 0 ? '+' : '−'}${num(Math.abs(pct))} %`;
  return `antes ${num(x.p)}, ${delta}`;
}
