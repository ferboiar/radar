// Versiones nuevas de Radar: el aviso de arriba, sus novedades y actualizar con su progreso. Lo usan todas las páginas.
import { $, el, api, icon, sheet, swap, toast, toastError, withPassword } from './common.js';
import { copyButton } from './copy.js';

const longDay = (d) => new Date(`${d}T12:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
const mb = (n) => Math.round(n / 1048576);
const MANUAL = '/manual/actualizar';
// Por qué este Radar no se puede actualizar solo.
export const WHY = {
  own: 'Se ha construido en tu servidor, o no es el publicado, y Radar no puede saber qué cambios lleva.',
  compose: 'No se ha puesto en marcha con Docker Compose, como dice el manual.',
  files: 'Usa otros ficheros de Docker Compose, además de compose.yml y compose.override.yml.',
  docker: 'Radar no tiene acceso a Docker.',
  mute: 'El proceso principal de Radar no responde.',
};

// --- Novedades ---
export function notes(u, { offer = true } = {}) {
  const d = sheet('modal news-sheet', 'Novedades', el('h2', {}, u.list.length === 1 ? `Novedades de la ${u.list[0].v}` : 'Novedades desde tu versión'),
    u.list.map((r) => el('section', {}, el('h3', {}, r.title || `Versión ${r.v}`), el('p', { class: 'muted' }, `Versión ${r.v}${r.date ? `, ${longDay(r.date)}` : ''}`),
      r.items.length > 0 && el('ul', {}, r.items.map((t) => el('li', {}, t))))),
    el('div', { class: 'actions' },
      offer && (u.can ? el('button', { type: 'button', class: 'primary', onclick: () => { d.close(); start(u); } }, 'Actualizar') : el('a', { class: 'button primary', href: MANUAL }, 'Cómo actualizar')),
      el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, 'Cerrar')));
}

// --- Actualizar ---
export async function start(u) {
  const { v } = u.list[0];
  try {
    const r = await withPassword(`Actualizar a la ${v}`, [
      'Radar se para cerca de un minuto. Los bloqueos siguen puestos, pero los intentos de ese rato no se registran.',
      'Si la versión nueva no funciona, Radar vuelve solo a la que tienes. Tus datos y ajustes no se tocan.',
    ], (current) => api('/update', { method: 'POST', body: { current } }), 'Actualizar');
    if (r?.id) progress(r.id, v);
  } catch (e) {
    toastError(e);
  }
}
const STEPS = [
  ['descargar', 'Descargar la versión nueva', ['mirar', 'descargar', 'preparar']],
  ['copiar', 'Guardar una copia de los ficheros', ['copiar']],
  ['cambiar', 'Cambiar el programa', ['cambiar']],
  ['comprobar', 'Comprobar que funciona', ['comprobar']],
];
let open = null;
export function progress(id, v) {
  if (open) return;
  const bar = el('progress', { max: 100, 'aria-label': 'Descarga' });
  const count = el('p', { class: 'muted' });
  const rows = STEPS.map(([, text]) => el('li', {}, el('span', { class: 'mark', 'aria-hidden': 'true' }), el('span', {}, text)));
  const said = el('p', { role: 'status' });
  const close = el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, 'Seguir en segundo plano');
  const d = (open = sheet('modal', `Actualizando a la ${v}`, el('h2', {}, `Actualizando a la ${v}`), el('ol', { class: 'steps-now' }, rows), el('div', { class: 'job' }, bar, count), said, el('div', { class: 'actions' }, close)));
  let seen = null; // el último paso que se ha visto
  let gone = 0; // desde cuándo no contesta
  let lost = 0; // desde cuándo no hay noticias de esta orden
  let timer;
  d.addEventListener('close', () => { open = null; clearTimeout(timer); banner(); });
  const paint = (step, job) => {
    const at = STEPS.findIndex(([, , all]) => all.includes(step));
    rows.forEach((r, i) => {
      r.className = i < at ? 'done' : i === at ? 'going' : '';
      swap(r.firstChild, i < at && icon('check'));
      if (i === at) r.setAttribute('aria-current', 'step');
      else r.removeAttribute('aria-current');
    });
    const known = step === 'descargar' && job?.total > 0;
    bar.parentNode.hidden = at !== 0;
    if (known) bar.value = Math.min(100, (job.done / job.total) * 100);
    else bar.removeAttribute('value');
    count.textContent = known ? `${mb(job.done)} de ${mb(job.total)} MB` : '';
    const text = step === 'volver' ? 'La versión nueva no funciona. Volviendo a la de antes…' : gone ? 'Radar se está reiniciando. Esta página sigue sola cuando vuelva.' : '';
    if (said.textContent !== text) said.textContent = text;
  };
  const finish = (last) => {
    if (last.ok) {
      try { sessionStorage.setItem('radar-actualizado', last.v); } catch { /* sin almacén */ }
      return location.reload();
    }
    swap(d, el('h2', {}, 'No se ha actualizado'), el('p', {}, `${last.error[0].toUpperCase()}${last.error.slice(1)}.`),
      el('p', {}, last.back === false && last.error.startsWith('ni ') ? '' : `${last.back ? 'Radar ha vuelto a la versión de antes' : 'Radar sigue en la versión que tenías'}, la ${last.from}, y no has perdido nada.`),
      el('p', {}, el('a', { href: `${MANUAL}#si-no-se-puede-actualizar` }, 'Qué puedes hacer')),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'primary', onclick: () => d.close() }, 'Cerrar')));
  };
  const follow = async () => {
    try {
      const u = await api('/update');
      gone = 0;
      if (u.last?.id === id) return finish(u.last);
      if (u.job?.id === id) {
        lost = 0;
        seen = u.job.step;
        paint(seen, u.job);
      } else if ((lost ||= Date.now()) < Date.now() - 45e3 && u.now === v) return finish({ ok: true, v }); // ya es la nueva, aunque nadie haya contado el final
      else if (lost < Date.now() - 45e3) return finish({ ok: false, back: false, from: u.now, error: 'se ha interrumpido' });
    } catch {
      gone ||= Date.now();
      paint(seen ?? 'cambiar');
      if (Date.now() - gone > 8 * 60e3) said.textContent = 'Radar tarda más de lo normal en volver. Mira en el servidor «docker logs radar-actualizador» y «docker compose logs radar».';
    }
    if (d.open) timer = setTimeout(follow, 1000);
  };
  paint('mirar');
  follow();
}

// --- Lo que queda por hacer después ---
export function after(last) {
  if (!last?.ok || !(last.more?.length || last.yours?.length)) return null;
  const order = `docker compose up -d --no-deps --force-recreate ${last.more?.join(' ')}`;
  return el('div', { class: 'after' },
    last.more?.length > 0 && el('p', {}, `La ${last.v} también cambia ${last.more.map((n) => (n === 'crowdsec' ? 'CrowdSec' : n)).join(' y ')}. Radar no lo toca: cuando quieras, aplícalo tú.`),
    last.more?.length > 0 && el('div', { class: 'order' }, el('div', { class: 'order-head' }, 'En tu servidor, en la carpeta de Radar', copyButton(() => order)), el('pre', { class: 'log', tabindex: 0 }, order)),
    last.yours?.length > 0 && el('p', {}, `Habías cambiado ${last.yours.length === 1 ? 'un fichero que esta versión también cambia' : 'ficheros que esta versión también cambia'}, y ahora ${last.yours.length === 1 ? 'está el suyo' : 'están los suyos'}: ${last.yours.join(', ')}. Los tuyos están en copias/antes-de-${last.v}.`));
}

// --- El aviso ---
const box = () => $('#news') ?? (() => {
  const n = el('div', { id: 'news', class: 'news', role: 'region', 'aria-label': 'Versión nueva', hidden: true });
  $('header.top').after(n);
  return n;
})();
export async function banner(u) {
  u ??= await api('/update').catch(() => null);
  if (!u) return;
  const n = box();
  const r = u.list[0];
  if (u.job) {
    n.hidden = false;
    return swap(n, el('span', {}, `Radar se está actualizando${u.job.v ? ` a la ${u.job.v}` : ''}.`), el('div', { class: 'actions' }, el('button', { type: 'button', onclick: () => progress(u.job.id, u.job.v ?? r?.v) }, 'Ver cómo va')));
  }
  n.hidden = !r || u.hidden;
  if (n.hidden) return;
  swap(n, el('span', {}, el('b', {}, `Hay una versión nueva de Radar, la ${r.v}`), r.title && el('small', {}, r.title)),
    el('div', { class: 'actions' },
      el('button', { type: 'button', class: 'plain', onclick: () => notes(u) }, 'Ver novedades'),
      u.can ? el('button', { type: 'button', class: 'primary', onclick: () => start(u) }, 'Actualizar') : el('a', { class: 'button primary', href: MANUAL }, 'Cómo actualizar'),
      el('button', { type: 'button', class: 'plain only-icon', 'aria-label': 'Cerrar hasta la próxima versión', onclick: async () => {
        n.hidden = true;
        await api('/update/hide', { method: 'POST', body: { v: r.v } }).catch(toastError);
      } }, icon('x'))));
}
export async function begin() {
  let done = null;
  try {
    done = sessionStorage.getItem('radar-actualizado');
    sessionStorage.removeItem('radar-actualizado');
  } catch { /* sin almacén */ }
  const u = await api('/update').catch(() => null);
  if (!u) return;
  banner(u);
  // Con la página abierta días, como la del mapa.
  setInterval(() => !open && banner(), 3600e3);
  if (!done) return;
  const todo = after(u.last);
  if (!todo) return toast(`Radar está actualizado: ya tienes la ${done}.`);
  const d = sheet('modal', 'Radar está actualizado', el('h2', {}, `Ya tienes la ${done}`), todo, el('div', { class: 'actions' }, el('button', { type: 'button', class: 'primary', onclick: () => d.close() }, 'Entendido')));
}
