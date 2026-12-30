// Reparto de los intentos por día de la semana y hora. Sin nada del navegador, para poder probarlo.

// horas: [[inicio, intentos, ip], …] solo con las que tuvieron alguno. Cada casilla es la media de las veces
// que esa hora se ha observado entera; null si aún no ha pasado ninguna con Radar en marcha.
// wall dice el día de la semana (lunes, 0) y la hora de un momento.
const local = (t) => { const d = new Date(t); return [(d.getDay() + 6) % 7, d.getHours()]; };
export function heat(hours, { since, now = new Date(), measure = 'n', wall = local }) {
  const col = measure === 'ips' ? 2 : 1;
  const sum = Array.from({ length: 7 }, () => new Array(24).fill(0));
  const seen = Array.from({ length: 7 }, () => new Array(24).fill(0));
  const found = new Map(hours.map((h) => [+new Date(h[0]), h[col]]));
  let total = 0;
  const first = since ? Math.ceil(new Date(since) / 3600e3) * 3600e3 : Infinity;
  for (let t = first; t + 3600e3 <= now; t += 3600e3) {
    const [day, hour] = wall(t);
    seen[day][hour]++;
    sum[day][hour] += found.get(t) ?? 0;
    total++;
  }
  const cells = sum.map((row, d) => row.map((v, h) => (seen[d][h] ? v / seen[d][h] : null)));
  const max = Math.max(0, ...cells.flat().filter((v) => v !== null));
  return { cells, seen: total, max, weeks: total / 168 };
}

// Cinco tramos que crecen al cuadrado: unas pocas horas muy altas no dejan el resto en el mismo color.
export function bins(max) {
  if (max <= 0) return [];
  const round = (v) => {
    const p = 10 ** Math.max(0, Math.floor(Math.log10(v)) - 1);
    return Math.max(1, Math.round(v / p) * p);
  };
  const top = Math.ceil(max);
  return [...new Set([1, 2, 3, 4].map((i) => round(top * (i / 5) ** 2)).filter((v) => v < top).concat(top))];
}
