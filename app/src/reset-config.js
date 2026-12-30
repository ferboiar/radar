// Quita un apartado de las conexiones guardadas en Ajustes. Lo normal es usarlo si Radar no se abre tras cambiar de base de datos:
//   docker exec radar node src/reset-config.js db
// La web y el colector lo aplican solos en unos segundos.
import './plain-user.js';
import { save } from './config.js';

const SECTIONS = {
  db: 'Radar vuelve a la base de datos con la que se instaló.',
  telegram: 'No queda ningún bot de Telegram.',
  source: 'Los registros vuelven a leerse como al principio: por la red, TCP.',
  senders: 'Cualquiera puede enviar registros.',
  crowdsec: 'Pon otra vez la conexión en Ajustes, Sistema, CrowdSec.',
  router: 'El router no recogerá la lista de países hasta que le des una clave nueva desde Ajustes.',
  reputation: 'No quedan claves de AbuseIPDB ni de VirusTotal.',
};
const section = process.argv[2];
if (!Object.hasOwn(SECTIONS, section ?? '')) {
  console.error(`Uso: node src/reset-config.js ${Object.keys(SECTIONS).join('|')}`);
  process.exit(1);
}
save(section, null);
console.log(`Hecho. ${SECTIONS[section]}`);
process.exit(0);
