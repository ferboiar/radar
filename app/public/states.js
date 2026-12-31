// Cómo está cada pieza, dicho igual en Estado y en Entradas: [bien | mal | null si no se usa, qué pasa, detalle].
import { ago } from './common.js';

// Los registros que recoge el propio Radar, los del router. Aunque nadie llame, el router da señales cada 5 minutos.
export function logsState(s) {
  const beat = Date.now() - new Date(s.collectorBeat) < 60e3;
  const fresh = !!s.lastLine && Date.now() - new Date(s.lastLine) < 15 * 60e3;
  return [beat && fresh, !beat ? 'El colector no responde' : fresh ? 'Llegan registros' : 'No llegan registros', s.lastLine ? `Último dato ${ago(s.lastLine)}` : 'Aún no ha llegado ninguno'];
}
export function routerState(s) {
  return [s.enforced, s.enforced ? 'Corta a los bloqueados' : 'No confirma los bloqueos', s.router ? `El router avisó ${ago(s.router.at)}` : 'El router aún no ha avisado'];
}
export function filterState(d) {
  if (!d) return [null, 'Sin filtro', 'Aquí todavía no se corta a nadie'];
  if (!d.on) return [null, 'Filtro en pausa', 'Deja pasar a todos'];
  if (d.ok) return [true, 'Corta a los bloqueados', `El filtro respondió ${ago(d.at)}`];
  if (d.fresh && !d.error && !d.problem) return [true, 'Cargando la lista', `El filtro respondió ${ago(d.at)}`];
  return [false, 'No confirma los bloqueos', d.error ?? d.problem ?? (d.at ? `El filtro respondió ${ago(d.at)}` : 'El filtro aún no ha respondido')];
}
export function copiesState(b) {
  if (!b.place) return [null, 'Sin configurar', 'Están en el apartado Backup'];
  if (!b.last) return [null, 'Ninguna todavía', b.plan.on ? 'La primera se hará cuando toque' : 'No hay ninguna programada'];
  if (!b.last.ok) return [false, 'La última ha fallado', b.last.error];
  return [!b.last.warn, b.last.warn ? 'Con un problema' : 'Al día', b.last.warn ?? `Última ${ago(b.last.at)}${b.plan.on ? '' : '. No hay ninguna programada'}`];
}
