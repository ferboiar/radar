// Frases de «Qué ha cambiado». Las comparten el panel y la página de análisis.
import { el, t, country, portInfo, portName, shortDate } from './common.js';

const before = (r) => t(`before.${r}`);
const attempts = (f) => t('unit.attempts', { n: f.n });
const was = (f) => (+f.p ? t('change.was', { n: f.p }) : t('change.was_none'));

// Devuelve [dirección, contenido] de cada hallazgo.
function phrase(f, r, link) {
  const go = (q, text) => el('a', { href: link(q), 'data-key': q }, text);
  const rise = (what) => ['up', t.nodes('change.rise', { what, attempts: attempts(f), was: was(f) })];
  if (f.type === 'total') return f.pct > 0 ? ['up', t('change.more', { n: f.pct, before: before(r) })] : ['down', t('change.fewer', { n: -f.pct, before: before(r) })];
  if (f.type === 'returned') return ['back', t.nodes('change.returned', { ip: el('a', { href: `/ip?ip=${f.ip}`, 'data-key': f.ip }, f.ip), attempts: attempts(f) })];
  if (f.type === 'port' && f.dport) return ['up', t.nodes('change.rise_port', { what: go(`port=${f.dport}`, t('change.port', { port: String(f.dport) })), info: portInfo(f), attempts: attempts(f), was: was(f) })];
  if (f.type === 'port') return rise(portName(f));
  if (f.type === 'country') return rise(f.cc ? go(`cc=${f.cc}`, country(f.cc)) : t('unknown.country'));
  return rise(f.asn ? go(`asn=${f.asn}`, f.org ?? `AS${f.asn}`) : t('unknown.operator'));
}

export function changesNodes(d, link) {
  const note = (text) => [el('p', { class: 'muted' }, text)];
  if (!d.range) return note(t('change.pick'));
  if (d.retention) return note(t('change.retention', { before: before(d.range), n: d.retention }));
  if (!d.ready) return note(d.readyAt ? t('change.wait', { span: t(`span.${d.range}`), date: shortDate(d.readyAt) }) : t('change.nothing_yet'));
  if (!d.findings.length) return note(t('change.usual', { before: before(d.range) }));
  return [el('ul', { class: 'findings' }, d.findings.map((f) => {
    const [dir, text] = phrase(f, d.range, link);
    return el('li', { class: dir }, el('span', { class: 'sr' }, t(`change.aria.${dir}`)), el('span', {}, text));
  }))];
}

export function versus(x) {
  if (!+x.p) return t('versus.new');
  const pct = Math.round((x.n / x.p - 1) * 100);
  if (!pct) return t('versus.same', { n: x.p });
  if (pct > 900) return t('versus.times', { n: x.p, times: Math.round(x.n / x.p) });
  return t(pct > 0 ? 'versus.up' : 'versus.down', { n: x.p, pct: Math.abs(pct) });
}
