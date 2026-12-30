// Protección, Listas: de dónde se descarga cada lista pública, para cambiarla si deja de funcionar y para añadir otras.
import { $, el, api, plural, ago, swap, toast, toastError, sheet, confirmSheet, iconButton } from './common.js';
import { saved } from './dirty.js';

const form = $('#feed-form');
const auto = $('#feeds-auto');
const host = (url) => new URL(url).hostname;
let V = { auto: true, gone: [], lists: [] };
let timer = null;

// El punto lo dice de un vistazo y el texto, siempre a la vista, lo explica: en el móvil no se puede pasar el ratón por encima.
function state(l) {
  if (!l.on) return [' none', 'Apagada'];
  if (l.busy) return [' none', 'Descargándose…'];
  if (!l.at) return l.error ? [' bad', 'No se ha podido descargar'] : [' none', 'Se descargará en unos segundos'];
  const what = `${l.cut.length ? 'Bloqueando' : 'En observación'}. ${plural(l.nets, 'red', 'redes')}`;
  if (l.error) return [' bad', `No se pudo actualizar ${ago(l.tried)}. Sigue la descargada ${ago(l.at)}`];
  return [l.stale ? ' bad' : '', `${what}, actualizada ${ago(l.at)}`];
}
const again = () => (V.auto ? ' Se vuelve a probar cada hora.' : '');
function row(l) {
  const [cls, text] = state(l);
  const failed = l.on && l.error && !l.busy;
  return el('li', {},
    el('div', {}, el('b', {}, l.name, (l.own || l.edited) && el('span', { class: 'note-of' }, l.own ? ' (añadida por ti)' : ' (cambiada por ti)')),
      el('small', { class: 'path', title: l.url }, host(l.url)), el('small', { class: `state${cls}`, title: failed ? l.error : null }, text), failed && el('small', { class: 'warn-text' }, l.error, again())),
    el('div', { class: 'actions' },
      failed && iconButton('refresh-cw', `Volver a descargar ${l.name}`, () => update(l), { 'data-key': `retry-${l.id}` }),
      l.edited && iconButton('undo-2', `Volver a la ${l.name} original`, () => original(l), { 'data-key': `back-${l.id}` }),
      iconButton('pencil', `Cambiar ${l.name}`, () => edit(l), { 'data-key': `edit-${l.id}` }),
      iconButton('trash-2', `Quitar ${l.name}`, () => drop(l), { class: 'icon-button danger', 'data-key': `drop-${l.id}` })));
}
function summary() {
  const on = V.lists.filter((l) => l.on);
  const busy = on.filter((l) => l.busy).length;
  const bad = on.filter((l) => l.error || l.stale).length;
  if (!on.length) return 'No tienes ninguna activa.';
  if (busy) return busy === 1 ? 'Actualizando la última…' : `Actualizando, faltan ${busy}…`;
  if (bad) return bad === on.length ? 'No se ha podido actualizar ninguna.' : `${bad} de las ${on.length} activas no se ${bad === 1 ? 'ha' : 'han'} podido actualizar.`;
  return on.length === 1 ? 'La activa está al día.' : `Las ${on.length} activas están al día.`;
}
function paint() {
  swap($('#feeds'), V.lists.map(row));
  $('#feeds-sum').textContent = summary();
  auto.checked = V.auto;
  $('#feeds-update').disabled = !V.lists.some((l) => l.on) || V.lists.some((l) => l.busy);
  $('#feeds-gone').hidden = !V.gone.length;
  swap($('#feeds-gone'), ['Has quitado ', V.gone.join(', '), '. ', el('button', { type: 'button', class: 'as-link', onclick: () => call('/lists/recover', 'POST', {}, 'Recuperadas. Están apagadas.') }, V.gone.length === 1 ? 'Recuperarla' : 'Recuperarlas')]);
  clearTimeout(timer);
  timer = setTimeout(look, V.lists.some((l) => l.busy) ? 1500 : 60e3);
}
async function look() {
  if (!form.offsetParent) return;
  if (!document.hidden) V = await api('/lists/sources').catch(() => V);
  paint();
}
async function call(path, method, body, text) {
  try {
    const r = await api(path, { method, body });
    V = r;
    if (text) toast(text);
    paint();
    return r;
  } catch (e) {
    toastError(e);
    paint();
    return null;
  }
}
auto.addEventListener('change', () => call('/lists/sources', 'PUT', { auto: auto.checked }, auto.checked ? 'Se actualizarán solas.' : 'Ya no se actualizan solas. Acuérdate de hacerlo tú.'));
async function update(l) {
  const r = await call('/lists/update', 'POST', l ? { id: l.id } : {});
  if (r && !r.started) toast('Ya están al día: se descargaron hace menos de 10 minutos.');
}
$('#feeds-update').addEventListener('click', () => update());
async function drop(l) {
  const text = [l.cut.length > 0 && 'Está bloqueando: dejará de hacerlo ahora mismo.', l.own ? 'Se borran su dirección y lo que ha contado.' : 'Se borra lo que ha contado. Podrás recuperarla desde aquí.'].filter(Boolean);
  if (await confirmSheet(`¿Quitar ${l.name}?`, text, 'Quitar')) await call(`/lists/sources/${l.id}`, 'DELETE', {}, `${l.name} ya no está.`);
}
async function original(l) {
  if (await confirmSheet('¿Volver a la original?', 'Se recuperan el nombre y la dirección que venían con Radar.', 'Volver a la original')) await call(`/lists/sources/${l.id}/original`, 'POST', {}, 'Vuelve a ser la original.');
}
// Comprueba antes de guardar: descargarla puede tardar unos segundos.
async function send(f, msg, call) {
  const button = $('button.primary', f);
  const text = button.textContent;
  msg.textContent = '';
  for (const i of f.querySelectorAll('[aria-invalid]')) i.removeAttribute('aria-invalid');
  button.disabled = true;
  button.textContent = 'Comprobando…';
  try {
    const { name, url, what } = f.elements;
    const r = await call({ name: name.value, url: url.value, what: what.value });
    V = r;
    paint();
    return r;
  } catch (e) {
    msg.textContent = e.message;
    const field = f.elements[e.field];
    field?.setAttribute('aria-invalid', 'true');
    field?.focus();
    return null;
  } finally {
    button.disabled = false;
    button.textContent = text;
  }
}
function edit(l) {
  const msg = el('p', { class: 'error', id: 'feed-edit-error', role: 'alert' });
  const input = (name, value, more) => el('input', { name, value, autocomplete: 'off', 'aria-describedby': 'feed-edit-error', ...more });
  const f = el('form', { class: 'block', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const r = await send(f, msg, (body) => api(`/lists/sources/${l.id}`, { method: 'PUT', body }));
    if (!r) return;
    d.close();
    toast(r.nets ? `Guardada. Tiene ${plural(r.nets, 'red', 'redes')}.` : 'Guardada.');
  } },
  el('label', { class: 'field' }, 'Nombre', input('name', l.name, { maxlength: 40 })),
  el('label', { class: 'field' }, 'Dirección', input('url', l.url, { type: 'url', maxlength: 1000, autocapitalize: 'off', spellcheck: 'false' })),
  el('label', { class: 'field' }, 'Descripción (opcional)', input('what', l.what, { maxlength: 160 })),
  l.cut.length > 0 && el('small', {}, 'Esta lista está bloqueando: al guardar bloqueará con lo que haya en la dirección nueva.'),
  msg,
  el('div', { class: 'actions' }, el('button', { class: 'primary' }, 'Guardar'), el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, 'Cancelar')));
  const d = sheet('modal', `Cambiar ${l.name}`, el('h2', {}, `Cambiar ${l.name}`), f);
}
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = form.elements.name.value.trim();
  const r = await send(form, $('#feed-error'), (body) => api('/lists/sources', { method: 'POST', body }));
  if (!r) return;
  form.reset();
  saved(form);
  toast(`${name} añadida, con ${plural(r.nets, 'red', 'redes')}. Está en observación.`);
});
export async function feedsPanel() {
  try {
    V = await api('/lists/sources');
    $('#feeds-error').textContent = '';
    paint();
  } catch (e) {
    $('#feeds-error').textContent = e.message;
  }
}
