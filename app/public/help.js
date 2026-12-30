// Ayudas largas: un botón «?» junto a lo que explican abre una ventana, con un esquema cuando ayuda.
import { el, sheet, icon, closeButton } from './common.js';

// Esquema de izquierda a derecha (de arriba abajo en el móvil). Cada paso: título, detalle y, si toca, color: «ok» o «cut».
const flow = (label, ...steps) => el('ol', { class: 'flow', 'aria-label': label }, steps.map(([title, text, kind]) => el('li', { class: kind }, el('b', {}, title), text && el('small', {}, text))));
const p = (...t) => el('p', {}, ...t);
const h = (t) => el('h3', {}, t);
const code = (t) => el('code', {}, t);

const TOPICS = {
  cifrado: ['Cifrado de la conexión', () => [
    p('Protege lo que viaja por la red entre Radar y PostgreSQL. No cifra lo que hay guardado en el disco: eso es otra cosa (TDE, o una carpeta cifrada en el NAS) y se hace en el propio servidor.'),
    flow('Qué protege el cifrado', ['Radar', 'Consulta y guarda'], ['La red', 'Aquí actúa el cifrado', 'ok'], ['PostgreSQL', 'Recibe'], ['Disco', 'Sin cambios']),
    h('Sin cifrar'), p('Los datos y la consulta viajan tal cual. Es lo normal si los dos están en el mismo equipo, porque no salen de él.'),
    h('Cifrada'), p('Nadie puede leerlos por el camino, pero Radar no comprueba quién está al otro lado: alguien dentro de tu red podría hacerse pasar por el servidor.'),
    h('Cifrada y verificada'), p('Además comprueba el certificado del servidor: que lo firme una autoridad de confianza y que sea del nombre que has escrito arriba. Es lo adecuado si la base de datos está en otro sitio.'),
    h('Dónde se configura'), p('El certificado y su clave se ponen en PostgreSQL, no aquí: ', code('ssl = on'), ', ', code('ssl_cert_file'), ' y ', code('ssl_key_file'), ' en ', code('postgresql.conf'), '. Si lo has firmado tú, pega en Radar el certificado de tu autoridad; aparece un cuadro para ello al elegir «Cifrada y verificada».'),
  ]],
  simulacion: ['Qué es «Simulación»', () => [
    p('CrowdSec detecta y lo anota, pero no bloquea por su cuenta. Es a propósito: quien decide los bloqueos es Radar.'),
    flow('De una detección a un bloqueo', ['CrowdSec detecta', 'Lo anota como simulación'], ['Radar decide', 'Según el bloqueo automático, o porque tú lo pides'], ['Bloqueo real', 'El router y el filtro cortan', 'cut']),
    p('Así puedes activar, ajustar o parar el bloqueo desde Radar al momento, respetando lo que nunca se debe bloquear y sin reiniciar CrowdSec.'),
    p('En la consola de CrowdSec verás lo mismo: las detecciones salen como simuladas y los bloqueos que hace Radar, como reales. No tienes que cambiar nada.'),
  ]],
  entradas: ['Entradas, registros y bloqueos', () => [
    p('Una entrada es cada sitio por el que Internet llega a tu red. De cada una, Radar necesita saber dos cosas: quién llama y cómo cortarle.'),
    flow('Lo que pasa en una entrada', ['Entrada', 'Un router, un proxy inverso…'], ['Registros', 'Anotan quién llama'], ['CrowdSec', 'Detecta a quien ataca'], ['Bloqueo', 'Se corta en la misma entrada', 'cut']),
    h('Registros'), p('El router los envía a Radar por la red. Un proxy inverso los escribe en ficheros que CrowdSec lee.'),
    h('Bloqueos'), p('En el router corta su cortafuegos. En Nginx Proxy Manager corta un filtro que se instala dentro de él. Los dos usan la misma lista: una IP bloqueada lo está en todas las entradas que tengan con qué cortar.'),
  ]],
  temprano: ['Cortar antes del cifrado', () => [
    p('Cambia el momento en que se corta a una IP bloqueada. En los dos casos, nunca llega a tus sitios.'),
    h('Apagado, lo normal'),
    flow('Sin cortar antes', ['Conecta'], ['Negocia el cifrado', 'Puede ver el certificado'], ['Se le corta', '', 'cut']),
    p('No cambia ningún puerto y se instala sin parar el proxy.'),
    h('Encendido'),
    flow('Cortando antes', ['Conecta'], ['Se le corta', 'No ve nada', 'cut']),
    p('Tampoco ve el certificado, que lleva los nombres de tus sitios. A cambio, el filtro ocupa el puerto de entrada y el proxy pasa a otro interno, así que hay que recrear su contenedor.'),
  ]],
};
export function help(topic) {
  const [title, body] = TOPICS[topic];
  const d = sheet('modal wide', title, el('h2', {}, title), closeButton(() => d.close()), el('div', { class: 'help-text' }, body()));
}
export const helpButton = (topic) => el('button', { type: 'button', class: 'help', 'aria-label': `Ayuda: ${TOPICS[topic][0]}`, title: TOPICS[topic][0], onclick: (e) => { e.preventDefault(); help(topic); } }, icon('circle-question-mark'));
for (const n of document.querySelectorAll('[data-help]')) n.append(' ', helpButton(n.dataset.help));
