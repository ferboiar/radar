// Trayectorias: una línea tenue en parábola une cada punto del mapa con el router, y por ella viajan
// destellos. Van en dos lienzos propios, bajo los puntos: uno quieto con las líneas y otro que se anima.
const STEPS = 28; // tramos de la estela
const TRAIL = 0.38; // parte del recorrido que ocupa
const GAP = 340; // ms entre salidas
const still = matchMedia('(prefers-reduced-motion: reduce)');

const bezier = (a, c, b, t) => {
  const u = 1 - t;
  return [u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]];
};
// Sale despacio y acelera al caer, como un proyectil.
const fall = (p) => (p < 0.5 ? 1.7 * p * p + 0.15 * p : 1 - 1.7 * (1 - p) ** 2 - 0.15 * (1 - p)) * 0.75 + p ** 2.2 * 0.25;

function arcTo(a, h) {
  const [dx, dy] = [h[0] - a[0], h[1] - a[1]];
  const d = Math.hypot(dx, dy);
  // Perpendicular a la línea recta y siempre hacia arriba: es lo que da sensación de altura.
  const side = dx >= 0 ? 1 : -1;
  const lift = Math.min(d * 0.56, 250);
  const c = [(a[0] + h[0]) / 2 + (dy / d) * side * lift, (a[1] + h[1]) / 2 - (dx / d) * side * lift];
  const top = bezier(a, c, h, 0.5)[1];
  if (top < 12) c[1] += (12 - top) * 2; // que no se corte por arriba
  return { c, d };
}

export function trajectories(map, collect) {
  const box = map.getContainer();
  const pane = map.createPane('arcs');
  pane.style.zIndex = 450;
  const [base, fx] = [0, 1].map(() => pane.appendChild(document.createElement('canvas')));
  const [bg, g] = [base.getContext('2d'), fx.getContext('2d')];
  let on = false;
  let home = null;
  let sources = [];
  let arcs = [];
  let shots = [];
  let hits = [];
  let queue = [];
  let color = {};
  let glow = {};
  let frame = 0;
  let next = 0;
  let last = 0;
  let inView = true;
  let paused = false;
  let timer = 0;

  // Los colores del tema, ya resueltos a un formato que entiende el lienzo.
  function paintbox() {
    const probe = box.appendChild(document.createElement('i'));
    const get = (v) => ((probe.style.color = `var(${v})`), getComputedStyle(probe).color);
    color = { shot: get('--signal'), hot: get('--signal-hover'), home: get('--link'), off: get('--muted'), ink: get('--ink') };
    probe.remove();
    glow = Object.fromEntries(['shot', 'home', 'off'].map((k) => {
      const s = document.createElement('canvas');
      s.width = s.height = 64;
      const c = s.getContext('2d');
      c.fillStyle = color[k];
      // Halo por capas: evita calcular desenfoques en cada fotograma.
      for (let r = 32; r > 0; r -= 2) {
        c.globalAlpha = 0.012 + 0.09 * (1 - r / 32) ** 2;
        c.beginPath();
        c.arc(32, 32, r, 0, 7);
        c.fill();
      }
      return [k, s];
    }));
  }

  function layout() {
    const [w, h] = [box.clientWidth, box.clientHeight];
    const dpr = Math.min(devicePixelRatio || 1, 2);
    for (const c of [base, fx]) {
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
        c.width = Math.round(w * dpr);
        c.height = Math.round(h * dpr);
        c.style.cssText = `position:absolute;left:0;top:0;width:${w}px;height:${h}px`;
      }
    }
    L.DomUtil.setPosition(pane, map.containerPointToLayerPoint([0, 0]));
    bg.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    bg.clearRect(0, 0, w, h);
    arcs = [];
    if (!on || !home) return;
    const at = (ll) => {
      const p = map.latLngToContainerPoint(ll);
      return [p.x, p.y];
    };
    const b = at(home);
    const seen = (p) => p[0] > -60 && p[1] > -60 && p[0] < w + 60 && p[1] < h + 60;
    for (const s of sources) {
      const a = at(s.at);
      if (!seen(a) && !seen(b)) continue;
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 14) continue;
      const arc = { ...s, a, b, ...arcTo(a, b) };
      arcs.push(arc);
      const paint = bg.createLinearGradient(...a, ...b);
      paint.addColorStop(0, s.blocked ? color.off : color.shot);
      paint.addColorStop(1, s.blocked ? color.off : color.home);
      bg.strokeStyle = paint;
      bg.globalAlpha = s.blocked ? 0.12 : 0.17 + 0.2 * s.weight;
      bg.lineWidth = 0.8 + 0.5 * s.weight;
      bg.beginPath();
      bg.moveTo(...a);
      bg.quadraticCurveTo(...arc.c, ...b);
      bg.stroke();
    }
    bg.globalAlpha = 1;
  }

  function launch(now, arc, live = false) {
    shots.push({ arc, live, start: now, ms: Math.min(3400, 1300 + arc.d * 2.7), end: arc.blocked ? 0.78 : 1 });
  }
  // Los puntos con más intentos salen más a menudo; los recién llegados, cuanto antes y más brillantes.
  function choose(now) {
    if (queue.length && now >= queue[0].when) {
      const { key } = queue.shift();
      const arc = arcs.find((x) => x.key === key);
      if (arc) return launch(now, arc, true);
    }
    const free = arcs.filter((x) => !shots.some((s) => s.arc.key === x.key));
    let r = Math.random() * free.reduce((s, x) => s + 0.25 + x.weight, 0);
    const arc = free.find((x) => (r -= 0.25 + x.weight) <= 0);
    if (arc) launch(now, arc);
  }

  function drawShot(s, now) {
    const p = (now - s.start) / s.ms;
    const { a, c, b, blocked } = s.arc;
    // La cabeza llega y la estela termina de entrar tras ella.
    const head = Math.min(fall(Math.min(p, 1)), s.end);
    const tail = Math.max(0, fall(Math.min(p, 1)) - TRAIL * Math.min(1, p * 2.2) + Math.max(0, p - 1) * 2.4);
    if (!s.hit && fall(Math.min(p, 1)) >= s.end) {
      s.hit = true;
      hits.push({ key: s.arc.key, end: s.end, at: bezier(a, c, b, s.end), start: now, blocked, live: s.live });
    }
    if (tail >= head) return p < 1;
    const strength = s.live ? 1 : 0.85;
    g.lineCap = 'round';
    let from = bezier(a, c, b, tail);
    for (let i = 1; i <= STEPS; i++) {
      const k = i / STEPS;
      const to = bezier(a, c, b, tail + (head - tail) * k);
      g.beginPath();
      g.moveTo(...from);
      g.lineTo(...to);
      g.strokeStyle = blocked ? color.off : k > 0.8 ? color.hot : color.shot;
      g.globalAlpha = strength * k ** 2;
      g.lineWidth = (s.live ? 3.4 : 2.4) * (0.25 + 0.75 * k);
      g.stroke();
      from = to;
    }
    if (s.hit) return true;
    // Sombra sobre el terreno: recorre la línea recta mientras la cabeza vuela por encima.
    g.globalAlpha = 0.3 * Math.sin(Math.PI * head);
    g.fillStyle = '#000';
    g.beginPath();
    g.ellipse(a[0] + (b[0] - a[0]) * head, a[1] + (b[1] - a[1]) * head, 3.4, 1.6, 0, 0, 7);
    g.fill();
    const size = s.live ? 52 : 36;
    g.globalAlpha = strength;
    g.drawImage(glow[blocked ? 'off' : 'shot'], from[0] - size / 2, from[1] - size / 2, size, size);
    g.fillStyle = color.ink;
    g.beginPath();
    g.arc(from[0], from[1], s.live ? 2.4 : 1.8, 0, 7);
    g.fill();
    return true;
  }
  function drawHit(x, now) {
    const p = (now - x.start) / (x.blocked ? 420 : 900);
    if (p >= 1) return false;
    const out = 1 - (1 - p) ** 3;
    g.strokeStyle = x.blocked ? color.off : color.home;
    // Lo bloqueado se apaga antes de llegar; lo demás abre dos ondas sobre el router.
    for (const lag of x.blocked ? [0] : [0, 0.22]) {
      const r = Math.max(0, out - lag);
      g.globalAlpha = (x.live ? 0.8 : 0.5) * (1 - p) ** 1.4;
      g.lineWidth = 1.6 * (1 - p) + 0.3;
      g.beginPath();
      g.arc(...x.at, 3 + r * (x.blocked ? 7 : x.live ? 36 : 26), 0, 7);
      g.stroke();
    }
    if (!x.blocked) {
      const size = 44 * (1 - p * 0.4);
      g.globalAlpha = 0.7 * (1 - p) ** 2;
      g.drawImage(glow.home, x.at[0] - size / 2, x.at[1] - size / 2, size, size);
    }
    return true;
  }

  const active = () => on && home && inView && !document.hidden && !still.matches && !paused;
  function tick(now) {
    frame = 0;
    if (!active()) return;
    // Tras una pausa larga se sigue donde estaba, sin saltos.
    if (last && now - last > 300) {
      const skip = now - last;
      for (const x of [...shots, ...hits]) x.start += skip;
      for (const x of queue) x.when += skip;
      next += skip;
    }
    last = now;
    if (now >= next && arcs.length && shots.length < (box.clientWidth < 500 ? 7 : 14)) {
      choose(now);
      next = now + GAP * (0.5 + Math.random());
    }
    draw(now);
    frame = requestAnimationFrame(tick);
  }
  function draw(now) {
    g.globalAlpha = 1;
    g.clearRect(0, 0, box.clientWidth, box.clientHeight);
    shots = shots.filter((s) => drawShot(s, now));
    hits = hits.filter((x) => drawHit(x, now));
    g.globalAlpha = 1;
  }
  // En pausa la imagen se queda quieta, también al mover el mapa. Si no quedaba ninguna en vuelo (al hacer zoom los
  // puntos se agrupan de otra forma), se colocan unas cuantas a medio camino.
  function freeze() {
    if (!on || !home || still.matches) return g.clearRect(0, 0, box.clientWidth, box.clientHeight);
    last ||= performance.now();
    if (!shots.length) {
      for (const arc of [...arcs].sort((x, y) => y.weight - x.weight).slice(0, 7)) {
        launch(last, arc);
        shots.at(-1).start -= shots.at(-1).ms * (0.35 + 0.45 * Math.random());
      }
    }
    draw(last);
  }
  // Las que ya vuelan siguen por el recorrido nuevo, si aún existe.
  function follow() {
    const now = new Map(arcs.map((x) => [x.key, x]));
    shots = shots.map((s) => ({ ...s, arc: now.get(s.arc.key) })).filter((s) => s.arc);
    hits = hits.filter((x) => now.has(x.key)).map((x) => { const { a, c, b } = now.get(x.key); return { ...x, at: bezier(a, c, b, x.end) }; });
  }
  function run() {
    if (active()) frame ||= requestAnimationFrame(tick);
    else if (paused) freeze();
    else g.clearRect(0, 0, fx.width, fx.height);
  }
  function clear() {
    shots = [];
    hits = [];
  }
  function refresh() {
    paintbox();
    sources = on ? collect() : [];
    layout();
    // Lo recién llegado se reparte hasta el refresco siguiente.
    const now = performance.now();
    queue = sources.filter((s) => s.fresh && !s.blocked).slice(0, 30).map((s) => ({ key: s.key, when: now + Math.random() * 14e3 })).sort((x, y) => x.when - y.when);
    follow();
    run();
  }

  // Al hacer zoom los puntos se mueven y se agrupan: se oculta y vuelve cuando han terminado.
  map.on('zoomstart', () => {
    pane.style.opacity = 0;
    clearTimeout(timer);
    if (!paused) clear();
  });
  map.on('zoomend', () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      refresh();
      pane.style.opacity = 1;
    }, 330);
  });
  map.on('move resize', () => {
    if (pane.style.opacity === '0') return;
    if (!paused) clear();
    layout();
    if (!paused) return;
    follow();
    freeze();
  });
  new IntersectionObserver(([e]) => {
    inView = e.isIntersecting;
    run();
  }).observe(box);
  document.addEventListener('visibilitychange', run);
  still.addEventListener('change', run);

  return {
    refresh,
    // Se queda tal como está y sigue desde ahí.
    pause(value) {
      paused = value;
      run();
    },
    set(value, place = home) {
      on = value;
      home = place;
      if (!on) clear();
      refresh();
    },
  };
}
