// Los contenedores de Radar: la lista de Estado, con sus botones.
import { $, el, api, swap, icon, iconButton, plural, toast, sheet, confirmSheet, withPassword } from './common.js';

const STATES = { on: ['', 'Funciona'], starting: [' none', 'Arrancando'], off: [' bad', 'Parado'], mute: [' bad', 'No responde'] };
const BUTTONS = { arrancar: ['play', 'Arrancar'], reiniciar: ['rotate-cw', 'Reiniciar'], parar: ['pause', 'Parar'] };
const DOING = { arrancar: 'Arrancando', reiniciar: 'Reiniciando', parar: 'Parando' };
const DONE = { arrancar: 'está en marcha', reiniciar: 'se ha reiniciado', parar: 'está parado' };

// Qué deja de funcionar. Arrancar no corta nada, así que no pregunta.
const KEEP = 'Los bloqueos que ya hay siguen puestos.';
const WARNING = {
  radar: {
    reiniciar: () => ['Esta página dejará de responder y volverá sola en menos de un minuto.', `Los intentos de acceso de esos segundos se pierden, y no habrá avisos ni bloqueo automático. ${KEEP}`],
  },
  crowdsec: {
    reiniciar: () => ['Durante cerca de un minuto no se detectarán ataques, y no podrás bloquear ni desbloquear.', KEEP],
    parar: () => ['No se detectarán ataques en ninguna entrada, y no podrás bloquear ni desbloquear.', 'El bloqueo automático tampoco funcionará. El router conserva los bloqueos que ya tiene, hasta que caduquen.'],
  },
  db: {
    reiniciar: () => ['Radar no podrá enseñar nada durante unos segundos.', 'Si otros programas usan esta base de datos, también se cortarán.'],
  },
  console: {
    reiniciar: () => ['La consola de CrowdSec no se abrirá durante unos segundos. Las detecciones y los bloqueos no cambian.'],
    parar: () => ['La consola de CrowdSec dejará de abrirse. Las detecciones y los bloqueos no cambian.'],
  },
};

let V = null; // lo último que se sabe
let busy = null; // lo que se ha pedido desde aquí: { role, action }
let unfolded = false;

const uptime = (since, least) => {
  const at = least ? 'al menos ' : ''; // la consola no dice cuándo arrancó
  const min = Math.floor((Date.now() - new Date(since)) / 60e3);
  const [d, h] = [Math.floor(min / 1440), Math.floor(min / 60) % 24];
  return d ? `${at}${plural(d, 'día', 'días')}${h ? ` y ${h}\u00a0h` : ''}` : h ? `${at}${h}\u00a0h${min % 60 ? ` y ${min % 60}\u00a0min` : ''}` : min ? `${at}${min} min` : 'menos de 1 min';
};
const working = (b) => (busy?.role === b.role ? busy.action : V.doing && V.doing.name === (b.role === 'radar' ? null : b.name) ? V.doing.action : null);

function card(b) {
  const now = working(b);
  const [cls, text] = now ? [' none', DOING[now]] : STATES[b.state];
  return el('li', { 'aria-busy': now ? 'true' : null },
    el('div', {}, el('b', {}, b.name), el('small', {}, b.what),
      el('small', {}, b.error ?? (b.since ? `Desde hace ${uptime(b.since, b.least)}` : b.ok ? 'En línea' : 'Sin respuesta')),
      // Con la base de datos parada no se podría guardar.
      b.ask && !rescued && el('button', { type: 'button', class: 'as-link', 'data-key': `${b.role}-which`, onclick: () => which(b) }, 'Decir qué contenedor es')),
    el('div', { class: 'box-side' }, el('span', { class: `state${cls}` }, text),
      b.can.length > 0 && el('div', { class: 'box-actions' }, b.can.map((a) => iconButton(BUTTONS[a][0], `${BUTTONS[a][1]} ${b.name}`, () => order(b, a), { 'data-key': `${b.role}-${a}`, ...((busy || V.doing) && { disabled: '' }) })))));
}
// Una fila más de la lista de Estado, que además se despliega.
let row = null;
let focus = null; // dónde estaba el foco: mientras se hace algo los botones se apagan y lo pierden
export function containersRow() {
  const bad = V.list.filter((b) => !b.ok);
  const list = el('ul', { class: 'items inner', id: 'containers' }, V.list.map(card));
  const more = el('div', { class: 'box-list', hidden: !unfolded }, list,
    !V.manage && el('p', { class: 'muted' }, 'Radar no puede arrancar ni parar los demás. ', el('a', { href: '/manual/problemas#no-salen-los-botones-de-reiniciar-y-parar' }, 'Por qué'), '.'));
  const button = el('button', { type: 'button', class: 'fold-row', 'data-key': 'containers', 'aria-expanded': String(unfolded), 'aria-controls': 'containers', onclick: () => {
    unfolded = !unfolded;
    more.hidden = !unfolded;
    button.setAttribute('aria-expanded', unfolded);
  } }, el('span', { class: 'fold-name' }, el('b', {}, 'Contenedores', icon('chevron-down')), el('small', {}, bad.length ? bad.map((b) => `${b.name}: ${STATES[b.state][1].toLowerCase()}`).join(', ') : `Los ${V.list.length} en línea`)),
  el('span', { class: `state${bad.length ? ' bad' : ''}` }, bad.length ? 'No funcionan todos' : 'Funcionando'));
  return (row = el('li', { class: 'fold-item' }, button, more));
}
export const takeContainers = (v) => (V = v);
// Con la base de datos parada, Ajustes no tiene nada que enseñar. Queda esto, para volver a arrancarla.
let rescued = false;
export async function rescue(why) {
  V = await api('/containers').catch(() => { throw why; });
  if (V.list.find((b) => b.role === 'db')?.ok) throw why; // no es eso
  rescued = unfolded = true;
  swap($('main'), el('h1', {}, 'Ajustes'), el('p', {}, 'Radar no puede leer su base de datos, así que ahora solo puede enseñar sus contenedores.'),
    el('div', { id: 'health' }, el('section', { class: 'state-group' }, el('ul', { class: 'items' }, containersRow()))));
}
function paint() {
  const old = row;
  if (!old?.isConnected) return;
  if (old.contains(document.activeElement)) focus = document.activeElement.dataset.key ?? null;
  else if (document.activeElement !== document.body) focus = null; // se ha ido a otra parte
  old.replaceWith(containersRow());
  if (!focus) return;
  // El botón pulsado puede haber cambiado por otro: el foco sigue en su contenedor.
  const next = row.querySelector(`[data-key="${focus}"]:not([disabled])`) ?? row.querySelector(`[data-key^="${focus.split('-')[0]}-"]:not([disabled])`);
  next?.focus({ preventScroll: true });
  if (next) focus = null;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function order(b, action) {
  const warning = b.state === 'off' ? null : WARNING[b.role]?.[action]; // si ya está parado no se corta nada
  if (warning && !(await confirmSheet(`¿${BUTTONS[action][1]} ${b.name}?`, warning(b.name)))) return;
  if (busy) return;
  busy = { role: b.role, action };
  paint();
  const since = b.since;
  try {
    const { id } = await api(`/containers/${b.role}`, { method: 'POST', body: { action } });
    // Puede ser Radar el que se reinicia, o quedarse sin base de datos: no contestar un rato es lo normal.
    for (const end = Date.now() + 120e3; ;) {
      await wait(1200);
      const v = await Promise.race([api('/containers'), wait(15e3).then(() => null)]).catch(() => null);
      if (v) V = v;
      const done = v?.last?.id === id && !v.doing ? v.last : null;
      if (done && !done.ok) throw new Error(`No se ha podido ${action} ${b.name}: ${done.error}`);
      const box = v?.list.find((x) => x.role === b.role);
      // Reiniciado Radar, manda la hora de arranque: la respuesta puede ser aún de la anterior.
      if (done && box && (action === 'parar' || (box.state !== 'starting' && (b.role !== 'radar' || box.since !== since)))) {
        if (action !== 'parar' && !box.ok) throw new Error(`${b.name} ha arrancado, pero no responde. Mira su registro en el servidor: docker logs --tail 20 ${b.name}`);
        toast(`${b.name} ${DONE[action]}.`);
        if (rescued && b.role === 'db') location.reload();
        break;
      }
      if (Date.now() > end) throw new Error(`${b.name} tarda más de lo normal. Pulsa Refrescar dentro de un rato.`);
      paint();
    }
  } catch (e) {
    toast(e.message, { error: true });
  } finally {
    busy = null;
    paint();
  }
}

// --- El que Radar no puede reconocer ---
const LABELS = { crowdsec: 'CrowdSec', db: 'la base de datos', console: 'la consola de CrowdSec' };
function which(b) {
  const field = `which-${b.role}`;
  const error = el('p', { class: 'error', role: 'alert' });
  const form = el('form', { id: 'which-form', onsubmit: async (ev) => {
    ev.preventDefault();
    error.textContent = '';
    const name = form.elements.name.value === '-' ? '' : form.elements.name.value;
    try {
      const v = await withPassword(name ? `¿Es ${name}?` : '¿Está en otro sitio?', name ? (b.role === 'db' ? 'El botón de Radar podrá reiniciarlo.' : 'Los botones de Radar podrán reiniciarlo y pararlo.') : 'Radar no lo volverá a preguntar.', (current) => api(`/containers/${b.role}`, { method: 'PUT', body: { name, current } }));
      if (!v) return;
      V = v;
      d.close();
      paint();
      toast(name ? `Radar ya sabe que es ${name}.` : 'Guardado.');
    } catch (e) {
      error.textContent = e.message;
    }
  } }, el('label', { class: 'field', for: field }, 'Contenedor', el('select', { id: field, name: 'name', required: true }, el('option', { value: '' }, 'Elige uno'), V.free.map((n) => el('option', { value: n }, n)), el('option', { value: '-' }, 'No está en este servidor'))), error,
  el('div', { class: 'actions' }, el('button', { class: 'primary' }, 'Guardar'), el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, 'Cancelar')));
  const title = `¿Cuál es el contenedor de ${LABELS[b.role]}?`;
  const d = sheet('modal', title, el('h2', {}, title), el('p', {}, 'Radar llega a esta pieza por una dirección que no es de ningún contenedor. Si te lo dice, podrás reiniciarla desde aquí.'), form);
}
