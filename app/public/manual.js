// El manual se lee entero sin este fichero: aquí van copiar, pestañas, buscar y saber por dónde se va leyendo.
import { icon, iconButton } from './icons.js';

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const make = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k === 'class' ? (n.className = v) : n.setAttribute(k, v);
  n.append(...kids);
  return n;
};

for (const t of $$('.callout-title')) t.prepend(icon(t.dataset.icon));
for (const a of $$('article a[target=_blank]:not(.shot a)')) a.append(icon('external-link'));
$('.prev')?.prepend(icon('chevron-left'));
$('.next')?.append(icon('chevron-right'));

// --- Copiar ---
// Sin HTTPS el navegador no deja usar el portapapeles directamente: se copia como lo haría una persona.
async function copy(text) {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const t = make('textarea', { class: 'sr' });
  t.value = text;
  document.body.append(t);
  t.select();
  const ok = document.execCommand('copy');
  t.remove();
  if (!ok) throw new Error();
}
const said = make('p', { class: 'sr', role: 'status' });
document.body.append(said);
for (const box of $$('.code:not(.output)')) {
  const b = iconButton('copy', 'Copiar', async () => {
    let ok = true;
    await copy($('code', box).textContent).catch(() => (ok = false));
    b.replaceChildren(icon(ok ? 'check' : 'x'));
    b.title = said.textContent = ok ? 'Copiado' : 'No se ha podido copiar: selecciónalo a mano';
    b.classList.toggle('done', ok);
    setTimeout(() => { b.replaceChildren(icon('copy')); b.title = 'Copiar'; said.textContent = ''; b.classList.remove('done'); }, 1800);
  });
  $('.code-head', box).append(b);
}

// --- Pestañas: la elección se recuerda y vale para todas las que tengan ese nombre ---
const KEY = 'radar-manual';
const saved = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? []; } catch { return []; } };
const sets = $$('.tabset').map((box) => {
  const panels = $$(':scope > .tab', box);
  const list = make('div', { class: 'segments sub', role: 'tablist', 'aria-label': 'Variantes' });
  const buttons = panels.map((p, i) => {
    const b = make('button', { type: 'button', role: 'tab', id: `${p.id}-b`, 'aria-controls': p.id }, p.dataset.name);
    b.addEventListener('click', () => pick(p.dataset.name, box));
    b.addEventListener('keydown', (e) => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: -1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      buttons.at(to % panels.length).focus();
      buttons.at(to % panels.length).click();
    });
    p.setAttribute('role', 'tabpanel');
    p.setAttribute('aria-labelledby', b.id);
    return b;
  });
  list.append(...buttons);
  box.prepend(list);
  box.classList.add('live-tabs');
  const show = (n) => panels.forEach((p, i) => {
    p.hidden = i !== n;
    buttons[i].setAttribute('aria-selected', i === n);
    buttons[i].tabIndex = i === n ? 0 : -1;
  });
  return { box, names: panels.map((p) => p.dataset.name), show };
});
function pick(name, from) {
  const top = from.getBoundingClientRect().top;
  for (const s of sets) if (s.names.includes(name)) s.show(s.names.indexOf(name));
  scrollBy(0, from.getBoundingClientRect().top - top); // que lo que se lee no salte
  try { localStorage.setItem(KEY, JSON.stringify([name, ...saved().filter((x) => x !== name)].slice(0, 12))); } catch {}
}
for (const s of sets) s.show(Math.max(0, s.names.indexOf(saved().find((n) => s.names.includes(n)))));
// Un enlace a un apartado que está en otra pestaña la abre.
const reveal = () => {
  const at = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
  const tab = at?.closest?.('.tab[hidden]');
  if (tab) sets.find((s) => s.box === tab.parentElement).show([...tab.parentElement.querySelectorAll(':scope > .tab')].indexOf(tab));
  if (tab) at.scrollIntoView();
};
addEventListener('hashchange', reveal);
reveal();

// --- Por dónde se va leyendo ---
const links = new Map($$('#toc a').map((a) => [decodeURIComponent(a.hash.slice(1)), a]));
const heads = $$('article h2, article h3');
function spy() {
  const seen = heads.filter((h) => h.offsetParent && h.getBoundingClientRect().top < 120);
  const now = innerHeight + scrollY >= document.documentElement.scrollHeight - 4 ? heads.filter((h) => h.offsetParent).at(-1) : seen.at(-1);
  for (const [id, a] of links) id === now?.id ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current');
}
let waiting = false;
addEventListener('scroll', () => { if (!waiting) { waiting = true; requestAnimationFrame(() => { waiting = false; spy(); }); } }, { passive: true });
spy();

// --- Menú en el móvil ---
const nav = $('#nav');
const opener = $('#open-nav');
const toggle = (on) => {
  document.body.classList.toggle('nav-open', on);
  opener.setAttribute('aria-expanded', on);
  opener.replaceChildren(icon(on ? 'x' : 'menu'));
};
opener.addEventListener('click', () => toggle(!document.body.classList.contains('nav-open')));
toggle(false);
$('[aria-current=page]', nav)?.scrollIntoView({ block: 'nearest' });

// --- Buscar: sin tildes ni mayúsculas ---
const q = $('#q');
const results = $('#results');
const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
let index = null;
async function search() {
  const words = fold(q.value).split(/\s+/).filter((w) => w.length > 1);
  if (!words.length) return (results.hidden = true);
  index ??= fetch('/manual/indice.json').then((r) => r.json()).then((list) => list.map((p) => ({ ...p, all: fold(`${p.title} ${p.lead} ${p.text}`) }))).catch(() => (index = null));
  const found = ((await index) ?? []).filter((p) => words.every((w) => p.all.includes(w))).map((p) => {
    const head = p.toc.find((t) => words.every((w) => fold(t.text).includes(w)));
    const title = words.every((w) => fold(p.title).includes(w));
    // Un trozo del texto alrededor de lo buscado. Al quitar tildes no cambia la longitud: son letras sueltas.
    const from = Math.max(0, fold(p.text).indexOf(words[0]) - 40);
    const at = from && p.text.indexOf(' ', from) + 1;
    return { p, head, score: (title ? 4 : 0) + (head ? 2 : 0), bit: `${at ? '…' : ''}${p.text.slice(at, at + 120)}…` };
  }).sort((a, b) => b.score - a.score).slice(0, 8);
  results.hidden = false;
  results.replaceChildren(...(found.length ? found.map(({ p, head, bit }) => make('a', { href: `/manual/${p.slug}${head ? `#${head.id}` : ''}` }, make('b', {}, head ? `${p.title}: ${head.text}` : p.title), make('small', {}, bit))) : [make('p', {}, `Nada sobre «${q.value.trim()}».`)]));
}
q.addEventListener('input', search);
q.addEventListener('focus', search);
$('#find').addEventListener('keydown', (e) => {
  const list = $$('a', results);
  if (e.key === 'Escape') { results.hidden = true; q.focus(); return; }
  if (e.key === 'Enter' && e.target === q && list.length) return list[0].click();
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step || !list.length) return;
  e.preventDefault();
  const to = list.indexOf(document.activeElement) + step;
  to < 0 ? q.focus() : list[Math.min(to, list.length - 1)].focus();
});
document.addEventListener('click', (e) => { if (!$('#find').contains(e.target)) results.hidden = true; });
results.addEventListener('click', () => { results.hidden = true; toggle(false); });
addEventListener('keydown', (e) => {
  if (e.key === '/' && !e.target.matches('input, textarea')) { e.preventDefault(); q.focus(); }
  if (e.key === 'Escape' && document.body.classList.contains('nav-open')) { toggle(false); opener.focus(); }
});
