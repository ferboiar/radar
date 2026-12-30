// Un desplegable que enseña dibujos: el <select> del navegador solo admite texto. Se maneja igual, también con el teclado.
// El valor elegido va en un campo del formulario, así que se guarda y se vigila como los demás.
import { el, icon, swap } from './common.js';

export function iconSelect(box, name, label, options) {
  const id = `pick-${name}`;
  const field = el('input', { type: 'text', name, hidden: true, tabindex: -1 });
  const shown = el('span', { class: 'entry' });
  const button = el('button', { type: 'button', class: 'icon-select', role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-controls': `${id}-list`, 'aria-labelledby': `${id}-label ${id}-shown` }, shown, icon('chevron-down'));
  shown.id = `${id}-shown`;
  const rows = options.map((o) => el('li', { role: 'option', id: `${id}-${o.id}`, 'aria-selected': 'false', onclick: () => choose(o) }, el('span', { class: 'entry' }, el('span', { class: 'slot-icon' }, o.mark()), o.name)));
  const list = el('ul', { class: 'paper icon-options', role: 'listbox', id: `${id}-list`, 'aria-labelledby': `${id}-label`, hidden: true });
  options.forEach((o, i) => {
    if (o.group && o.group !== options[i - 1]?.group) list.append(el('li', { class: 'group', role: 'presentation' }, o.group));
    list.append(rows[i]);
  });
  let at = 0;
  const open = () => !list.hidden;
  const point = (i) => {
    at = Math.max(0, Math.min(options.length - 1, i));
    rows.forEach((r, n) => r.classList.toggle('on', n === at));
    button.setAttribute('aria-activedescendant', rows[at].id);
    rows[at].scrollIntoView({ block: 'nearest' });
  };
  const show = (on) => {
    list.hidden = !on;
    button.setAttribute('aria-expanded', on);
    if (on) point(options.findIndex((o) => o.id === field.value));
    else button.removeAttribute('aria-activedescendant');
  };
  const paint = () => {
    const o = options.find((x) => x.id === field.value) ?? options[0];
    swap(shown, o.mark(), el('span', {}, o.name));
    rows.forEach((r, i) => r.setAttribute('aria-selected', options[i] === o));
  };
  function choose(o) {
    field.value = o.id;
    paint();
    show(false);
    button.focus();
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  button.addEventListener('click', () => show(!open()));
  button.addEventListener('blur', () => setTimeout(() => !list.contains(document.activeElement) && show(false), 150));
  list.addEventListener('pointerdown', (e) => e.preventDefault()); // que no pierda el foco antes de elegir
  let typed = '';
  let timer = null;
  button.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!open()) {
      if (step || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(true); }
      return;
    }
    if (step) point(at + step);
    else if (e.key === 'Home') point(0);
    else if (e.key === 'End') point(options.length - 1);
    else if (e.key === 'Enter' || e.key === ' ') choose(options[at]);
    else if (e.key === 'Escape') show(false);
    else if (e.key === 'Tab') return show(false);
    else if (e.key.length === 1) {
      clearTimeout(timer);
      timer = setTimeout(() => (typed = ''), 700);
      typed += e.key.toLowerCase();
      const i = options.findIndex((o) => o.name.toLowerCase().startsWith(typed));
      if (i >= 0) point(i);
    } else return;
    e.preventDefault();
  });
  box.append(el('span', { id: `${id}-label` }, label), el('div', { class: 'icon-pick' }, button, list, field));
  const tint = (color) => { for (const x of [button, list]) x.dataset.color = color; };
  return { set(value, color) { field.value = value; tint(color); paint(); }, tint };
}
