// El manual: cada página es un fichero Markdown de app/manual, con unas pocas marcas propias.
//   :::aviso Título … :::      recuadro ámbar; también consejo (verde) y nota
//   :::pestanas … === Nombre   variantes de un mismo paso
//   :::figura nombre Pie       esquema de app/manual/esquemas/nombre.svg
//   ![Texto](captura.webp)     captura de app/public/capturas
// No hay HTML escrito a mano ni datos de nadie: por eso se puede servir sin haber entrado.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, 'manual');
export const SECTIONS = [
  ['Empezar', [['introduccion', 'Qué es Radar'], ['arquitectura', 'Cómo funciona por dentro'], ['requisitos', 'Antes de empezar']]],
  ['Instalación', [['preparar', 'Preparar el servidor'], ['instalacion', 'Instalar Radar'], ['primer-acceso', 'Primer acceso']]],
  ['Puntos de entrada', [['entradas', 'Qué es una entrada'], ['router', 'Router OpenWrt'], ['proxy', 'Nginx Proxy Manager'], ['otras-entradas', 'Otros programas']]],
  ['Configuración', [['proteccion', 'Bloqueo automático'], ['avisos', 'Avisos por Telegram'], ['ajustes', 'Aspecto y sistema'], ['seguridad', 'Seguridad y HTTPS']]],
  ['Uso diario', [['mapa', 'Mapa y análisis'], ['ficha-ip', 'Página de una IP'], ['detecciones', 'Detecciones'], ['bloqueos', 'Bloquear y desbloquear']]],
  ['Mantenimiento', [['actualizar', 'Actualizar'], ['copias', 'Copias de seguridad'], ['problemas', 'Solución de problemas'], ['desinstalar', 'Desinstalar']]],
  ['Referencia', [['variables', 'Variables y puertos'], ['ordenes', 'Órdenes útiles'], ['glosario', 'Glosario'], ['licencia', 'Licencia y avisos']]],
];
export const PAGES = SECTIONS.flatMap(([group, list]) => list.map(([slug, title]) => ({ slug, title, group })));

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const anchor = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const plain = (s) => s.replace(/`([^`]+)`/g, '$1').replace(/\*\*(.+?)\*\*/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

function inline(text) {
  return text.split(/(`[^`]+`)/).map((part) => {
    if (/^`[^`]+`$/.test(part)) return `<code>${esc(part.slice(1, -1))}</code>`;
    return esc(part)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/(?:licencia|avisos)\.txt|\/manual[\w/#-]*|#[\w-]+)\)/g, (_, t, to) => (to.startsWith('http') ? `<a href="${to}" target="_blank" rel="noreferrer">${t}</a>` : `<a href="${to}">${t}</a>`));
  }).join('');
}
const BOXES = { aviso: ['triangle-alert', 'Atención'], consejo: ['lightbulb', 'Consejo'], nota: ['info', 'Nota'] };

// Devuelve el HTML, los apartados para el índice de la derecha y el texto para buscar.
export function render(source, page = '') {
  const toc = [];
  const words = [];
  const ids = new Set();
  let groups = 0;
  const heading = (level, text) => {
    let id = anchor(plain(text));
    for (let n = 2; ids.has(id); n++) id = `${anchor(plain(text))}-${n}`;
    ids.add(id);
    toc.push({ level, id, text: plain(text) });
    return `<h${level} id="${id}" tabindex="-1">${inline(text)}<a class="anchor" href="#${id}" aria-label="Enlace a «${esc(plain(text))}»">#</a></h${level}>`;
  };
  function blocks(lines) {
    const out = [];
    let para = [];
    const flush = () => {
      if (!para.length) return;
      out.push(`<p>${inline(para.join(' '))}</p>`);
      words.push(plain(para.join(' ')));
      para = [];
    };
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l.trim()) { flush(); continue; }
      let m;
      if ((m = /^```(\w*)\s*(.*)$/.exec(l))) {
        flush();
        const body = [];
        while (++i < lines.length && !lines[i].startsWith('```')) body.push(lines[i]);
        // «salida» es lo que contesta la orden: no se copia.
        const shown = m[1] === 'salida';
        out.push(`<div class="code${shown ? ' output' : ''}"><p class="code-head"><span>${inline(m[2] || (shown ? 'Resultado' : m[1] === 'sh' ? 'En el servidor' : m[1]))}</span></p><pre tabindex="0"><code>${esc(body.join('\n'))}</code></pre></div>`);
        words.push(body.join(' '));
      } else if ((m = /^:::(\w+)\s*(.*)$/.exec(l))) {
        flush();
        if (m[1] === 'figura') {
          const [, name, caption] = /^([\w-]+)\s*(.*)$/.exec(m[2]);
          out.push(`<figure class="diagram"><div class="scroll" tabindex="0">${fs.readFileSync(path.join(dir, 'esquemas', `${name}.svg`), 'utf8')}</div><figcaption>${inline(caption)}</figcaption></figure>`);
          continue;
        }
        const body = [];
        // Un recuadro puede ir dentro de una pestaña: se cierra cada uno con el suyo.
        for (let depth = 1; ++i < lines.length;) {
          if (/^:::(?!figura)\w/.test(lines[i])) depth++;
          else if (lines[i].trim() === ':::' && !--depth) break;
          body.push(lines[i]);
        }
        if (m[1] === 'pestanas') {
          const tabs = [];
          for (const x of body) {
            const t = /^=== (.+)$/.exec(x);
            if (t) tabs.push({ name: t[1], lines: [] });
            else tabs.at(-1)?.lines.push(x);
          }
          const id = `${page}-t${++groups}`;
          // Sin JavaScript se leen una detrás de otra, con su nombre.
          out.push(`<div class="tabset" id="${id}">${tabs.map((t, n) => `<section class="tab" id="${id}-${n}" data-name="${esc(t.name)}"><p class="tab-name">${esc(t.name)}</p>${blocks(t.lines)}</section>`).join('')}</div>`);
        } else {
          const [mark, name] = BOXES[m[1]];
          out.push(`<aside class="callout ${m[1]}"><p class="callout-title" data-icon="${mark}">${inline(m[2] || name)}</p>${blocks(body)}</aside>`);
        }
      } else if ((m = /^(#{2,3}) (.+)$/.exec(l))) {
        flush();
        words.push(plain(m[2]));
        out.push(heading(m[1].length, m[2]));
      } else if ((m = /^!\[([^\]]+)\]\(([\w-]+\.(?:webp|png)) (\d+)x(\d+)\)$/.exec(l))) {
        flush();
        out.push(`<figure class="shot"><a href="/capturas/${m[2]}" target="_blank" rel="noopener"><img src="/capturas/${m[2]}" alt="${esc(m[1])}" width="${m[3]}" height="${m[4]}" loading="lazy"></a><figcaption>${inline(m[1])}</figcaption></figure>`);
      } else if (l.startsWith('|')) {
        flush();
        const rows = [];
        for (; i < lines.length && lines[i].startsWith('|'); i++) rows.push(lines[i].slice(1).replace(/\|\s*$/, '').split('|').map((c) => c.trim()));
        i--;
        const [head, , ...body] = rows;
        words.push(plain(rows.flat().join(' ')));
        out.push(`<div class="scroll"><table class="stack"><thead><tr>${head.map((c) => `<th scope="col">${inline(c)}</th>`).join('')}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c, n) => `<td data-l="${esc(plain(head[n] ?? ''))}">${/^$/.test(c) ? '' : `<span>${inline(c)}</span>`}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      } else if ((m = /^(-|\d+\.) /.exec(l))) {
        flush();
        const ordered = m[1] !== '-';
        const items = [];
        // Lo que va sangrado pertenece al punto: puede llevar órdenes, recuadros o capturas.
        for (; i < lines.length; i++) {
          const x = lines[i];
          const n = ordered ? /^\d+\. (.*)$/.exec(x) : /^- (.*)$/.exec(x);
          if (n) items.push([n[1]]);
          else if (/^ {2,}\S/.test(x)) items.at(-1).push(x.replace(/^ {2,3}/, ''));
          else if (!x.trim() && /^( {2,}\S)/.test(lines[i + 1] ?? '')) items.at(-1).push('');
          else if (!x.trim() && (ordered ? /^\d+\. / : /^- /).test(lines[i + 1] ?? '')) continue;
          else break;
        }
        i--;
        out.push(`<${ordered ? 'ol class="steps"' : 'ul class="points"'}>${items.map((it) => `<li>${blocks(it)}</li>`).join('')}</${ordered ? 'ol' : 'ul'}>`);
      } else para.push(l.trim());
    }
    flush();
    return out.join('\n');
  }
  const html = blocks(source.replace(/\r/g, '').split('\n'));
  return { html, toc, text: words.join(' ').replace(/\s+/g, ' ') };
}

let book = null;
export function load() {
  if (book) return book;
  book = new Map();
  for (const p of PAGES) {
    const [lead, ...rest] = fs.readFileSync(path.join(dir, `${p.slug}.md`), 'utf8').split('\n---\n');
    book.set(p.slug, { ...p, lead: lead.trim(), ...render(rest.join('\n---\n'), p.slug) });
  }
  return book;
}
const link = (p, cls, label) => (p ? `<a class="${cls}" href="/manual/${p.slug}"><small>${label}</small><span>${p.title}</span></a>` : '<span></span>');
export function page(slug) {
  const all = load();
  const p = all.get(slug);
  if (!p) return null;
  const i = PAGES.findIndex((x) => x.slug === slug);
  const nav = SECTIONS.map(([group, list]) => `<div><h2>${group}</h2><ul>${list.map(([s, t]) => `<li><a href="/manual/${s}"${s === slug ? ' aria-current="page"' : ''}>${t}</a></li>`).join('')}</ul></div>`).join('');
  const toc = p.toc.length > 1 ? `<h2 id="toc-title">En esta página</h2><ul>${p.toc.map((t) => `<li class="depth-${t.level}"><a href="#${t.id}">${esc(t.text)}</a></li>`).join('')}</ul>` : '';
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${p.title} · Manual de Radar</title>
<meta name="description" content="${esc(plain(p.lead))}">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css">
<link rel="stylesheet" href="/theme.css">
<link rel="stylesheet" href="/manual.css">
</head>
<body class="manual" data-index="/manual/indice.json">
<a class="skip" href="#main">Saltar al contenido</a>
<header class="top">
  <button type="button" id="open-nav" class="icon-button" aria-label="Secciones del manual" aria-expanded="false" aria-controls="nav"></button>
  <a class="brand" href="/manual"><img src="/icon.svg" alt="" width="26" height="26">Radar <span>Manual</span></a>
  <div id="find" role="search"><input id="q" type="search" placeholder="Buscar en el manual" aria-label="Buscar en el manual" autocomplete="off" aria-controls="results"><div id="results" class="paper" hidden></div></div>
  <a id="to-app" class="button" href="/">Abrir Radar</a>
</header>
<div class="book">
  <nav id="nav" aria-label="Secciones del manual">${nav}</nav>
  <main id="main" tabindex="-1">
    <p class="crumb">${p.group}</p>
    <h1>${p.title}</h1>
    <p class="lead">${inline(p.lead)}</p>
    ${p.toc.length > 1 ? `<details class="toc-small"><summary>En esta página</summary><ul>${p.toc.filter((t) => t.level === 2).map((t) => `<li><a href="#${t.id}">${esc(t.text)}</a></li>`).join('')}</ul></details>` : ''}
    <article>${p.html}</article>
    <nav class="around" aria-label="Página anterior y siguiente">${link(PAGES[i - 1], 'prev', 'Anterior')}${link(PAGES[i + 1], 'next', 'Siguiente')}</nav>
  </main>
  <aside id="toc" aria-label="En esta página">${toc}</aside>
</div>
<script type="module" src="/manual.js"></script>
</body>
</html>`;
}

// Para el buscador: título y texto de cada página.
export const index = () => [...load().values()].map((p) => ({ slug: p.slug, url: `/manual/${p.slug}`, title: p.title, group: p.group, lead: plain(p.lead), toc: p.toc, text: p.text }));
export const manual = express.Router();
manual.get('/manual', (_, res) => res.redirect(302, `/manual/${PAGES[0].slug}`));
manual.get('/manual/indice.json', (_, res) => res.set('cache-control', 'no-cache').json(index()));
manual.get('/manual/:slug', (req, res, next) => {
  const html = page(req.params.slug);
  return html ? res.set('cache-control', 'no-cache').type('html').send(html) : next();
});
