// Las novedades de una versión, para su publicación en GitHub: de ahí las lee cada Radar (src/releases.js).
//   node tools/notas.mjs 0.33.0
import { CHANGELOG } from '../public/changelog.js';
import { bodyOf } from '../src/releases.js';

const c = CHANGELOG.find((x) => x.v === process.argv[2]);
if (!c) throw new Error(`changelog.js no tiene la ${process.argv[2]}`);
process.stdout.write(bodyOf(c));
