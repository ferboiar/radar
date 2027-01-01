// La frase que abre el mapa: si hay algo de lo que ocuparse. Solo dice lo que Radar sabe. Sin página, para poder probarlo.
const num = (n) => new Intl.NumberFormat('es-ES', { useGrouping: 'always' }).format(n);
const VPN = /Tailscale|WireGuard|OpenVPN/;
// problem: { title, text, level } si algo falla. d: lo expuesto (/api/exposure). name: lo que escucha en un puerto, o nada.
export function headline({ problem, d, name }) {
  if (problem) return { state: problem.level ?? 'bad', title: problem.title, text: problem.text };
  if (!d?.at || Date.now() - new Date(d.at) > 20 * 60e3) return null; // sin un informe reciente del router no se puede afirmar nada
  if (!d.ports.length) return { state: 'calm', title: 'Tu router no acepta conexiones de Internet', text: '' };
  const blind = d.ports.filter((p) => !p.logged).map((p) => name(p) ?? `puerto ${p.from}`);
  const unseen = blind.length ? `Sin recuento: ${blind.join(', ')}.` : '';
  const hit = d.ports.filter((p) => p.logged && +p.n > 0);
  if (!hit.length) {
    if (blind.length === d.ports.length) return { state: null, title: `No hay recuento de ${blind.length === 1 ? 'tu puerto abierto' : 'tus puertos abiertos'}`, text: 'El router acepta esas conexiones antes de anotarlas.' };
    return { state: 'calm', title: 'Nada ha llegado a un puerto abierto', text: unseen };
  }
  const n = hit.reduce((s, p) => s + +p.n, 0);
  const own = hit.some((p) => VPN.test(name(p) ?? '')) ? 'Puede incluir tus propias conexiones.' : '';
  return {
    state: 'look', hit,
    title: `${n === 1 ? '1 intento ha' : `${num(n)} intentos han`} llegado ${hit.length > 1 ? `a ${hit.length} puertos abiertos` : name(hit[0]) ? `a ${name(hit[0])}` : `al puerto ${hit[0].from}`}`,
    text: [own, unseen].filter(Boolean).join(' '),
  };
}
