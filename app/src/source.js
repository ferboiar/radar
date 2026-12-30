// Entrada de los registros del router: por la red (syslog TCP o UDP) o leyendo un fichero que otro
// programa va escribiendo. En los tres casos entrega líneas sueltas.
import net from 'node:net';
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';

const MAX_LINE = 8192;
const CHUNK = 1 << 20;

// Quién puede enviar registros: IP o redes. Con la lista vacía, cualquiera.
const plain = (address) => String(address ?? '').replace(/^::ffff:/, '');
export function senderList(items) {
  const list = new net.BlockList();
  for (const item of items) {
    const [ip, prefix = 32] = item.split('/');
    list.addSubnet(ip, +prefix, 'ipv4');
  }
  return (address) => !items.length || list.check(plain(address), 'ipv4');
}
const HTTP = /^(GET|POST|PUT|HEAD|OPTIONS|DELETE|PATCH|CONNECT) /;

export function startSource(cfg, { onLine, onState = () => {}, port, dir, resume = null, every = 1000, allow = [] }) {
  let allowed = senderList(allow);
  let warned = 0;
  // Quién ha enviado algo hace poco, para poder admitirlo o dejarlo fuera desde Ajustes.
  const seen = new Map();
  const note = (address, state) => {
    const ip = plain(address);
    const n = (seen.get(ip)?.state === state ? seen.get(ip).n : 0) + 1;
    seen.delete(ip);
    seen.set(ip, { ip, state, n, last: new Date() });
    if (seen.size > 20) seen.delete(([...seen.values()].find((x) => x.state !== 'ok') ?? seen.values().next().value).ip);
  };
  const reject = (address, state = 'out') => {
    note(address, state);
    const who = plain(address);
    if (Date.now() - warned < 60e3) return;
    warned = Date.now();
    console.log(`registros rechazados de ${who}: ${state === 'out' ? 'no está entre los que pueden enviar' : 'no son registros'}`);
  };
  let stopped = false;
  let retry;
  const again = (fn, e) => {
    if (stopped) return;
    onState({ ok: false, error: e.code === 'EADDRINUSE' ? `El puerto ${port} ya está ocupado.` : e.message });
    retry = setTimeout(fn, 5000);
  };

  if (cfg.mode === 'file') return { ...follow(cfg, { onLine, onState, dir, resume, every }), senders: () => [], admit: () => {} };
  const senders = () => [...seen.values()].reverse();

  if (cfg.proto === 'udp') {
    let sock;
    const open = () => {
      sock = dgram.createSocket('udp4');
      sock.on('message', (m, from) => {
        if (!allowed(from.address)) return reject(from.address);
        note(from.address, 'ok');
        m.toString('utf8').split(/[\n\0]/).forEach((l) => l.length <= MAX_LINE && onLine(l));
      });
      sock.on('error', (e) => {
        sock.close();
        again(open, e);
      });
      sock.bind(port, () => onState({ ok: true, at: `UDP ${sock.address().port}`, port: sock.address().port }));
    };
    open();
    return { senders, admit: (list) => (allowed = senderList(list)), position: () => null, stop: () => new Promise((r) => { stopped = true; clearTimeout(retry); try { sock.close(r); } catch { r(); } }) };
  }

  const socks = new Set();
  let server;
  const tell = () => onState({ ok: true, at: `TCP ${server.address()?.port ?? port}`, port: server.address()?.port, peers: socks.size });
  const open = () => {
    server = net.createServer((sock) => {
      const peer = sock.remoteAddress;
      sock.on('error', (e) => console.error(`${peer}: ${e.message}`));
      if (!allowed(peer)) {
        reject(peer);
        return sock.destroy();
      }
      // Un mismo equipo no puede ocupar todas las conexiones: se suelta la más antigua.
      const same = [...socks].filter((s) => s.remoteAddress === peer);
      if (same.length >= 3) same[0].destroy();
      socks.add(sock);
      tell();
      console.log(`conexión de ${peer}`);
      let buf = '';
      let skipping = false;
      sock.setEncoding('utf8');
      sock.setKeepAlive(true, 30e3);
      note(peer, 'ok');
      sock.on('data', (d) => {
        note(peer, 'ok');
        buf += d;
        const parts = buf.split(/[\n\0]/);
        buf = parts.pop();
        // El resto de una línea demasiado larga se descarta entero, hasta su salto.
        if (skipping && parts.length) {
          parts.shift();
          skipping = false;
        }
        if (buf.length > MAX_LINE) {
          buf = '';
          skipping = true;
        }
        for (const l of parts) {
          if (HTTP.test(l)) {
            reject(peer, 'other');
            return sock.destroy();
          }
          if (l.length <= MAX_LINE) onLine(l);
        }
      });
      sock.on('close', () => {
        socks.delete(sock);
        console.log(`desconexión de ${peer}`);
        if (!stopped) tell();
      });
    });
    server.maxConnections = 8;
    server.on('error', (e) => again(open, e));
    server.listen(port, tell);
  };
  open();
  return {
    senders,
    // Con otra lista, quien ya no esté en ella se corta en el momento.
    admit: (list) => {
      allowed = senderList(list);
      for (const s of socks) if (!allowed(s.remoteAddress)) s.destroy();
    },
    position: () => null,
    stop: () => new Promise((r) => {
      stopped = true;
      clearTimeout(retry);
      server.close(() => r());
      for (const s of socks) s.destroy();
    }),
  };
}

// Sigue un fichero como «tail -F»: aguanta que lo roten, lo vacíen o tarde en aparecer. La primera vez
// empieza por el final: lo antiguo no se importa, porque ya no se sabría a qué día pertenece.
function follow(cfg, { onLine, onState, dir, resume, every }) {
  const file = path.resolve(dir, cfg.file);
  const buf = Buffer.alloc(CHUNK);
  let fd = null;
  let ino = 0;
  let offset = 0;
  let rest = Buffer.alloc(0);
  let first = true;
  const close = () => {
    if (fd != null) fs.closeSync(fd);
    fd = null;
    rest = Buffer.alloc(0);
  };
  function open() {
    // Un enlace no puede sacar la lectura de la carpeta de entrada.
    const real = fs.realpathSync(file);
    if (!real.startsWith(fs.realpathSync(dir) + path.sep)) throw new Error('El fichero está fuera de la carpeta «entrada».');
    // Sin bloquear: una tubería con nombre dejaría parado el colector al abrirla.
    fd = fs.openSync(real, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
    const s = fs.fstatSync(fd);
    if (!s.isFile()) throw new Error('No es un fichero.');
    ino = s.ino;
    const known = first && resume?.file === cfg.file && resume.ino === ino && resume.offset <= s.size;
    offset = known ? resume.offset : first ? s.size : 0;
    first = false;
  }
  function drain() {
    for (let turn = 0; turn < 8; turn++) {
      const n = fs.readSync(fd, buf, 0, CHUNK, offset);
      if (!n) return;
      offset += n;
      let all = Buffer.concat([rest, buf.subarray(0, n)]);
      for (let i; (i = all.indexOf(10)) >= 0; all = all.subarray(i + 1)) if (i <= MAX_LINE) onLine(all.toString('utf8', 0, i));
      rest = all.length > MAX_LINE ? Buffer.alloc(0) : Buffer.from(all);
    }
  }
  function look() {
    try {
      if (fd == null) open();
      drain();
      const s = fs.statSync(file);
      if (s.ino !== ino || s.size < offset) {
        drain();
        close();
        open();
        drain();
      }
      onState({ ok: true, at: cfg.file });
    } catch (e) {
      close();
      // Si aparece más tarde es un fichero nuevo: se leerá entero.
      if (e.code === 'ENOENT') first = false;
      onState({ ok: false, error: e.code === 'ENOENT' ? `No existe ${cfg.file} en la carpeta «entrada».` : e.code === 'EACCES' ? `No hay permiso para leer ${cfg.file}.` : e.message });
    }
  }
  look();
  const timer = setInterval(look, every);
  return {
    position: () => (fd == null ? null : { file: cfg.file, ino, offset: offset - rest.length }),
    stop: async () => {
      clearInterval(timer);
      close();
    },
  };
}
