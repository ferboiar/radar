// La clave con la que el router recoge la lista de países y operadores. La pide router/enviar.sh al instalarlo:
//   docker exec radar node src/router-key.js
import './plain-user.js';
import { router, newRouterKey } from './config.js';

// Si hay una nueva sin estrenar vale esa: la anterior se retira en cuanto el router la use.
const { key, next } = router();
console.log(next || key || newRouterKey());
process.exit(0);
