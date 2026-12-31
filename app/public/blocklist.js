// Lista de bloqueos: buscar en ella y saber qué parte confirma el router. Sin página, para poder probarlo.
const number = (ip) => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  return m && m.slice(1).every((x) => +x < 256) ? m.slice(1).reduce((n, x) => n * 256 + +x, 0) : null;
};
const plain = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

// Una IP entera encuentra también la red bloqueada que la contiene.
export function holds(value, ip) {
  const [net, bits = 32] = value.split('/');
  const [a, b] = [number(net), number(ip)];
  const size = 2 ** (32 - bits);
  return a != null && b != null && Math.floor(a / size) === Math.floor(b / size);
}
// rows: { value, text, zone }, con zone 'cc', 'asn' o 'list'.
export const kindOf = (r) => (r.zone === 'list' ? 'list' : r.zone ? 'zone' : 'ip');
// kind: '' todos, 'ip' IP y redes, 'zone' países y operadores, 'list' listas públicas.
export function search(rows, text, kind = '') {
  const q = plain(text).trim();
  const whole = number(q) != null;
  return rows.filter((r) => (!kind || kind === kindOf(r)) && (!q || (whole ? !r.zone && holds(r.value, q) : plain(r.text).includes(q))));
}

// El router no dice qué bloqueos tiene, sino cuántos, y cada 5 minutos. Los posteriores a su último aviso aún
// no pueden constar. Recoge los cambios cada pocos segundos: por eso se deja un minuto de margen.
export function confirmed(blocks, router) {
  if (!router?.at) return { missing: 0, fresh: blocks.length };
  const limit = new Date(router.at) - 60e3;
  const old = blocks.filter((b) => new Date(b.created) <= limit).length;
  return { missing: Math.max(0, old - (+router.count || 0)), fresh: blocks.length - old };
}
