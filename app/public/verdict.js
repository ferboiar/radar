// Resume la reputación de una IP: quién la señala, cuánto pesa y quién no tiene nada contra ella.
const n = new Intl.NumberFormat('es-ES', { useGrouping: 'always' });
const many = (x, one, more) => `${n.format(x)} ${x === 1 ? one : more}`;

// Qué conviene hacer, en una frase. Se dice antes que los datos; quien decide es la persona.
export function advice(d, v, { blocked, tries }) {
  if (blocked) return v.level === 'none' ? 'Está bloqueada, aunque nadie la señala: puedes dejarla así.' : 'Está bloqueada: no tienes que hacer nada.';
  if (d.scanner) return `Es ${d.scanner}, un buscador conocido. Bloquearla es opcional.`;
  if (d.reputation?.abuseipdb?.trusted) return 'AbuseIPDB la tiene entre las direcciones de confianza: mira qué es antes de bloquearla.';
  const names = v.against.filter((x) => v.level !== 'bad' || x.serious).map((x) => x.from);
  const who = names.length ? `${names.length === 1 ? 'la señala' : 'la señalan'} ${names.length > 2 ? `${names[0]} y ${names.length - 1} fuentes más` : names.join(' y ')}` : '';
  if (v.level === 'bad') return `Conviene bloquearla: ${who}.`;
  if (v.level === 'some') return `Hay algún indicio contra ella: ${who}. Míralo antes de decidir.`;
  return tries > 100 ? `Ninguna fuente la señala, pero insiste: ${many(tries, 'intento', 'intentos')}. Puedes bloquearla.` : 'Ninguna fuente la señala. No hace falta bloquearla si no insiste.';
}

export function verdict(d, ip) {
  const r = d.reputation ?? { failed: {} };
  const against = []; // { from, what, serious, href, last }
  const clean = [];
  const check = (known, from, hit) => {
    if (!known) return;
    if (hit) against.push({ from, ...hit });
    else clean.push(from);
  };
  const a = r.abuseipdb;
  check(a, 'AbuseIPDB', a?.score > 0 && {
    figure: `${a.score} %`, what: `de probabilidad de abuso, con ${many(a.reports, 'denuncia', 'denuncias')} de ${many(a.users, 'usuario', 'usuarios')} en 90 días`,
    serious: a.score >= 50, last: a.last, href: `https://www.abuseipdb.com/check/${ip}`,
  });
  const v = r.virustotal;
  const flagged = (v?.malicious ?? 0) + (v?.suspicious ?? 0);
  check(v, 'VirusTotal', flagged > 0 && {
    figure: `${flagged} de ${v.engines}`, what: `antivirus la marcan como ${[v.malicious && 'maliciosa', v.suspicious && 'sospechosa'].filter(Boolean).join(' o ')}${v.by.length ? `: ${v.by.join(', ')}` : ''}`,
    serious: v.malicious >= 2 || flagged >= 3, last: v.last, href: `https://www.virustotal.com/gui/ip-address/${ip}`,
  });
  const s = d.dshield;
  check(s, 'DShield', s?.reports > 0 && {
    figure: n.format(s.reports), what: `${s.reports === 1 ? 'denuncia' : 'denuncias'} de ${many(s.targets, 'equipo atacado', 'equipos atacados')}`,
    serious: s.targets >= 20, last: s.last, href: `https://isc.sans.edu/ipinfo/${ip}`,
  });
  check(Number.isInteger(r.ipsum), 'IPsum', r.ipsum > 0 && {
    figure: n.format(r.ipsum), what: `${r.ipsum === 1 ? 'lista negra' : 'listas negras'} de las más de 30 que reúne`, serious: r.ipsum >= 3, href: 'https://github.com/stamparm/ipsum',
  });
  const SITES = { 'blocklist.de': 'https://www.blocklist.de/en/index.html', 'CINS Army': 'https://cinsscore.com/', GreenSnow: `https://greensnow.co/view/${ip}`, 'Binary Defense': 'https://www.binarydefense.com/', 'Emerging Threats': 'https://rules.emergingthreats.net/' };
  for (const name of r.feeds?.asked ?? []) check(true, name, r.feeds.in.includes(name) && { what: 'En su lista de atacantes de hoy', serious: true, href: SITES[name] });
  // DShield también dice en qué otras listas aparece; de un buscador conocido no dicen nada nuevo.
  if (s?.feeds?.length && !d.scanner) against.push({ from: 'Otras listas', what: s.feeds.join(', '), serious: false, href: `https://isc.sans.edu/ipinfo/${ip}` });
  check(!d.failed?.drop, 'Spamhaus', d.drop && { what: `Recomienda descartar toda su red, ${d.drop.cidr}`, serious: true, href: `https://check.spamhaus.org/results/?query=${ip}` });
  if (d.operator && !d.operator.failed?.drop) check(true, 'Spamhaus (operador)', d.operator.drop && { what: 'Su operador está entre los controlados por delincuentes', serious: true, href: 'https://www.spamhaus.org/drop/' });
  const bad = d.shodan?.tags?.filter((t) => ['compromised', 'malware', 'c2'].includes(t)) ?? [];
  if (bad.length) against.push({ from: 'Shodan', what: bad.includes('c2') ? 'Servidor de control de programas maliciosos' : bad.includes('malware') ? 'Aloja programas maliciosos' : 'Equipo comprometido', serious: true, href: `https://www.shodan.io/host/${ip}` });
  check(!d.failed?.tor, 'Tor', d.tor?.exit && { what: 'Nodo de salida: detrás puede estar cualquiera', serious: false, href: `https://metrics.torproject.org/rs.html#search/${ip}` });
  against.sort((x, y) => y.serious - x.serious);
  return { level: against.some((x) => x.serious) ? 'bad' : against.length ? 'some' : 'none', against, clean };
}
