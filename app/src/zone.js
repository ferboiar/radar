// La zona horaria con la que se cuentan los días y se escriben las horas. Se elige en Ajustes, Sistema, General;
// mientras no se elija, vale la del proceso (variable TZ). Se aplica en marcha, tanto en la web como en el colector.
const safe = (z) => /^[A-Za-z][\w+\-/]*$/.test(z ?? ''); // va dentro de las consultas
export function validZone(tz) {
  try {
    new Intl.DateTimeFormat('es', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
// La de arranque sigue valiendo para leer registros sin zona: el reloj del router no cambia porque cambie Radar.
export const BASE = safe(own) ? own : 'UTC';
export let ZONE = BASE;
export const usable = (z) => safe(z) && validZone(z);
export function setZone(z) {
  const next = usable(z) ? z : BASE;
  if (next === ZONE) return false;
  process.env.TZ = next; // Node cambia también las fechas de todo el proceso
  ZONE = next;
  console.log(`zona horaria: ${next}`);
  return true;
}
// La web y el colector son procesos distintos: cada uno mira de vez en cuando si se ha cambiado.
export async function followZone(choice, changed) {
  const look = async () => {
    try {
      if (setZone(await choice())) changed?.();
    } catch (e) {
      console.error('zona horaria:', e.message);
    }
  };
  await look();
  setInterval(look, 10e3).unref();
}
