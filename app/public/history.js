// Historial de bloqueos contado como lo que pasó: una acción por línea, con lo que abarcó dentro. Sin página, para poder probarlo.
import { RULES, ruleName } from './rules.js';

const KIND = { país: 'cc', operador: 'asn', lista: 'list' };
// «país:RU», «operador:3352», «lista:CINS Army», «varios:210 países» o una IP. items: cuáles eran, si se guardó.
export function parse(a) {
  const at = a.target.indexOf(':');
  const [head, rest] = at < 0 ? ['', a.target] : [a.target.slice(0, at), a.target.slice(at + 1)];
  if (head === 'varios') {
    const kind = /países/.test(rest) ? 'cc' : /operadores/.test(rest) ? 'asn' : 'ip';
    return { kind, n: parseInt(rest, 10), keys: a.items ?? null };
  }
  return KIND[head] ? { kind: KIND[head], n: 1, keys: [rest] } : { kind: 'ip', n: 1, keys: [a.target] };
}
// Lo que se hizo de una vez llega en varias filas seguidas. El bloqueo automático pasa muchas veces al día: se junta por día.
const TOGETHER = 30e3;
export const UNDONE = 'Desbloqueo deshecho';
export function group(rows, dayOf) {
  const days = [];
  for (const a of rows) {
    const p = parse(a);
    const auto = a.actor === 'automático';
    const day = dayOf(a.ts);
    if (days.at(-1)?.day !== day) days.push({ day, entries: [] });
    const { entries } = days.at(-1);
    const undone = a.reason === UNDONE; // a cada uno le quedaba un tiempo distinto, y es una sola acción
    const same = (e) => e.auto === auto && e.action === a.action && e.kind === p.kind && e.undone === undone && (undone || e.duration === (a.duration ?? null));
    const own = ['caducar', 'proteger'].includes(a.action); // lo de «Nunca bloquear» dice cada vez una cosa
    const e = own ? null : auto ? entries.find(same) : same(entries.at(-1) ?? {}) && new Date(entries.at(-1).first) - new Date(a.ts) < TOGETHER ? entries.at(-1) : null;
    const part = { ...a, keys: p.keys };
    if (e) {
      e.n += p.n;
      if (e.duration !== (a.duration ?? null)) e.duration = null;
      e.first = a.ts;
      e.keys = e.keys && p.keys && [...e.keys, ...p.keys];
      e.parts.push(part);
    } else entries.push({ auto, undone, action: a.action, kind: p.kind, duration: a.duration ?? null, n: p.n, keys: p.keys, last: a.ts, first: a.ts, parts: [part] });
  }
  return days;
}

// Cómo se llama cada cosa que se apunta: en la página de una IP y, con el nombre de lo afectado, en el historial.
export const ACTIONS = { bloquear: 'Bloqueo', desbloquear: 'Desbloqueo', caducar: 'Ya se puede bloquear', proteger: 'Cambio de IP protegida' };
export const titleOf = (action, what) => ({ caducar: `${what} ya se puede bloquear`, proteger: `${what} ha cambiado de IP` })[action] ?? `${ACTIONS[action]} de ${what}`;

// Los motivos del bloqueo automático guardan el nombre interno de la regla; aquí se dicen como en Detecciones.
const short = new Map(Object.keys(RULES).map((k) => [k.split('/').pop(), k]));
const low = (s) => s[0].toLowerCase() + s.slice(1);
const AUTO = /^Automático(, \d+\.ª vez)?: (.+) \(([^()]+)\)$/;
export const rules = (reason) => AUTO.exec(reason ?? '')?.[3].split(', ').map((n) => ruleName(short.get(n) ?? n)) ?? [];
export const again = (reason) => AUTO.exec(reason ?? '')?.[1] ?? ''; // «, 2.ª vez»
export function reasonText(reason) {
  const m = AUTO.exec(reason ?? '');
  return m ? `Automático${m[1] ?? ''}, ${m[2]}: ${rules(reason).map(low).join(' y ')}` : reason ?? '';
}
