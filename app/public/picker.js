// Elegir varias IP, países u operadores y bloquearlos de una vez, viendo antes a cuánto afecta.
import { el, api, num, plural, country, flag, choices, toast, toastError, swap, DURATIONS, FOREVER } from './common.js';

const nf = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 1, useGrouping: 'always' });
const big = (n) => (n >= 1e6 ? `${nf.format(n / 1e6)} millones de direcciones` : plural(n, 'dirección', 'direcciones'));
const share = (n, total) => (!n ? 'el 0 %' : n / total < 0.01 ? 'menos del 1 %' : `el ${num(Math.round((n / total) * 100))} %`);

const KINDS = {
  ip: { one: 'IP', many: 'IP', search: 'Filtrar por IP, país u operador', all: () => 'Marcar todas', durations: DURATIONS, usual: '24h', chosen: ['elegida', 'elegidas'], ask: 'Elige una o varias IP.' },
  cc: { one: 'país', many: 'países', search: 'Buscar un país', all: (home) => (home ? `Marcar todos menos ${country(home)}` : 'Marcar todos'), durations: [...DURATIONS, FOREVER], usual: 'siempre', chosen: ['país elegido', 'países elegidos'], ask: 'Elige uno o varios países.' },
  asn: { one: 'operador', many: 'operadores', search: 'Buscar un operador o su número', durations: [...DURATIONS, FOREVER], usual: '30d', chosen: ['operador elegido', 'operadores elegidos'], ask: 'Elige uno o varios operadores.' },
};
const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function picker(kind, done, filter = '') {
  const K = KINDS[kind];
  const picked = new Set();
  let rows = [];
  let total = 0;
  let home = null;
  let text = '';
  const name = (r) => (kind === 'cc' ? country(r.key) : kind === 'asn' ? r.name ?? `AS${r.key}` : r.key);
  const shown = () => rows.filter((r) => !text || r.find.includes(text));

  const search = el('input', { type: 'search', 'aria-label': K.search, placeholder: K.search, autocomplete: 'off' });
  const list = el('ul', { class: 'picks', 'aria-label': `Elegir ${K.many}` }, el('li', { class: 'empty' }, 'Cargando…'));
  const sum = el('p', { role: 'status', class: 'sum' });
  const msg = el('p', { class: 'error', role: 'alert' });
  const all = K.all && el('button', {
    type: 'button', class: 'plain', hidden: true,
    onclick: () => {
      for (const r of shown()) if (!r.blocked && r.key !== home) picked.add(r.key);
      paint();
    },
  });
  const none = el('button', { type: 'button', class: 'plain', onclick: () => { picked.clear(); paint(); } }, 'Quitar la selección');
  const own = el('input', { type: 'checkbox', name: 'own' });
  const ownBox = el('div', { class: 'own', hidden: true },
    el('p', {}, 'Has elegido tu propio país. Dejarán de entrar tus conexiones desde fuera de casa, como la del móvil con WireGuard.'),
    el('label', { class: 'show' }, own, 'Lo entiendo, bloquéalo también'));
  const go = el('button', { class: 'primary' });

  function detail(r) {
    if (r.blocked) return kind === 'ip' ? 'Ya bloqueada' : 'Ya bloqueado';
    if (kind === 'ip') return r.org ?? country(r.cc);
    return `${r.ips ? `${num(r.ips)} IP` : 'Sin intentos'}${kind === 'asn' ? `, AS${r.key}` : ''}`;
  }
  function row(r) {
    const box = el('input', {
      type: 'checkbox', value: r.key, checked: r.blocked || picked.has(r.key), disabled: r.blocked, 'data-key': r.key,
      onchange: () => {
        if (box.checked) picked.add(r.key);
        else picked.delete(r.key);
        paintSum();
      },
    });
    return el('li', {}, el('label', { class: r.blocked && 'off' }, box,
      kind !== 'asn' && flag(kind === 'cc' ? r.key : r.cc, 'lazy'),
      el('span', { class: 'name' }, el('span', {}, name(r)), el('small', {}, detail(r))),
      +r.n > 0 && el('span', { class: 'n' }, num(r.n))));
  }
  function paintSum() {
    const on = rows.filter((r) => picked.has(r.key));
    const add = (k) => on.reduce((s, r) => s + +(r[k] ?? 0), 0);
    const n = on.length;
    go.disabled = !n;
    go.textContent = n ? `Bloquear ${plural(n, K.one, K.many)}` : 'Bloquear';
    none.hidden = !n;
    ownBox.hidden = !picked.has(home);
    own.required = !ownBox.hidden;
    msg.textContent = '';
    if (!n) return void (sum.textContent = K.ask);
    const head = el('b', {}, plural(n, kind === 'ip' ? 'IP elegida' : K.chosen[0], kind === 'ip' ? 'IP elegidas' : K.chosen[1]));
    if (kind === 'ip') sum.replaceChildren(head, `. En los últimos 30 días, ${plural(add('n'), 'intento', 'intentos')}: ${share(add('n'), total)} ${filter ? 'de los que cumplen el filtro' : 'del total'}.`);
    else sum.replaceChildren(head, `, ${big(add('size'))}. En los últimos 30 días lo intentaron ${num(add('ips'))} de sus IP, con ${share(add('n'), total)} del total de intentos.`);
  }
  function paint() {
    if (all) {
      all.hidden = !!text || !rows.some((r) => !r.blocked && r.key !== home);
      all.textContent = K.all(home);
    }
    const now = shown();
    swap(list, now.length ? now.map(row) : el('li', { class: 'empty' }, text ? 'Nada coincide con lo que buscas.' : 'Sin intentos en los últimos 30 días.'));
    paintSum();
  }
  search.addEventListener('input', () => {
    text = plain(search.value.trim());
    paint();
  });

  async function send(f) {
    const keys = [...picked];
    const common = { duration: f.get('duration'), reason: f.get('reason') };
    if (kind === 'ip') {
      const r = await api('/blocks/bulk', { method: 'POST', body: { values: keys, ...common } });
      const kept = r.skipped.length ? ` ${plural(r.skipped.length, 'está protegida y sigue igual', 'están protegidas y siguen igual')}.` : '';
      return { r, text: `${plural(r.done.length, 'IP bloqueada', 'IP bloqueadas')}. ${r.enforced ? 'El router las recogerá en unos segundos.' : 'El router no confirma que aplique los bloqueos.'}${kept}`, undo: [['/blocks/bulk', { values: r.done }]] };
    }
    const r = await api('/zones', { method: 'POST', body: { kind, keys, own: own.checked, ...common } });
    return { r, text: `${keys.length === 1 ? `${r.done[0].name}, bloqueado` : `${plural(keys.length, K.one, K.many)} bloqueados`}. El router lo recogerá en un minuto.`, undo: [['/zones', { kind, keys }]] };
  }
  const form = el('form', {
    class: 'block',
    onsubmit: async (e) => {
      e.preventDefault();
      go.disabled = true;
      msg.textContent = '';
      try {
        const sent = await send(new FormData(form));
        const run = async () => {
          try {
            for (const [path, body] of sent.undo) await api(path, { method: 'DELETE', body });
            toast('Bloqueo deshecho.');
          } catch (err) {
            toastError(err);
          }
          await refresh();
        };
        toast(sent.text, { action: 'Deshacer', run });
        picked.clear();
        own.checked = false;
        text = search.value = '';
        await refresh();
      } catch (err) {
        msg.textContent = err.message;
      } finally {
        go.disabled = !picked.size;
      }
    },
  },
  search, list, el('div', { class: 'actions tools' }, all, none), sum, ownBox,
  choices('duration', 'Durante', K.durations, K.usual),
  el('label', { class: 'field' }, 'Motivo (opcional)', el('input', { name: 'reason', maxlength: 200, autocomplete: 'off' })),
  kind !== 'ip' && el('p', { class: 'muted' }, 'Solo corta las conexiones que empiezan fuera: podrás seguir usando las webs y servicios de ahí.'),
  msg, el('div', { class: 'actions' }, go));

  async function load(choose) {
    try {
      const d = await api(`/top?kind=${kind}&range=30d${filter && `&${filter}`}`);
      ({ total, home = null } = d);
      rows = d.rows.map((r) => ({ ...r, find: plain([name(r), r.key, kind === 'ip' && country(r.cc), r.org].filter(Boolean).join(' ')) }));
      if (kind === 'cc') rows.sort((a, b) => b.n - a.n || name(a).localeCompare(name(b), 'es'));
      const free = new Set(rows.filter((r) => !r.blocked).map((r) => r.key));
      for (const k of picked) if (!free.has(k)) picked.delete(k);
      for (const k of (choose ?? '').split(',')) if (free.has(k)) picked.add(k);
      paint();
      if (choose) list.querySelector('input:checked:not(:disabled)')?.closest('li').scrollIntoView({ block: 'nearest' });
    } catch (e) {
      swap(list, el('li', { class: 'error' }, e.message));
    }
  }
  const refresh = () => Promise.all([load(), done()]);
  paintSum();
  return { form, load };
}
