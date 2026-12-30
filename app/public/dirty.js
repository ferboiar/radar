// Cambios sin guardar en los formularios de Ajustes: lo dice junto al botón y avisa antes de salir de la página.
const known = new Map(); // formulario → { was, note }
const state = (form) => JSON.stringify([...form.elements].filter((e) => e.matches('input, select, textarea')).map((e) => (/^(checkbox|radio)$/.test(e.type) ? e.checked : e.value)));

export const isDirty = (form) => known.has(form) && known.get(form).was !== state(form);
export function review(form) {
  const k = known.get(form);
  if (k) k.note.textContent = isDirty(form) ? 'Cambios sin guardar' : '';
}
// Lo que hay ahora es lo guardado.
export function saved(form) {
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
window.addEventListener('beforeunload', (e) => {
  if ([...known.keys()].some(isDirty)) e.preventDefault();
});
