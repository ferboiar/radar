// Cómo se guarda en Ajustes. Un interruptor suelto se guarda al tocarlo, lo dice a su lado y se puede deshacer (instant).
// Lo que tiene varios campos, o hay que pensarse, se guarda con su botón: avisa de lo pendiente y antes de salir (watch).
import { el, icon, toastError } from './common.js';

const known = new Map(); // formulario → { was, note }
const state = (form) => JSON.stringify([...form.elements].filter((e) => e.matches('input, select, textarea')).map((e) => (/^(checkbox|radio)$/.test(e.type) ? e.checked : e.value)));

const KEPT = 6000;
const quick = new Map(); // lo que se guarda al tocarlo → { was, busy }

export const isDirty = (form) => !!quick.get(form)?.busy || (known.has(form) && known.get(form).was !== state(form));
export function review(form) {
  const k = known.get(form);
  if (k) k.note.textContent = isDirty(form) ? 'Cambios sin guardar' : '';
}
// Lo que hay ahora es lo guardado.
export function saved(form) {
  const q = quick.get(form);
  if (q && !q.busy) q.was = read(form);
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
// save guarda lo que hay en root. Si falla o devuelve false, todo vuelve a como estaba.
export function instant(root, save) {
  const q = { was: read(root), busy: 0 };
  quick.set(root, q);
  const note = el('p', { class: 'kept', role: 'status' });
  let turn = Promise.resolve();
  // Dura lo justo para leerlo y deshacer. Después no se pierde nada: el propio control sigue ahí para volver atrás.
  let timer;
  const clear = () => {
    clearTimeout(timer);
    note.classList.remove('gone');
    note.replaceChildren();
  };
  const leave = () => {
    clearTimeout(timer);
    if (note.childNodes.length) timer = setTimeout(() => { note.classList.add('gone'); timer = setTimeout(clear, 300); }, KEPT);
  };
  const stay = () => { clearTimeout(timer); note.classList.remove('gone'); };
  for (const e of ['pointerenter', 'focusin']) note.addEventListener(e, stay);
  for (const e of ['pointerleave', 'focusout']) note.addEventListener(e, leave);
  const run = (before, back) => {
    q.busy++;
    turn = turn.then(async () => {
      try {
        if ((await save(root)) === false) return back();
        q.was = read(root);
        note.replaceChildren(icon('check'), 'Guardado', el('button', { type: 'button', class: 'plain', onclick: () => undo(before) }, 'Deshacer'));
        if (!note.matches(':hover')) leave();
      } catch (e) {
        back();
        toastError(e);
      }
    }).finally(() => q.busy--);
  };
  // Solo devuelve lo que cambió esa vez; lo que se haya tocado después se queda.
  const undo = (before) => {
    const now = read(root);
    const control = controls(root).find((_, i) => before[i] !== q.was[i] && controls(root)[i].offsetParent);
    write(root, before, (i) => before[i] !== q.was[i]);
    clear();
    control?.focus();
    run(now, () => write(root, now));
  };
  root.addEventListener('change', (e) => {
    const before = q.was;
    (e.target.closest('.switch, fieldset') ?? e.target).after(note);
    clear();
    run(before, () => write(root, before));
  });
  root.addEventListener('submit', (e) => e.preventDefault());
}
window.addEventListener('beforeunload', (e) => {
  if ([...known.keys()].some(isDirty)) e.preventDefault();
});
