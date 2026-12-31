import { $, api } from './common.js';
import { worldMap } from './map.js';

const enter = (start) => {
  if (start) return void (location.href = '/start');
  const next = new URL(new URLSearchParams(location.search).get('next') ?? '/', location.origin);
  location.href = next.origin === location.origin ? next.href : '/';
};
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
$('#login').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#error').textContent = '';
  try {
    await api('/login', { method: 'POST', body: { password: $('#password').value, zone } });
    enter();
  } catch (err) {
    $('#error').textContent = err.message;
    $('#password').select();
  }
});
$('#show').addEventListener('change', (e) => ($('#password').type = e.target.checked ? 'text' : 'password'));

// Primer acceso, o contraseña restablecida: aún no hay ninguna y se elige aquí.
const first = $('#first');
const F = first.elements;
const fail = (text, field) => {
  $('#first-error').textContent = text;
  F[field]?.setAttribute('aria-invalid', 'true');
  F[field]?.focus();
};
first.addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#first-error').textContent = '';
  for (const i of first.querySelectorAll('[aria-invalid]')) i.removeAttribute('aria-invalid');
  if (!F.code.value.trim()) return fail('Escribe el código.', 'code');
  if (F.next.value.length < 8) return fail('La contraseña debe tener al menos 8 caracteres.', 'next');
  if (F.next.value !== F.again.value) return fail('Las dos contraseñas no coinciden.', 'again');
  const button = $('button', first);
  button.disabled = true;
  try {
    const r = await fetch('/api/first', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: F.code.value, next: F.next.value, zone }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) return enter(j.start);
    fail(j.error ?? `Error ${r.status}`, j.field);
  } catch {
    fail('No hay conexión con Radar.');
  } finally {
    button.disabled = false;
  }
});
$('#first-show').addEventListener('change', (e) => {
  for (const f of [F.next, F.again]) f.type = e.target.checked ? 'text' : 'password';
});
api('/login').then((r) => {
  if (!r.first) return;
  $('#login').hidden = true;
  first.hidden = false;
  document.title = 'Elegir contraseña · Radar';
  F.code.focus();
}, () => {});
worldMap($('#map'), { still: true });
