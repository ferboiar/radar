// Con casi todos los países bloqueados se decide al revés: cuáles pueden entrar.
import { el, api, num, country, flag, sheet, toast, toastError, undoing, swap } from './common.js';

const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
// open: los que ahora entran. all: los bloqueados. Al guardar solo se toca lo que cambia.
export function exceptions(open, all, home, done) {
  const before = new Set(open);
  const now = new Set(open);
  const rows = [...open, ...all].map((key) => ({ key, name: country(key) })).sort((a, b) => before.has(b.key) - before.has(a.key) || a.name.localeCompare(b.name, 'es'));
  const list = el('ul', { class: 'picks', 'aria-label': 'Países que pueden entrar' });
  const sum = el('p', { role: 'status', class: 'sum' });
  const msg = el('p', { class: 'error', role: 'alert' });
  const search = el('input', { type: 'search', 'aria-label': 'Buscar un país', placeholder: 'Buscar un país', autocomplete: 'off', oninput: () => paint() });
  const go = el('button', { class: 'primary' }, 'Guardar');
  const back = []; // si falla a medias y se vuelve a intentar, «Deshacer» sigue abarcando todo
  const change = () => ({ free: [...now].filter((k) => !before.has(k)), shut: [...before].filter((k) => !now.has(k)) });
  function total() {
    const { free, shut } = change();
    go.disabled = !free.length && !shut.length;
    const names = (l) => l.map(country).join(', ');
    sum.textContent = [free.length && `Podrá entrar: ${names(free)}.`, shut.length && `Se bloqueará: ${names(shut)}.`].filter(Boolean).join(' ') || `Ahora pueden entrar ${num(before.size)}. Marca los que quieras añadir.`;
  }
  function paint() {
    const q = plain(search.value.trim());
    const found = rows.filter((r) => !q || plain(r.name).includes(q));
    swap(list, found.length ? found.map((r) => el('li', {}, el('label', { class: r.key === home && 'off' },
      el('input', { type: 'checkbox', checked: now.has(r.key), disabled: r.key === home && now.has(r.key), 'data-key': r.key, onchange: (e) => { now[e.target.checked ? 'add' : 'delete'](r.key); total(); } }),
      flag(r.key, 'lazy'), el('span', { class: 'name' }, el('span', {}, r.name), r.key === home && el('small', {}, 'Tu país'))))) : el('li', { class: 'empty' }, 'Ningún país se llama así.'));
  }
  const d = sheet('modal', 'Países que pueden entrar', el('h2', {}, 'Países que pueden entrar'),
    el('p', { class: 'muted' }, 'Todos los demás siguen bloqueados. Las IP que bloquees una a una siguen sin entrar, sean de donde sean.'),
    el('form', { class: 'block', onsubmit: async (e) => {
      e.preventDefault();
      go.disabled = true;
      msg.textContent = '';
      const { free, shut } = change();
      try {
        if (free.length) {
          back.push(['POST', '/blocks/undo', (await api('/zones', { method: 'DELETE', body: { kind: 'cc', keys: free } })).undo]);
          for (const k of free) before.add(k);
        }
        if (shut.length) {
          await api('/zones', { method: 'POST', body: { kind: 'cc', keys: shut, duration: 'siempre' } });
          back.push(['DELETE', '/zones', { kind: 'cc', keys: shut }]);
        }
        d.close();
        toast('Guardado. El router lo recogerá en un minuto.', undoing(back, done));
        await done();
      } catch (err) {
        total();
        msg.textContent = err.message;
        go.disabled = false;
        if (back.length) done().catch(toastError);
      }
    } }, search, list, sum, msg, el('div', { class: 'actions' }, go, el('button', { type: 'button', class: 'plain', onclick: () => d.close() }, 'Cancelar'))));
  paint();
  total();
}
