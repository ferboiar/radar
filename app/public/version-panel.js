// Sistema, General: la versión de Radar, buscar otra y actualizar.
import { $, el, api, ago, swap, toast, toastError } from './common.js';
import { saved, isDirty } from './dirty.js';
import { WHY, banner, notes, start, after } from './update.js';

const form = $('#version-form');
const button = $('#version-check');
function paint(u) {
  const r = u.list[0];
  const l = u.last;
  swap($('#version-now'), el('li', {}, el('div', {}, el('b', {}, `Versión ${u.now}`),
    el('small', {}, r ? `Hay una más nueva, la ${r.v}.` : u.checked ? `Es la última. Comprobado ${ago(u.checked)}.` : 'Aún no se ha buscado si hay otra.')),
  r && el('button', { type: 'button', class: 'plain', onclick: () => notes(u) }, 'Ver novedades')));
  const go = $('#version-go');
  go.hidden = !r || !u.can;
  if (r) go.textContent = `Actualizar a la ${r.v}`;
  go.onclick = () => start(u);
  swap($('#version-no'), !u.can && el('p', { class: 'muted' }, 'Este Radar no se puede actualizar desde aquí. ', WHY[u.why], ' ', el('a', { href: '/manual/actualizar' }, 'Cómo hacerlo en el servidor')));
  swap($('#version-after'), l?.ok && l.v === u.now && after(l));
  $('#version-error').textContent = u.error ?? (l && !l.ok && l.from === u.now && r ? `La última vez no se pudo actualizar: ${l.error}.` : '');
  if (!isDirty(form)) {
    form.elements.auto.checked = u.auto;
    saved(form);
  }
}
button.addEventListener('click', async () => {
  button.disabled = true;
  button.textContent = 'Comprobando…';
  try {
    const u = await api('/update/check', { method: 'POST', body: {} });
    paint(u);
    banner(u);
    if (!u.error) toast(u.list.length ? `Hay una versión nueva, la ${u.list[0].v}.` : 'Ya tienes la última versión.');
  } catch (e) {
    toastError(e);
  }
  button.disabled = false;
  button.textContent = 'Comprobar ahora';
});
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const auto = form.elements.auto.checked;
  try {
    await api('/settings/update', { method: 'PUT', body: { auto } });
    saved(form);
    toast(auto ? 'Radar mirará cada día si hay una versión nueva.' : 'Radar ya no busca versiones nuevas.');
  } catch (err) {
    toastError(err);
  }
});
export const versionPanel = async () => {
  try {
    paint(await api('/update'));
  } catch (e) {
    $('#version-error').textContent = e.message;
  }
};
