import { el } from './common.js';

// Los contornos que cruzan el meridiano 180 saltan de +180 a -180 y pintarían una raya de lado a lado.
function unwrap(ring) {
  let shift = 0;
  const out = ring.map(([lon, lat], i) => {
    if (i) {
      const jump = lon - ring[i - 1][0];
      if (jump > 180) shift -= 360;
      else if (jump < -180) shift += 360;
    }
    return [lon + shift, lat];
  });
  return out.some(([lon]) => lon < -180.01) ? out.map(([lon, lat]) => [lon + 360, lat]) : out;
}

const WORLD = [[-55, -180], [76, 187]];
// El mapa no tiene marco ni fondo: el mar es el propio fondo de la página.
export function worldMap(node, { still = false, at = null } = {}) {
  const map = L.map(node, {
    zoomSnap: 0, zoomDelta: 1, wheelPxPerZoomLevel: 90, maxZoom: 9, zoomControl: false, attributionControl: false,
    maxBounds: [[-72, -215], [86, 235]], maxBoundsViscosity: 0.9, scrollWheelZoom: false,
    ...(still && { dragging: false, keyboard: false, doubleClickZoom: false, touchZoom: false, boxZoom: false }),
  });
  let moved = false;
  function home() {
    const narrow = node.clientWidth < 440;
    map.setMinZoom(0);
    const fit = map.getBoundsZoom(WORLD);
    map.setMinZoom(fit);
    if (at) map.setView(at, 3.2, { animate: false });
    // En pantallas estrechas el mundo entero sería una miniatura: se encuadra Europa y el Atlántico.
    else if (narrow) map.setView([36, 14], Math.max(fit, 1.15), { animate: false });
    else map.fitBounds(WORLD, { animate: false });
    moved = false;
  }
  home();
  if (!still) {
    L.control.zoom({ position: 'bottomleft', zoomInTitle: 'Acercar', zoomOutTitle: 'Alejar' }).addTo(map);
    const Home = L.Control.extend({
      onAdd: () => {
        const b = el('button', { type: 'button', class: 'home' }, 'Ver todo');
        L.DomEvent.disableClickPropagation(b);
        b.addEventListener('click', home);
        return b;
      },
    });
    new Home({ position: 'bottomleft' }).addTo(map);
    // La rueda solo hace zoom tras pulsar en el mapa, para no atrapar a quien baja por la página.
    map.on('click', () => map.scrollWheelZoom.enable());
    node.addEventListener('mouseleave', () => map.scrollWheelZoom.disable());
    // Leaflet enfoca el mapa al arrastrarlo: el marco de foco solo es para quien usa el teclado.
    node.addEventListener('pointerdown', () => {
      moved = true;
      node.classList.add('by-pointer');
    }, true);
    node.addEventListener('keydown', () => {
      moved = true;
      node.classList.remove('by-pointer');
    });
  }
  new ResizeObserver(() => {
    map.invalidateSize({ animate: false });
    if (!moved) home();
  }).observe(node);

  map.recolor = () => {}; // hasta que carguen los contornos
  map.createPane('land').style.zIndex = 200;
  // Difumina el corte de la tierra a la izquierda, por debajo de los puntos y la ficha.
  const fade = map.createPane('fade');
  fade.style.zIndex = 250;
  const pin = () => {
    fade.style.height = `${node.clientHeight}px`;
    L.DomUtil.setPosition(fade, map.containerPointToLayerPoint([0, 0]));
  };
  map.on('move zoomend viewreset resize', pin);
  pin();
  fetch('/vendor/atlas/countries-50m.json').then((r) => r.json()).then((w) => {
    const land = topojson.feature(w, w.objects.countries);
    land.features = land.features.filter((f) => f.id !== '010'); // sin la Antártida
    for (const { geometry: g } of land.features) {
      if (g?.type === 'Polygon') g.coordinates = g.coordinates.map(unwrap);
      else if (g?.type === 'MultiPolygon') g.coordinates = g.coordinates.map((poly) => poly.map(unwrap));
    }
    const style = () => {
      const css = getComputedStyle(document.documentElement);
      return { color: css.getPropertyValue('--sea').trim(), weight: 0.8, fillColor: css.getPropertyValue('--land').trim(), fillOpacity: 1 };
    };
    const layer = L.geoJSON(land, {
      pane: 'land', renderer: L.canvas({ pane: 'land', padding: 0.4 }), interactive: false,
      style,
    }).addTo(map);
    map.recolor = () => layer.setStyle(style());
  }).catch((e) => console.error('contornos del mapa:', e.message));
  return map;
}

// Escala logarítmica: conviven IP con 1 intento y con decenas de miles.
export const dotSize = (n) => Math.min(38, 8 + Math.log2(+n + 1) * 2);
// El punto se dibuja al salir en el mapa: de miles de IP, casi todas están dentro de un grupo y no hacen falta.
let Dot = null;
// Con el dedo hace falta más sitio que con el ratón.
const TOUCH = matchMedia('(pointer: coarse), (max-width: 700px)');
export function dotIcon(n, { blocked = false, fresh = false, text = '', spoken = '' } = {}) {
  Dot ??= L.DivIcon.extend({
    createIcon(old) {
      this.options.html = this.options.draw();
      return L.DivIcon.prototype.createIcon.call(this, old);
    },
  });
  const s = Math.max(text ? 24 : 0, dotSize(n));
  const hit = Math.max(TOUCH.matches ? 44 : 26, s);
  const draw = () => el('span', { class: `dot${blocked ? ' blocked' : ''}${fresh ? ' fresh' : ''}`, style: `width:${s}px;height:${s}px` }, text, spoken && el('span', { class: 'sr' }, spoken));
  return new Dot({ className: 'hit', draw, iconSize: [hit, hit] });
}
