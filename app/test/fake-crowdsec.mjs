// CrowdSec simulado para ver la interfaz en local: guarda los bloqueos en memoria y no afecta al router.
import http from 'node:http';
const FROM = [{ meta: [{ key: 'datasource_path', value: '/logs/router.log' }] }]; // lo detecta en la entrada del router
let alerts = [];
http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c)).on('end', () => {
    const url = new URL(req.url, 'http://x');
    const send = (j) => res.setHeader('content-type', 'application/json').end(JSON.stringify(j));
    if (url.pathname === '/metrics') return res.end('process_start_time_seconds 1.7984e+09\ncs_filesource_hits_total{source="/logs/router.log"} 43436\ncs_filesource_hits_total{source="/entradas/nginx-pm/fallback_http_access.log"} 12\ncs_parser_hits_ko_total{source="/entradas/nginx-pm/fallback_http_access.log"} 1\n');
    if (url.pathname.endsWith('/login')) return send({ token: 'x', expire: new Date(Date.now() + 36e5) });
    if (url.pathname.endsWith('/decisions')) {
      const n = alerts.length;
      alerts = alerts.filter((a) => a.source.value !== url.searchParams.get('value'));
      return send({ nbDeleted: String(n - alerts.length) });
    }
    if (req.method === 'POST') {
      for (const a of JSON.parse(raw)) {
        const [h] = a.decisions[0].duration.split('h');
        alerts.push({ ...a, id: Date.now(), created_at: a.start_at, decisions: [{ ...a.decisions[0], duration: `${h - 1}h59m58s` }] });
      }
      return send(['1']);
    }
    if (url.searchParams.has('ip')) return send([['crowdsecurity/iptables-scan-multi_ports', 16], ['radar/puerto-sensible', 1]].map(([scenario, n], id) => ({ id, scenario, events_count: n, simulated: true, created_at: new Date(), events: FROM, source: {} })));
    if (url.searchParams.has('since')) return send([1, 2, 3, 4, 5, 6].flatMap((n) => Array.from({ length: n }, (_, id) => ({ id, scenario: 'radar/escaneo-lento', events_count: 9, simulated: true, created_at: new Date(Date.now() - 6e4), events: FROM, source: { value: `203.0.113.${n}` } }))));
    send(alerts);
  });
}).listen(8121, '127.0.0.1');