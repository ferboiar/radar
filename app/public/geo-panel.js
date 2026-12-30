// Sistema, General: la base que dice de qué país, ciudad y operador es cada IP.
import { $, el, api, ago, num, swap, toast } from './common.js';
import { saved, isDirty } from './dirty.js';

const form = $('#geo-form');
const button = $('#geo-update');
const month = (m) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const mb = (n) => num(Math.round(n / 1048576));
let timer;
let asked = false; // la ha pedido quien mira: al acabar se le dice

function paint(g) {
  const { now, job, last } = g;
  swap($('#geo-now'), el('li', {}, el('div', {}, el('b', {}, now ? `La de ${month(now.edition)}` : 'No hay ninguna'), el('small', {}, now ? `DB-IP Lite, ${mb(now.size)} MB.${last?.ok && !job ? ` Comprobado ${ago(last.at)}.` : ''}` : 'Sin ella no se ven países, ciudades ni operadores.'))));
  $('#geo-job').hidden = !job;
  if (job) {
    const pc = job.step === 'descargar' && job.total ? Math.min(100, Math.round((job.done / job.total) * 100)) : null;
    const bar = $('#geo-bar');
    if (pc === null) bar.removeAttribute('value');
    else bar.value = pc;
    // Solo se anuncia el cambio de paso, no cada mega.
    const text = { mirar: 'Mirando cuál es la última', descargar: 'Descargando', comprobar: 'Comprobando que está bien' }[job.step];
    if ($('#geo-step').textContent !== text) $('#geo-step').textContent = text;
    $('#geo-count').textContent = pc === null ? '' : `${mb(job.done)} de ${mb(job.total)} MB`;
  }
  $('#geo-error').textContent = job ? '' : !g.writable ? 'Radar no puede escribir en su carpeta «geo», y sin eso no puede actualizarla. ' : last?.error ?? '';
  if (!job && !g.writable) $('#geo-error').append(el('a', { href: '/manual/actualizar' }, 'Cómo arreglarlo'));
  button.disabled = !!job || !g.writable;
  button.textContent = job ? 'Actualizando…' : now ? 'Actualizar ahora' : 'Descargar';
  if (!isDirty(form)) {
    form.elements.auto.checked = g.auto;
    saved(form);
  }
}
async function follow() {
  clearTimeout(timer);
  try {
    const g = await api('/geo');
    paint(g);
    if (g.job) timer = setTimeout(follow, 1000);
    else if (asked) {
      asked = false;
      if (!g.last?.error) toast(g.last?.edition ? `Puesta la base de ${month(g.last.edition)}. Las IP guardadas se recolocan en un minuto.` : 'Ya tienes la última.');
    }
  } catch (e) {
    $('#geo-error').textContent = e.message;
    if (asked) timer = setTimeout(follow, 5000);
  }
}
button.addEventListener('click', async () => {
  button.disabled = true;
  try {
    asked = true;
    paint(await api('/geo/update', { method: 'POST', body: {} }));
    timer = setTimeout(follow, 700);
  } catch (e) {
    asked = false;
    button.disabled = false;
    $('#geo-error').textContent = e.message;
  }
});
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const auto = form.elements.auto.checked;
  try {
    await api('/settings/geo', { method: 'PUT', body: { auto } });
    saved(form);
    toast(auto ? 'Se actualizará sola cuando salga la de cada mes.' : 'Ya no se actualiza sola.');
  } catch (err) {
    $('#geo-error').textContent = err.message;
  }
});
export const geoPanel = follow;
