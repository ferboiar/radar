// Escribe public/avisos.txt: lo que no es de Radar, de quién es y con qué licencia. Hay que repetirlo al cambiar una dependencia:
//   npm ci && npm run avisos
// Los textos salen de cada paquete. El de Lucide va aquí al lado, porque sus iconos están copiados en public/icons.js.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8').replace(/\r/g, '').trim();
const packages = Object.entries(JSON.parse(read('package-lock.json')).packages).filter(([k, v]) => k && !v.dev);

// Algunos no traen fichero de licencia y la ponen al final de su README.
function text(dir) {
  const files = fs.readdirSync(path.join(root, dir));
  const own = files.filter((f) => /^(mit-)?(licen[cs]e|copying|notice)(\.\w+)?$/i.test(f));
  if (own.length) return own.map((f) => read(dir, f)).join('\n\n');
  const readme = files.find((f) => /^readme\.md$/i.test(f));
  const at = readme && read(dir, readme).split(/^#+ *licen[cs]e.*$/im)[1]?.trim();
  if (!at || !/copyright/i.test(at)) throw new Error(`${dir}: no se encuentra su licencia`);
  return at.replaceAll('&lt;', '<').replaceAll('&gt;', '>');
}
const line = '='.repeat(78);
const part = (title, body) => `${line}\n${title}\n${line}\n\n${body}\n`;
const list = (rows) => rows.map(([a, b]) => `- ${a}\n  ${b}`).join('\n');

fs.writeFileSync(path.join(root, 'public/avisos.txt'), [
  `AVISOS DE TERCEROS

Radar es software libre con licencia AGPL-3.0. Su texto está en el fichero LICENSE y, en la web, en /licencia.txt.
Radar lleva o usa trabajo de otras personas, que conserva su propia licencia. Este fichero la reproduce.

1. Lo que va copiado en Radar: tipografías e iconos
2. Paquetes de Node.js que se instalan con Radar
3. Programas aparte, que Radar usa sin incluirlos
4. Lo que lleva la imagen de Docker
5. Datos y servicios de otros
`,
  part('1. LO QUE VA COPIADO EN RADAR', `${list([
    ['Hanken Grotesk, tipografía', 'SIL Open Font License 1.1. https://github.com/marcologous/hanken-grotesk'],
    ['Instrument Sans, tipografía', 'SIL Open Font License 1.1. https://github.com/Instrument/instrument-sans'],
    ['Lucide, iconos', 'ISC; los que vienen de Feather, MIT. https://lucide.dev'],
  ])}`),
  ...[['Hanken Grotesk', read('public/fonts/LICENSE.txt')], ['Instrument Sans', read('public/fonts/LICENSE-instrument.txt')], ['Lucide', read('tools/lucide.txt')]].map(([n, t]) => `--- ${n} ---\n\n${t}\n`),
  part('2. PAQUETES DE NODE.JS', `Radar usa directamente ${Object.keys(JSON.parse(read('package.json')).dependencies).join(', ')}.\nLos demás los necesitan ellos. El mapa del mundo de world-atlas sale de Natural Earth, que es de dominio público.`),
  ...packages.map(([dir, v]) => `--- ${dir.replace(/^.*node_modules\//, '')} ${v.version} (${v.license}) ---\n\n${text(dir)}\n`),
  part('3. PROGRAMAS APARTE', `Se descargan de sus autores al instalar Radar, o ya los tienes. Son programas independientes y cada uno trae su licencia.\n\n${list([
    ['PostgreSQL', 'PostgreSQL License. https://www.postgresql.org'],
    ['CrowdSec y sus reglas', 'MIT. https://github.com/crowdsecurity/crowdsec, https://github.com/crowdsecurity/hub'],
    ['crowdsec-firewall-bouncer', 'MIT. https://github.com/crowdsecurity/cs-firewall-bouncer'],
    ['crowdsec-web-ui, opcional', 'AGPL-3.0. https://github.com/TheDuffman85/crowdsec-web-ui'],
    ['lua-nginx-module, dentro de Nginx Proxy Manager', 'BSD. https://github.com/openresty/lua-nginx-module'],
  ])}`),
  part('4. LO QUE LLEVA LA IMAGEN DE DOCKER', `La imagen de Radar parte de la oficial de Node.js, node:22-alpine, sin cambiarle nada: https://hub.docker.com/_/node. Trae estos\nprogramas, y el código de cada uno está en la dirección que lo acompaña.\n\n${list([
    ['Node.js y npm', 'MIT y Artistic 2.0, con partes de otros. https://github.com/nodejs/node, https://github.com/npm/cli'],
    ['Yarn', 'BSD de 2 cláusulas. https://github.com/yarnpkg/yarn'],
    ['BusyBox', 'GPL-2.0. https://busybox.net/downloads'],
    ['apk-tools y los ficheros base de Alpine Linux', 'GPL-2.0 y MIT. https://gitlab.alpinelinux.org/alpine'],
    ['musl', 'MIT, con partes BSD y GPL-2.0 o posterior. https://musl.libc.org'],
    ['libgcc, libstdc++ y libatomic, de GCC', 'GPL-3.0 o posterior, con la excepción que permite usarlas desde cualquier programa. https://gcc.gnu.org'],
    ['rclone, que lleva las copias de seguridad', 'MIT. https://github.com/rclone/rclone'],
    ['OpenSSL', 'Apache 2.0. https://github.com/openssl/openssl'],
    ['pax-utils (scanelf)', 'GPL-2.0. https://github.com/gentoo/pax-utils'],
    ['zlib', 'Zlib. https://zlib.net'],
    ['Certificados raíz de Mozilla', 'MPL-2.0. https://gitlab.alpinelinux.org/alpine/ca-certificates'],
  ])}\n\nLa receta con la que Alpine construye cada paquete está en https://gitlab.alpinelinux.org/alpine/aports.`),
  part('5. DATOS Y SERVICIOS DE OTROS', `Radar no los reparte: los pide desde tu servidor o tu navegador cuando los usas. Quien los usa eres tú, y valen las condiciones\nde cada uno. Varios solo permiten el uso no comercial.\n\n${list([
    ['DB-IP Lite, ubicación y operador de cada IP', 'Creative Commons Attribution 4.0. «IP Geolocation by DB-IP», https://db-ip.com'],
    ['OpenStreetMap, mapa de calles y búsqueda de direcciones', 'Datos de los colaboradores de OpenStreetMap, con licencia ODbL. https://www.openstreetmap.org/copyright'],
    ['FireHOL, nivel 1', 'Junta listas de varios autores, y cada una es de quien la hace. https://iplists.firehol.org'],
    ['IPsum', 'Unlicense. https://github.com/stamparm/ipsum'],
    ['CINS Army', 'Uso libre, según su página. https://cinsscore.com'],
    ['blocklist.de', 'Gratuita y sin garantías. https://www.blocklist.de'],
    ['Turris Sentinel', 'Creative Commons BY-NC-SA 4.0: solo uso no comercial. «Turris Sentinel data by TurrisTech». https://view.sentinel.turris.cz'],
    ['AbuseIPDB', 'Sus planes gratuitos son solo para uso no comercial. La lista viene de una copia que mantiene otra persona. https://www.abuseipdb.com/legal, https://github.com/borestad/blocklist-abuseipdb'],
    ['Shodan InternetDB', 'Gratis solo para uso no comercial. https://internetdb.shodan.io'],
    ['SANS ISC', 'Creative Commons BY-NC-SA 4.0. Se puede usar para proteger la red de una empresa, no para revender sus datos. https://isc.sans.edu/api/'],
    ['VirusTotal, con tu clave', 'Su API pública no se puede usar en productos o servicios comerciales. https://docs.virustotal.com/reference/public-vs-premium-api'],
    ['Lo demás que consulta la página de cada IP', 'Registros regionales de Internet, RIPEstat, PeeringDB, Tor y otros. Mira las condiciones de cada uno si vas a darle un uso comercial.'],
  ])}`),
  'Los nombres y marcas son de sus dueños. Que aparezcan aquí no significa que apoyen Radar.\n',
].join('\n'));
console.log(`${packages.length} paquetes`);
