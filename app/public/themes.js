// Temas de la web: lo usan el servidor (/theme.css) y la página de ajustes.
// Cada tema son sus seis colores, aquí, y el resto de su estilo en themes/<id>.css.
export const COLORS = [
  ['--sea', 'Fondo'], ['--shelf', 'Franjas'], ['--land', 'Continentes'],
  ['--signal', 'Intentos de acceso'], ['--link', 'Enlaces y selección'], ['--ink', 'Texto'],
];
export const THEMES = {
  default: {
    name: 'Carta marina', note: 'Por defecto',
    colors: { '--sea': '#0b2239', '--shelf': '#102c48', '--land': '#264768', '--signal': '#ff5f52', '--link': '#8fd3ff', '--ink': '#f2f7fb' },
  },
  crowdsec: {
    name: 'CrowdSec', note: 'Índigo y ámbar',
    colors: { '--sea': '#04041f', '--shelf': '#0d0d2a', '--land': '#31304f', '--signal': '#f55b60', '--link': '#f8ab13', '--ink': '#f4f3f8' },
  },
  phosphor: {
    name: 'Fósforo', note: 'Verde y ámbar',
    colors: { '--sea': '#03110b', '--shelf': '#071c13', '--land': '#12432d', '--signal': '#ffb000', '--link': '#4dffa0', '--ink': '#e2ffee' },
  },
  press: {
    name: 'Imprenta', note: 'Claro y rojo',
    colors: { '--sea': '#e3e4e6', '--shelf': '#f2f2f3', '--land': '#bcbfc4', '--signal': '#c8141e', '--link': '#0d0e10', '--ink': '#25272b' },
  },
};
// Con colores propios, bordes, botones y texto secundario se calculan a partir de ellos.
export const DERIVED = {
  '--control': 'color-mix(in oklab, var(--shelf) 88%, var(--ink))', '--hover': 'color-mix(in oklab, var(--shelf) 78%, var(--ink))',
  '--line': 'color-mix(in oklab, var(--shelf) 80%, var(--ink))', '--muted': 'color-mix(in oklab, var(--ink) 72%, var(--shelf))',
  '--signal-hover': 'color-mix(in oklab, var(--signal) 75%, white)', '--link-hover': 'color-mix(in oklab, var(--link) 75%, white)',
};
export const themeId = (id) => (Object.hasOwn(THEMES, id ?? '') ? id : 'default');

// Solo colores #rrggbb que cambien algo: lo demás se descarta.
export function ownColors(id, colors) {
  const base = THEMES[themeId(id)].colors;
  return Object.fromEntries(COLORS.map(([v]) => [v, String(colors?.[v] ?? '').toLowerCase()]).filter(([v, c]) => /^#[0-9a-f]{6}$/.test(c) && c !== base[v]));
}
export function variables(id, colors) {
  const own = ownColors(id, colors);
  return { ...THEMES[themeId(id)].colors, ...own, ...(Object.keys(own).length ? DERIVED : {}) };
}
