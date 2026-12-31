// Qué versiones de Radar hay publicadas. GitHub solo las anuncia cuando su imagen ya está construida y probada.
// Lo usan la web, para avisar, y el proceso principal, que lo mira por su cuenta antes de actualizar.
import fs from 'node:fs';

export const REPO = 'ferboiar/radar';
export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url))).version;
// Otras direcciones, solo en las pruebas.
const LIST = process.env.RADAR_RELEASES ?? `https://api.github.com/repos/${REPO}/releases?per_page=30`;
const HEADERS = { 'user-agent': `Radar/${VERSION} (+https://github.com/${REPO})` };

const parts = (v) => v.split('.').map(Number);
export function newer(a, b) {
  const [x, y] = [parts(a), parts(b)];
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}
const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
// Las novedades de una publicación: el título en negrita y una línea por cambio. Las escribe tools/notas.mjs.
export const bodyOf = ({ title, items }) => `**${title}**\n\n${items.map((t) => `- ${t}`).join('\n')}\n`;
export function notesOf(body) {
  const lines = String(body ?? '').split(/\r?\n/).map((l) => l.trim());
  return {
    title: cut(lines.map((l) => /^\*\*(.+)\*\*$/.exec(l)?.[1]).find(Boolean) ?? '', 120),
    items: lines.map((l) => /^- (.+)/.exec(l)?.[1]).filter(Boolean).slice(0, 30).map((l) => cut(l, 500)),
  };
}
// De más nueva a más antigua, solo las que se pueden instalar.
export const clean = (list) => (Array.isArray(list) ? list : []).filter((x) => x && !x.draft && !x.prerelease && /^v\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(x.tag_name))
  .map((x) => ({ v: x.tag_name.slice(1), date: /^\d{4}-\d\d-\d\d/.exec(x.published_at)?.[0] ?? null, ...notesOf(x.body) }))
  .sort((a, b) => (newer(a.v, b.v) ? -1 : 1));

// Baja algo de GitHub. No sigue redirecciones: las direcciones que se usan contestan ellas mismas.
export async function fetchFrom(url, { ms = 20e3, max = 5e6 } = {}) {
  let r;
  const body = [];
  try {
    r = await fetch(url, { headers: HEADERS, redirect: 'error', signal: AbortSignal.timeout(ms) });
    let size = 0;
    if (r.ok) {
      for await (const b of r.body) {
        if ((size += b.length) > max) throw Object.assign(new Error('GitHub ha enviado un fichero mucho mayor de lo normal.'), { plain: true });
        body.push(b);
      }
    }
  } catch (e) {
    throw e.plain ? e : new Error(`No se ha podido llegar a GitHub: ${e.name === 'TimeoutError' ? 'no contesta' : e.cause?.code ?? e.message}.`);
  }
  if (r.ok) return Buffer.concat(body);
  await r.body?.cancel().catch(() => {});
  throw new Error([403, 429].includes(r.status) ? 'GitHub pide esperar un rato antes de volver a preguntar.' : `GitHub ha respondido con un error (${r.status}). Prueba más tarde.`);
}
export async function published() {
  const text = (await fetchFrom(LIST)).toString();
  try {
    return clean(JSON.parse(text));
  } catch {
    throw new Error('GitHub ha respondido algo que Radar no entiende. Prueba más tarde.');
  }
}
