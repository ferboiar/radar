// Lo que se ajusta de CrowdSec: cuándo salta cada regla propia, qué registros lee de cada entrada y cuánto guarda.
// Guardar tarda unos segundos: CrowdSec lo comprueba y se recarga antes de darlo por bueno.
import { $, el, api, ago, num, plural, swap, choices, toast, confirmSheet } from './common.js';
import { SOFTWARE } from './entries.js';
import { ruleName, RULES } from './rules.js';
import { saved, isDirty } from './dirty.js';

const NAMES = { lento: 'radar/escaneo-lento', insistencia: 'radar/insistencia-puerto', sensible: 'radar/puerto-sensible' };
// Qué hace la regla con esos números, dicho en una frase.
const every = (m) => (m % 60 ? plural(m, 'minuto', 'minutos') : m === 60 ? 'hora' : `${m / 60} horas`);
const SAY = {
  lento: (r) => `Salta cuando una IP prueba más de ${plural(r.capacity, 'puerto distinto', 'puertos distintos')}. Se le descuenta uno cada ${every(r.leak)}.`,
  insistencia: (r) => `Salta cuando una IP llama más de ${plural(r.capacity, 'vez', 'veces')} al mismo puerto. Se le descuenta una cada ${every(r.leak)}.`,
  sensible: (r) => `Salta cuando una IP llama más de ${plural(r.capacity, 'vez', 'veces')} a cualquiera de estos puertos. Se le descuenta una cada ${every(r.leak)}.`,
};
let T = null;
const load = async () => (T = await api('/tune'));

const clear = (form) => {
  for (const p of form.querySelectorAll('.error')) p.textContent = '';
  for (const i of form.querySelectorAll('[aria-invalid]')) i.removeAttribute('aria-invalid');
};
// Mientras CrowdSec lo prueba, el botón lo dice y no se puede pulsar otra vez.
async function apply(form, general, fn) {
  clear(form);
  const buttons = [...form.querySelectorAll('button')].filter((b) => !b.disabled);
  const main = $('button.primary', form);
  const text = main.textContent;
  for (const b of buttons) b.disabled = true;
  main.textContent = 'Aplicando…';
  try {
    if ((await fn()) !== false) saved(form);
  } catch (e) {
    const field = e.field && form.elements[e.field];
    (field ? field.closest('label, fieldset').nextElementSibling : $(general)).textContent = e.message;
    if (field) {
      field.setAttribute('aria-invalid', 'true');
      field.focus();
    }
  } finally {
    main.textContent = text;
    for (const b of buttons) b.disabled = false;
  }
}
// Por qué no se puede cambiar ahora, o vacío si se puede.
const obstacle = () => (!T.on ? ['Falta la carpeta que Radar comparte con CrowdSec. ', el('a', { href: '/manual/actualizar' }, 'Cómo añadirla')]
  : !T.ok ? `CrowdSec no responde${T.at ? ` desde ${ago(T.at)}` : ''}: ahora no se puede cambiar.` : T.error ? `Último cambio: ${T.error}` : '');
function lock(form, note) {
  const off = !T.on || !T.ok;
  for (const e of form.elements) e.disabled = off;
  swap($(note), obstacle());
  $(note).hidden = !obstacle();
}

// --- Protección, Detección ---
const rules = $('#tune-form');
const now = (id) => ({ capacity: +rules.elements[`${id}-capacity`].value, leak: +rules.elements[`${id}-leak`].value });
const say = (id) => {
  const r = now(id);
  $(`#${id}-say`).textContent = r.capacity > 0 && r.leak > 0 ? SAY[id](r) : '';
};
$('#tune-rules').append(...Object.entries(NAMES).map(([id, name]) => el('section', { class: 'tune-rule' },
  el('h2', {}, ruleName(name)),
  el('p', {}, RULES[name][1]),
  el('label', { class: 'field' }, id === 'lento' ? 'Puertos distintos' : 'Intentos', el('input', { name: `${id}-capacity`, inputmode: 'numeric', autocomplete: 'off', maxlength: 4, 'aria-describedby': `${id}-capacity-error ${id}-say` })),
  el('p', { id: `${id}-capacity-error`, class: 'error', role: 'alert' }),
  el('label', { class: 'field' }, 'Descontar uno cada (minutos)', el('input', { name: `${id}-leak`, inputmode: 'numeric', autocomplete: 'off', maxlength: 4, 'aria-describedby': `${id}-leak-error ${id}-say` })),
  el('p', { id: `${id}-leak-error`, class: 'error', role: 'alert' }),
  id === 'sensible' && el('label', { class: 'field' }, 'Puertos', el('textarea', { name: 'sensible-ports', rows: 2, inputmode: 'numeric', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'sensible-ports-help sensible-ports-error' }), el('small', { id: 'sensible-ports-help' }, 'TCP, separados por comas.')),
  id === 'sensible' && el('p', { id: 'sensible-ports-error', class: 'error', role: 'alert' }),
  el('p', { id: `${id}-say`, class: 'muted', role: 'status' }))));
function paintRules() {
  clear(rules);
  for (const id of Object.keys(NAMES)) {
    const r = T.rules?.[id];
    rules.elements[`${id}-capacity`].value = r?.capacity ?? '';
    rules.elements[`${id}-leak`].value = r?.leak ?? '';
    say(id);
  }
  rules.elements['sensible-ports'].value = (T.rules?.sensible?.ports ?? []).join(', ');
  $('#tune-reset').hidden = !T.own?.rules;
  lock(rules, '#tune-note');
  saved(rules);
}
rules.addEventListener('input', () => Object.keys(NAMES).forEach(say));
const saveRules = (body, text) => apply(rules, '#tune-error', async () => {
  await api('/tune/rules', { method: 'PUT', body });
  await load();
  paintRules();
  toast(text);
});
rules.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = (n) => rules.elements[n].value.trim();
  saveRules({ rules: Object.fromEntries(Object.keys(NAMES).map((id) => [id, { capacity: text(`${id}-capacity`), leak: text(`${id}-leak`), ...(id === 'sensible' && { ports: text('sensible-ports') }) }])) }, 'CrowdSec ya usa estos límites.');
});
$('#tune-reset').addEventListener('click', () => saveRules({ rules: null }, 'CrowdSec vuelve a los límites iniciales.'));
export async function detectionPanel() {
  try {
    await load();
    if (!isDirty(rules)) paintRules();
  } catch (e) {
    $('#tune-error').textContent = e.message;
  }
}

// --- Sistema, Conservación ---
const keep = $('#keep-form');
const span = (d) => (d === 400 ? '13 meses' : d % 30 || d <= 90 ? plural(d, 'día', 'días') : `${d / 30} meses`);
const within = (list, v) => [...new Set([...list, v])].sort((a, b) => a - b);
function paintKeep() {
  clear(keep);
  const { days, items } = T.keep ?? {};
  swap($('#keep-days'), choices('days', 'Durante', T.on ? within(T.days, days).map((d) => [String(d), span(d)]) : [], String(days)));
  swap($('#keep-items'), choices('items', 'Como mucho', T.on ? within(T.items, items).map((n) => [String(n), `${num(n)} alertas`]) : [], String(items)));
  $('#keep-reset').hidden = !T.own?.keep;
  lock(keep, '#keep-note');
  saved(keep);
}
const saveKeep = (body, text) => apply(keep, '#keep-error', async () => {
  const next = body.keep ?? T.base.keep;
  if ((next.days < T.keep.days || next.items < T.keep.items) && !(await confirmSheet('¿Guardar menos alertas en CrowdSec?', `CrowdSec borrará ahora las de hace más de ${span(next.days)} y, si pasan de ${num(next.items)}, las más antiguas. No se pueden recuperar. Los bloqueos vigentes y la lista de Detecciones de Radar se conservan.`, 'Guardar menos'))) return false;
  await api('/tune/keep', { method: 'PUT', body });
  await load();
  paintKeep();
  toast(text);
});
keep.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = new FormData(keep);
  saveKeep({ keep: { days: +f.get('days'), items: +f.get('items') } }, 'Guardado.');
});
$('#keep-reset').addEventListener('click', () => saveKeep({ keep: null }, 'CrowdSec vuelve a guardar lo inicial.'));
export async function keepPanel() {
  try {
    await load();
    if (!isDirty(keep)) paintKeep();
  } catch (e) {
    $('#keep-error').textContent = e.message;
  }
}

// --- Entradas, Registros: qué lee CrowdSec de una entrada que no es la del colector ---
const logs = $('#logs-form');
let entry = null;
let after = () => {};
const code = (text) => el('pre', { class: 'log', tabindex: 0 }, text);
// Lo único que Radar no puede hacer: darle a CrowdSec una carpeta del servidor es cosa de Docker.
export const mountSteps = (name) => [
  el('p', {}, 'En compose.override.yml, junto a compose.yml, monta la carpeta donde ese programa deja sus registros. Si ya tienes ese fichero, añade solo la última línea:'),
  code(`services:\n  crowdsec:\n    volumes:\n      - /ruta/de/sus/registros:/entradas/${name}:ro`),
  el('p', {}, 'Recrea CrowdSec:'),
  code('docker compose up -d --no-deps crowdsec'),
];
function showFolder() {
  const f = logs.elements;
  const found = T.folders?.find((x) => x.name === f.folder.value);
  const now = T.logs?.[entry.id];
  const s = SOFTWARE[entry.software];
  const [on, some] = [f.on.checked, !!f.folder.value];
  $('#logs-choice').hidden = !on;
  $('#logs-found').textContent = !some ? '' : !found ? 'CrowdSec no ve ahora esta carpeta.' : found.count ? `Contiene ${found.files.slice(0, 4).join(', ')}${found.count > 4 ? ` y ${num(found.count - 4)} más` : ''}.` : 'Está vacía por ahora.';
  if (!f.files.value.trim() && !now?.files.length) f.files.value = [s.file, s.also].filter(Boolean).join('\n');
}
function paintLogs() {
  clear(logs);
  const f = logs.elements;
  const now = T.logs?.[entry.id];
  const names = [...new Set([now?.folder, ...(T.folders ?? []).map((x) => x.name)])].filter(Boolean);
  f.folder.replaceChildren(...(names.length ? names.map((n) => new Option(n, n)) : [new Option('Ninguna carpeta montada', '')]));
  const guess = T.folders?.find((x) => entry.match.some((m) => m.startsWith(`/entradas/${x.name}/`)))?.name;
  f.folder.value = now?.folder ?? guess ?? names[0] ?? '';
  f.on.checked = !!now?.files.length;
  f.files.value = (now?.files ?? []).join('\n');
  $('#logs-needs').textContent = SOFTWARE[entry.software].collection ? `Radar instala en CrowdSec lo que necesita para entender ${SOFTWARE[entry.software].name}.` : 'Elige en Datos el programa que los escribe: sin eso, CrowdSec no sabe leerlos.';
  $('#logs-reset').hidden = !now?.own;
  swap($('#logs-steps'), mountSteps(entry.id));
  lock(logs, '#logs-note');
  showFolder();
  saved(logs);
}
logs.addEventListener('change', (e) => {
  if (['on', 'folder'].includes(e.target.name)) showFolder();
});
const saveLogs = (body, text) => apply(logs, '#logs-error', async () => {
  await api(`/tune/logs/${entry.id}`, { method: 'PUT', body });
  await load();
  paintLogs();
  toast(text);
  after();
});
logs.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = logs.elements;
  saveLogs({ logs: { on: f.on.checked, folder: f.folder.value, files: f.files.value } }, f.on.checked ? `CrowdSec ya lee los registros de ${entry.name}.` : `CrowdSec ya no lee los registros de ${entry.name}.`);
});
$('#logs-reset').addEventListener('click', () => saveLogs({ logs: null }, 'Se lee lo que diga la instalación.'));
export async function logsPanel(e, changed) {
  const other = entry?.id !== e.id;
  entry = e;
  after = changed;
  try {
    await load();
    if (other || !isDirty(logs)) paintLogs();
  } catch (err) {
    $('#logs-error').textContent = err.message;
  }
}
