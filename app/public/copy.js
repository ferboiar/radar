// Copiar una orden con un botón.
import { icon, iconButton } from './icons.js';

// Sin HTTPS el navegador no deja usar el portapapeles directamente: se copia como lo haría una persona.
async function copy(text) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const t = document.createElement('textarea');
  t.className = 'sr';
  t.value = text;
  document.body.append(t);
  t.select();
  const ok = document.execCommand('copy');
  t.remove();
  if (!ok) throw new Error();
}
let said = null; // se dice también a quien usa lector de pantalla
export function copyButton(text) {
  const b = iconButton('copy', 'Copiar', async () => {
    let ok = true;
    await copy(text()).catch(() => (ok = false));
    if (!said) {
      said = document.createElement('p');
      said.className = 'sr';
      said.setAttribute('role', 'status');
      document.body.append(said);
    }
    b.replaceChildren(icon(ok ? 'check' : 'x'));
    b.title = said.textContent = ok ? 'Copiado' : 'No se ha podido copiar: selecciónalo a mano';
    b.classList.toggle('done', ok);
    b.focus({ preventScroll: true });
    setTimeout(() => { b.replaceChildren(icon('copy')); b.title = 'Copiar'; said.textContent = ''; b.classList.remove('done'); }, 1800);
  });
  return b;
}
