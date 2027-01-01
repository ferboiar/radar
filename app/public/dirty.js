// Cómo se guarda en Ajustes. Un interruptor suelto se guarda al tocarlo, lo dice a su lado y se puede deshacer (instant).
// Lo que tiene varios campos, o hay que pensarse, se guarda con su botón: avisa de lo pendiente y antes de salir (watch).
import { el, icon, toastError } from './common.js';

const known = new Map(); // formulario → { was, note }
const state = (form) => JSON.stringify([...form.elements].filter((e) => e.matches('input, select, textarea')).map((e) => (/^(checkbox|radio)$/.test(e.type) ? e.checked : e.value)));

const KEPT = 4000;
const quick = new Map(); // lo que se guarda al tocarlo → { now, busy }, con lo último que se ha visto en pantalla

export const isDirty = (form) => !!quick.get(form)?.busy || (known.has(form) && known.get(form).was !== state(form));
export function review(form) {
  const k = known.get(form);
  if (k) k.note.textContent = isDirty(form) ? 'Cambios sin guardar' : '';
}
// Lo que hay ahora es lo guardado.
export function saved(form) {
  const q = quick.get(form);
  if (q) q.now = read(form);
  const k = known.get(form);
  if (!k) return;
  k.was = state(form);
  review(form);
}
export function watch(form) {
  const note = document.createElement('span');
  note.className = 'unsaved';
  note.setAttribute('role', 'status');
  form.querySelector('button.primary, button:not([type])').after(note);
  known.set(form, { was: state(form), note });
  for (const type of ['input', 'change']) form.addEventListener(type, () => review(form));
}
const controls = (root) => [...root.querySelectorAll('input, select')];
const read = (root) => controls(root).map((e) => (/^(checkbox|radio)$/.test(e.type) ? e.checked : e.value));
function write(root, values, only = () => true) {
  controls(root).forEach((e, i) => {
    if (!only(i)) return;
    if (/^(checkbox|radio)$/.test(e.type)) e.checked = values[i];
    else e.value = values[i];
  });
}
// save guarda lo que hay en root. Si falla o devuelve false, ese cambio vuelve a como estaba; los demás se quedan.
export function instant(root, save) {
  const q = { now: read(root), busy: 0 };
  quick.set(root, q);
  const note = el('p', { class: 'kept', role: 'status' });
  let turn = Promise.resolve();
  // Dura lo justo para leerlo y deshacer. Después no se pierde nada: el propio control sigue ahí para volver atrás.
  let timer;
  let over = false; // solo el ratón: un dedo no se queda encima
  const clear = () => {
    clearTimeout(timer);
    note.classList.remove('gone');
    note.replaceChildren();
  };
  const leave = () => {
    clearTimeout(timer);
    if (note.childNodes.length && !over && !note.contains(document.activeElement)) timer = setTimeout(() => { note.classList.add('gone'); timer = setTimeout(clear, 300); }, KEPT);
  };
  const stay = () => { clearTimeout(timer); note.classList.remove('gone'); };
  note.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { over = true; stay(); } });
  note.addEventListener('pointerleave', () => { over = false; leave(); });
  note.addEventListener('focusin', stay);
  note.addEventListener('focusout', () => setTimeout(leave));
  // Solo se toca lo que cambió esa vez: dos cambios seguidos se guardan, y se deshacen, cada uno por su lado.
  const put = (values, other) => {
    write(root, values, (i) => values[i] !== other[i]);
    q.now = read(root);
  };
  const run = (before, after) => {
    q.busy++;
    turn = turn.then(async () => {
      try {
        if ((await save(root)) === false) return put(before, after);
        note.replaceChildren(icon('check'), 'Guardado', el('button', { type: 'button', class: 'plain', onclick: () => undo(before, after) }, 'Deshacer'));
        leave();
      } catch (e) {
        put(before, after);
        toastError(e);
      }
    }).finally(() => q.busy--);
  };
  const undo = (before, after) => {
    const control = controls(root).find((e, i) => before[i] !== after[i] && e.offsetParent);
    put(before, after);
    control?.focus();
    clear();
    run(after, before);
  };
  root.addEventListener('change', (e) => {
    const before = q.now;
    q.now = read(root);
    over = false;
    (e.target.closest('.switch, fieldset') ?? e.target).after(note);
    clear();
    run(before, q.now);
  });
  root.addEventListener('submit', (e) => e.preventDefault());
}
window.addEventListener('beforeunload', (e) => {
  if ([...known.keys(), ...quick.keys()].some(isDirty)) e.preventDefault();
});
