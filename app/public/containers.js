// Los contenedores de Radar: la lista de Estado, con sus botones y la ventana para cambiar sus nombres.
import { $, el, api, swap, icon, iconButton, plural, toast, sheet, confirmSheet, withPassword } from './common.js';

const LABELS = { crowdsec: 'CrowdSec', db: 'La base de datos', console: 'La consola de CrowdSec' };
const STATES = { on: ['', 'Funciona'], starting: [' none', 'Arrancando'], off: [' bad', 'Parado'], mute: [' bad', 'No responde'], missing: [' bad', 'No se encuentra'] };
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

// Con la base de datos parada no se pueden guardar.
const namesButton = (text, key) => el('button', { type: 'button', class: 'as-link', 'data-key': key, onclick: rename }, text);
function card(b) {
  const now = working(b);
  const [cls, text] = now ? [' none', DOING[now]] : STATES[b.state];
  return el('li', { 'aria-busy': now ? 'true' : null },
    el('div', {}, el('b', {}, b.name), el('small', {}, b.what),
      el('small', {}, b.error ?? (b.lost ? ['Docker no tiene ninguno con ese nombre. ', !rescued && namesButton('Cambiarlo', `names-${b.role}`)] : b.since ? `Desde hace ${uptime(b.since, b.least)}` : b.ok ? 'En línea' : 'Sin respuesta'))),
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
    el('p', { class: 'muted' }, !V.manage && ['Radar no puede arrancar ni parar los demás. ', el('a', { href: '/manual/problemas#no-salen-los-botones-de-reiniciar-y-parar' }, 'Por qué'), '. '], !rescued && namesButton('Cambiar los nombres', 'names')));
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

// --- Los nombres, en una ventana ---
function rename() {
  const general = el('p', { class: 'error', role: 'alert' });
  const field = (role) => {
    const now = V.names[role];
    const props = { name: role, 'aria-describedby': `boxes-${role}-error` };
    const options = [...new Set([now, ...V.all].filter(Boolean))].sort();
    // Si se ve Docker se elige entre los que hay. Si no, se escribe.
    const input = V.manage
      ? el('select', props, el('option', { value: '', selected: !now }, 'No va en un contenedor de aquí'), options.map((n) => el('option', { value: n, selected: n === now }, V.all.includes(n) ? n : `${n} (no se encuentra)`)))
      : el('input', { ...props, value: now, maxlength: 128, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    return el('div', {}, el('label', { class: 'field' }, LABELS[role], input), el('p', { id: `boxes-${role}-error`, class: 'error', role: 'alert' }));
  };
  const form = el('form', { id: 'boxes-form', novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    for (const p of form.querySelectorAll('.error')) p.textContent = '';
    for (const i of form.querySelectorAll('[aria-invalid]')) i.removeAttribute('aria-invalid');
    const names = Object.fromEntries(new FormData(form));
    try {
      const v = await withPassword('Cambiar los nombres de los contenedores', 'Los botones de reiniciar y parar actúan sobre los que hayas elegido.', (current) => api('/containers', { method: 'PUT', body: { names, current } }));
      if (!v) return;
      V = v;
      d.close();
      paint();
      toast('Nombres guardados.');
    } catch (e) {
      const input = form.elements[e.field];
      (input ? form.querySelector(`#boxes-${e.field}-error`) : general).textContent = e.message;
      input?.setAttribute('aria-invalid', 'true');
      input?.focus();
    }
  } }, Object.keys(LABELS).map(field), general,
  el('div', { class: 'actions' }, el('button', { class: 'primary' }, 'Guardar'), el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, 'Cancelar')));
  const d = sheet('modal', 'Nombres de los contenedores', el('h2', {}, 'Nombres de los contenedores'), el('p', {}, 'Cuál es cada pieza en tu servidor. El de Radar se reconoce solo.'), form);
}
