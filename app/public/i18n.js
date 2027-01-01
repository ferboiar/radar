// Los textos de la web, en el idioma elegido. Están en app/i18n, un fichero por idioma; aquí solo se buscan y se rellenan.
// Sin nada del navegador: lo usan también el servidor y las pruebas.
//   t('list.more', { n: 3 })      → «Ver 3 más». Los números se escriben como en cada idioma.
//   clave_one, clave_other…       → con n, la forma que toque según las reglas de plural de cada idioma.
//   t.nodes('x', { ip: enlace })  → lo mismo, pero dejando sitio a un enlace o un botón dentro de la frase.
export function translator(texts, locale) {
  const rules = new Intl.PluralRules(locale);
  const number = new Intl.NumberFormat(locale, { useGrouping: 'always' });
  // Un millón tiene forma propia en español («un millón de…»): si no se ha escrito, vale la general.
  const find = (key, p) => texts[key] ?? (p?.n == null ? null : texts[`${key}_${rules.select(+p.n)}`] ?? texts[`${key}_other`]) ?? key;
  const show = (name, v) => (typeof v === 'number' || name === 'n' ? number.format(v) : v);
  // De una pasada: lo que llega de fuera puede llevar llaves y no debe volver a rellenarse.
  const nodes = (key, p = {}) => find(key, p).split(/\{(\w+)\}/).map((x, i) => (i % 2 ? show(x, p[x] ?? `{${x}}`) : x)).flat().filter((x) => x !== '');
  const t = (key, p) => nodes(key, p).join('');
  t.nodes = nodes;
  return t;
}
