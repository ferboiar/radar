// «Exposición» en el panel: qué puertos acepta el router desde Internet y cuántos intentos iban a ellos.
import { el, num, plural, ago, portInfo, swap } from './common.js';

const VPN = /Tailscale|WireGuard/;

export function drawExposure(box, d, { port, exposed, setFilter }) {
  if (!d.at) return swap(box, el('p', { class: 'muted' }, 'El router aún no ha informado de los puertos que tiene abiertos. Lo hace cada 5 minutos.'));
  const k = d.ports.length;
  const n = +d.n;
  const them = k === 1 ? 'ese puerto' : 'uno de ellos';
  const summary = !k || !+d.total ? null
    : n ? `${num(n)} de ${plural(+d.total, 'intento anotado', 'intentos anotados')} ${n === 1 ? 'iba' : 'iban'} a ${them}. El resto chocó con puertos cerrados.`
      : `Ninguno de los ${num(d.total)} intentos anotados iba a ${them}: todos chocaron con puertos cerrados.`;
  const row = (p) => {
    const range = p.to > p.from;
    const info = range ? p.proto : portInfo({ dport: p.from, proto: p.proto });
    const target = String((p.dest ?? p).from); // lo redirigido se anota con el puerto de destino
    const fresh = p.since && Date.now() - new Date(p.since) < 7 * 86400e3;
    const seen = !p.logged ? 'Sin recuento: el router lo acepta antes de anotarlo.'
      : `${plural(+p.n, 'intento', 'intentos')}${+p.n ? ` de ${num(p.ips)} IP` : ''}.${VPN.test(info) && +p.n ? ' Puede incluir tus propias conexiones.' : ''}`;
    return el('li', {},
      el('div', {},
        el('span', {}, el('b', {}, range ? `${p.from} a ${p.to}` : String(p.from)), ' ', el('span', { class: 'muted' }, info), fresh && el('span', { class: 'new' }, `Abierto ${ago(p.since)}`)),
        el('small', {}, p.dest && `Redirigido a ${p.dest.ip}. `, seen)),
      p.logged && !range && +p.n > 0 && el('button', {
        type: 'button', 'data-key': `exp${p.from}`, 'aria-pressed': port === target ? 'true' : 'false', 'aria-label': `Ver solo los intentos al puerto ${p.from}`, onclick: () => setFilter('port', target),
      }, 'Ver'));
  };
  swap(box,
    el('p', { class: 'lead' }, k ? `Tu router acepta conexiones de Internet en ${plural(k, 'puerto', 'puertos')}.` : 'Tu router no acepta ninguna conexión que empiece en Internet.'),
    summary && el('p', {}, summary),
    k > 0 && el('ul', { class: 'items' }, d.ports.map(row)),
    k > 1 && (n > 0 || exposed) && el('button', { type: 'button', class: 'plain', 'data-key': 'exposed', onclick: () => setFilter('exposed', exposed ? null : 1) }, exposed ? 'Ver todos los intentos' : 'Ver solo los intentos a puertos abiertos'),
    Date.now() - new Date(d.at) > 20 * 60e3 && el('p', { class: 'muted' }, `El último informe del router es de ${ago(d.at)}.`));
}
