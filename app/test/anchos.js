// Cuánto ocupa un texto con la tipografía de Radar (Hanken), en «em»: 1 em son 16 px a tamaño normal.
// Medido en el navegador con la letra de la web. Las letras con acento ocupan lo mismo que sin él.
const WIDTHS = { 180: "'", 232: 'ij', 240: '(),.:;', 244: '!¡', 252: 'I', 254: '{}', 260: ' ', 262: '|', 265: '‘’', 269: 'l', 272: '[]', 299: '`', 325: '·', 327: '-', 339: 'f', 347: '"', 353: 't', 365: '¿', 398: '*',
  413: 'r', 417: '–', 419: '/°', 434: '_', 445: '“”', 464: '»', 471: 's', 472: 'z', 490: 'ªº«', 498: 'L', 516: '?', 517: 'g', 519: 'c', 526: 'vyx', 540: 'ek', 542: 'a', 553: 'Jhnu', 557: 'P', 560: '0123456789$+<=>~€−×',
  563: 'F', 568: 'S', 575: 'o', 583: 'Ebdpq', 586: 'T', 590: 'Z', 604: 'RB', 610: 'Y', 640: 'ß', 644: 'K', 649: 'AX', 656: 'U', 661: 'V', 676: '…', 680: 'DNH', 691: '&', 706: 'C', 732: 'G', 743: '%', 750: 'O', 754: 'w',
  778: 'Q', 833: 'm', 845: 'M', 864: 'æ', 874: '@', 907: 'Æ', 926: 'œ', 964: 'W', 1008: 'Œ', 1058: '—' };
const width = new Map(Object.entries(WIDTHS).flatMap(([w, chars]) => [...chars].map((c) => [c, w / 1000])));
// Un hueco, como {n}, ocupa lo mismo en todos los idiomas.
export const widthOf = (text) => [...text.replace(/\{\w+\}/g, '000').normalize('NFD').replace(/[\u0300-\u036f]/g, '')]
  .reduce((n, c) => n + (width.get(c) ?? (/[\u1100-\u11ff\u2e80-\uffef]/.test(c) ? 1 : 0.65)), 0);
