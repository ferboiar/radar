// El filtro de Nginx Proxy Manager, en los bloqueos de su entrada: qué falta para que corte y cómo se instala.
import { saved, isDirty } from './dirty.js';
import { $, el, api, plural, ago, swap, toast, toastError } from './common.js';

let G = null;
const form = $('#gate-form');
const link = (hash, text) => el('a', { href: `#${hash}` }, text);

// Cada comprobación: si está bien, su nombre y qué pasa o qué hay que hacer.
function checks({ config, door, folder, proxies, auto }) {
  const read = proxies.reduce((n, p) => n + (p.lines ?? 0), 0);
  const unknown = proxies.some((p) => p.lines == null);
  const open = proxies.filter((p) => !p.guard);
  return [
    [!!proxies.length && (unknown || read > 0), 'CrowdSec lee los registros del proxy',
      !proxies.length ? 'No hay ninguna entrada con Nginx Proxy Manager.'
        : unknown ? 'CrowdSec no dice cuántas líneas ha leído.'
          : read ? `${plural(read, 'línea leída', 'líneas leídas')} desde que arrancó CrowdSec.` : 'Aún no ha leído ninguna línea. Es normal si nadie ha visitado tus sitios desde que arrancó.'],
    [!!door, 'Radar puede dejarle la lista', door ? ['La carpeta compartida ', folder && el('span', { title: folder }, `(${folder.split('/').pop()}/) `), 'está conectada.'] : 'Falta la carpeta compartida: sigue los pasos de la instalación.'],
    [!!door?.ok, 'El proxy aplica la lista',
      !door ? 'Se comprobará cuando esté instalada.'
        : door.error ? `La lista no se puede actualizar: ${door.error}`
          : !door.at ? 'El proxy aún no ha respondido. Mientras tanto no corta nada.'
            : !door.fresh ? `El proxy no responde desde ${ago(door.at)}.`
              : door.problem ? `No puede usar la lista nueva (${door.problem}) y sigue con la anterior.`
                : !door.ok ? 'Está cargando la lista nueva.'
                  : !config.on ? 'En pausa: la lista está vacía y no corta a nadie.'
                    : `${plural(door.count, 'tramo de direcciones bloqueado', 'tramos de direcciones bloqueados')} y ${plural(door.cuts, 'conexión cortada', 'conexiones cortadas')} desde que arrancó.`],
    [!!proxies.length && !open.length, 'Cuenta para el bloqueo automático',
      open.length ? `Activa «Usarla en el bloqueo automático», arriba${door?.ok ? ': el filtro ya funciona' : ', cuando el filtro funcione'}.` : 'Lo que CrowdSec detecte aquí puede bloquear a quien ataca.'],
    [auto, 'Bloqueo automático', auto ? 'Radar bloquea solo a quien CrowdSec detecta.' : ['Desactivado: solo se corta a quien bloquees a mano. ', link('bloqueo', 'Ir a Bloqueo automático')]],
  ];
}
const code = (text) => el('pre', { class: 'log', tabindex: 0 }, text);
function steps({ config: c, files }) {
  if (!c.folder) return [el('p', {}, 'Guarda antes la carpeta de configuración de tu proxy: con ella se preparan las órdenes.')];
  const n = c.folder;
  return [
    el('p', {}, 'Para la imagen jlesage/nginx-proxy-manager. Las órdenes se ejecutan en el servidor, por este orden.'),
    el('ol', { class: 'steps' },
      el('li', {}, 'Copia de seguridad:', code(`cp -a ${n}/nginx ${n}/nginx.antes && cp -p ${n}/database.sqlite ${n}/database.sqlite.antes`)),
      el('li', {}, 'Carpetas compartidas:', code(`mkdir -p ${n}/nginx/custom/radar/lista ${n}/nginx/custom/radar/estado\nchmod 777 ${n}/nginx/custom/radar/lista`)),
      el('li', {}, 'En el .env de Radar, añade esta línea y recrea la web:', code(`RADAR_GATE_DIR=${n}/nginx/custom/radar`), code('docker compose up -d --no-deps radar')),
      el('li', {}, 'Copia los ficheros del filtro:', code(files.map((f) => `docker exec radar node src/gate-files.js ${f} > /tmp/${f} && mv /tmp/${f} ${n}/nginx/custom/${f}`).join('\n'))),
      c.early
        ? el('li', {}, 'Justo después, recrea el contenedor del proxy con esta variable:', code(`NPM_HTTPS_PORT=${c.inner}`))
        : el('li', {}, 'Comprueba que nginx la acepta y recárgalo. No se reinicia ni se corta ninguna visita:', code(`docker exec -u app ${c.container} nginx -t && docker exec -u app ${c.container} nginx -s reload`)),
      el('li', {}, 'Comprueba que tus sitios abren desde fuera.')),
    el('p', {}, 'Para deshacerlo:'),
    c.early ? code(`rm ${n}/nginx/custom/http_top.conf ${n}/nginx/custom/stream.conf\n# y recrea el proxy con NPM_HTTPS_PORT=${c.port}`)
      : code(`rm ${n}/nginx/custom/http_top.conf && docker exec -u app ${c.container} nginx -s reload`),
    el('p', { class: 'muted' }, 'Los certificados siguen en su carpeta y se renuevan igual: el filtro no los toca.'),
  ];
}
// Con lo que hay ahora en el formulario, esté guardado o no.
function earlySteps() {
  const on = form.elements.early.checked;
  $('#gate-ports').hidden = $('#early-help').hidden = !on;
  if (!on || !G) return;
  const [n, c, port, inner] = ['folder', 'container', 'port', 'inner'].map((k) => form.elements[k].value.trim());
  const pending = !G.config.early || isDirty(form);
  const files = ['radar-puerta.lua', 'http_top.conf', 'stream.conf'];
  swap($('#early-steps'),
    el('ol', { class: 'steps' },
      el('li', { class: pending ? '' : 'ok' }, pending ? 'Guarda el filtro con esta opción, para que Radar prepare los ficheros con tus puertos.' : 'Los ficheros ya están preparados con tus puertos.'),
      el('li', {}, 'En el servidor, cópialos. Se añade stream.conf, que ocupa el puerto de entrada y corta antes de que empiece el cifrado:', n ? code(files.map((f) => `docker exec radar node src/gate-files.js ${f} > /tmp/${f} && mv /tmp/${f} ${n}/nginx/custom/${f}`).join('\n')) : el('p', {}, 'Escribe antes la carpeta de configuración del proxy.')),
      el('li', {}, `En el compose.yml de ${c || 'tu proxy'} (o en las variables de entorno del contenedor), añade esta variable. Pasa el HTTPS de tus sitios al puerto interno:`, code(`environment:\n  NPM_HTTPS_PORT: "${inner}"`)),
      el('li', {}, 'Justo después, recrea ese contenedor. Tus sitios no responden durante unos segundos:', code(`docker compose up -d --force-recreate ${c}`)),
      el('li', {}, 'Comprueba que tus sitios abren desde fuera, por ejemplo con el móvil sin wifi.')),
    el('p', {}, `No cambies el router ni lo publicado en Docker: siguen apuntando al ${port}.`),
    el('p', { class: 'muted' }, 'Al cambiar de puerto, el proxy reescribe la configuración de cada sitio a partir de su panel: lo que hayas editado a mano en sus ficheros proxy_host se pierde. Lo escrito en «Advanced» se conserva.'));
}
function paint() {
  const { config } = G;
  swap($('#gate-checks'), checks(G).map(([ok, name, text]) => el('li', { class: ok ? 'done' : 'todo' }, el('div', {},
    el('b', {}, name, el('span', { class: 'sr' }, ok ? ': correcto' : ': pendiente')), el('small', {}, text)))));
  swap($('#gate-steps'), steps(G));
  if (isDirty(form)) return earlySteps(); // lo que se está cambiando no se pisa
  form.elements.on.checked = config.on;
  form.elements.early.checked = config.early;
  for (const k of ['folder', 'container', 'port', 'inner']) if (document.activeElement !== form.elements[k]) form.elements[k].value = config[k];
  saved(form);
  earlySteps();
}
async function load() {
  G = await api('/gate');
  paint();
}
form.addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = new FormData(form);
  const go = $('button.primary', form);
  const was = G?.config;
  $('#gate-error').textContent = '';
  for (const i of form.querySelectorAll('[aria-invalid]')) i.removeAttribute('aria-invalid');
  go.disabled = true;
  try {
    const j = await api('/settings/gate', { method: 'PUT', body: { on: f.has('on'), early: f.has('early'), folder: f.get('folder').trim(), container: f.get('container').trim(), port: +f.get('port'), inner: +f.get('inner') } });
    const moved = G?.door && was && (was.early !== j.early || (j.early && (was.port !== j.port || was.inner !== j.inner)));
    toast(moved ? 'Guardado. Para que valga hay que repetir los pasos de la instalación.' : j.on ? 'Filtro guardado.' : 'Filtro en pausa: no corta a nadie.');
    document.activeElement?.blur();
    saved(form);
    await load();
  } catch (e) {
    $('#gate-error').textContent = e.message;
    form.elements[e.field]?.setAttribute('aria-invalid', 'true');
    form.elements[e.field]?.focus();
  } finally {
    go.disabled = false;
  }
});
form.addEventListener('input', earlySteps);
form.elements.early.addEventListener('change', (e) => ($('#early-help').open = e.target.checked));
let timer = null;
// Mientras se mira, se actualiza sola: así se ve cómo cada paso se da por hecho.
export const gatePanel = () => {
  clearInterval(timer);
  timer = setInterval(() => {
    if (!form.offsetParent) return clearInterval(timer);
    if (!document.hidden && !form.contains(document.activeElement)) load().catch(() => {});
  }, 10e3);
  return load().catch(toastError);
};
