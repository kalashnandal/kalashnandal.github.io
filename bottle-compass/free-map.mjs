const TILE_SIZE = 256;
const MAX_LATITUDE = 85.05112878;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const wrap = (value, size) => ((value % size) + size) % size;

/** Web Mercator world-pixel coordinates, with poles clamped to the tile limit. */
export function project({ lat, lng }, zoom) {
  if (![lat, lng, zoom].every(Number.isFinite)) throw new TypeError('Finite map coordinates and zoom are required.');
  const size = TILE_SIZE * 2 ** zoom;
  const sine = Math.sin(clamp(lat, -MAX_LATITUDE, MAX_LATITUDE) * Math.PI / 180);
  return { x: (lng + 180) / 360 * size, y: (.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * size };
}

/** Inverse projection. Longitude wraps at the date line; latitude never crosses a pole. */
export function unproject({ x, y }, zoom) {
  if (![x, y, zoom].every(Number.isFinite)) throw new TypeError('Finite map pixels and zoom are required.');
  const size = TILE_SIZE * 2 ** zoom;
  const n = Math.PI - 2 * Math.PI * clamp(y, 0, size) / size;
  return { lat: Math.atan(Math.sinh(n)) * 180 / Math.PI, lng: wrap(x / size * 360, 360) - 180 };
}

function validPoint(point) {
  return point && Number.isFinite(point.lat) && Number.isFinite(point.lng) && Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180;
}
const difference = (value, size) => wrap(value + size / 2, size) - size / 2;

const STREETS = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 900" preserveAspectRatio="xMidYMid slice"><defs><pattern id="bc-blocks" width="270" height="235" patternUnits="userSpaceOnUse"><rect width="270" height="235" fill="#dedecf"/><rect x="26" y="24" width="96" height="72" rx="8" fill="#c5cfb4"/><rect x="145" y="24" width="99" height="72" rx="8" fill="#d2d1bf"/><rect x="26" y="122" width="218" height="82" rx="8" fill="#cccdbd"/><path d="M0 110h270M135 0v110M0 223h270M12 0v235M258 0v235" fill="none" stroke="#f4f0df" stroke-width="13"/><path d="M0 110h270M135 0v110M0 223h270" fill="none" stroke="#d8d2bd" stroke-width="1"/></pattern></defs><rect width="1200" height="900" fill="url(#bc-blocks)"/><path d="M-100 840 1330-40" stroke="#c0c8ad" stroke-width="92"/><path d="M-100 840 1330-40" stroke="#f4f0df" stroke-width="65"/><path d="M-100 840 1330-40" stroke="#d5cbb3" stroke-width="2" stroke-dasharray="12 12"/><path d="M-50 340c360-145 650 300 1300 80" fill="none" stroke="#f7f2e2" stroke-width="29"/><g fill="#b4bea0"><circle cx="410" cy="440" r="24"/><circle cx="450" cy="460" r="18"/><circle cx="375" cy="467" r="16"/><circle cx="890" cy="180" r="21"/><circle cx="920" cy="195" r="16"/></g></svg>`;

/** Small, dependency-free map. Live tiles are requested only for the visible viewport. */
export function createStoreMap(container, { onSelect = () => {}, onCenterChange = () => {} } = {}) {
  const doc = container.ownerDocument || document;
  const win = doc.defaultView || window;
  const node = (tag, className) => {
    const result = doc.createElement(tag);
    result.className = className;
    return result;
  };
  const viewport = node('div', 'bc-map-viewport');
  const background = node('div', 'bc-map-backdrop');
  background.innerHTML = STREETS;
  const tiles = node('div', 'bc-map-tiles');
  const markers = node('div', 'bc-map-markers');
  const line = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  line.setAttribute('class', 'bc-map-line');
  line.setAttribute('aria-hidden', 'true');
  const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
  line.append(path);
  const notice = node('div', 'bc-map-notice');
  notice.setAttribute('role', 'status');
  const attribution = node('div', 'bc-map-attribution');
  viewport.append(background, tiles, line, markers, notice, attribution);
  container.replaceChildren(viewport);
  const original = { role: container.getAttribute('role'), label: container.getAttribute('aria-label'), tab: container.getAttribute('tabindex') };
  container.classList.add('bc-map');
  container.setAttribute('role', 'group');
  container.setAttribute('aria-label', 'Store map. Drag to pan. Arrow keys move the map, plus and minus zoom, and Home returns to your location.');
  container.tabIndex = 0;

  let center = { lat: 28.6304, lng: 77.2177 };
  let zoom = 15;
  let origin = null;
  let stores = [];
  let selectedId = null;
  let demo = true;
  let initialized = false;
  let destroyed = false;
  let drag = null;
  let frame = null;
  const failedTiles = new Set();
  const tileNodes = new Map();
  const markerNodes = new Map();
  const listeners = [];
  const user = node('div', 'bc-map-user map-user-marker');
  user.setAttribute('aria-label', 'Your location');
  const listen = (target, event, handler, options) => {
    target.addEventListener(event, handler, options);
    listeners.push(() => target.removeEventListener(event, handler, options));
  };
  const dimensions = () => ({ width: container.clientWidth || 390, height: container.clientHeight || 700 });
  const offline = () => win.navigator?.onLine === false;
  function clearTiles() {
    tileNodes.forEach((image) => { image.onload = null; image.onerror = null; image.remove(); });
    tileNodes.clear();
    failedTiles.clear();
  }
  function setNotice() {
    notice.textContent = demo ? 'ILLUSTRATIVE MAP · FICTIONAL STORES' : offline() ? 'OFFLINE · STREET ILLUSTRATION' : failedTiles.size ? 'STREET TILES UNAVAILABLE · ILLUSTRATIVE BACKDROP' : '';
    notice.hidden = !notice.textContent;
  }
  function position(point, width, height) {
    const pixel = project(point, zoom);
    const middle = project(center, zoom);
    const size = TILE_SIZE * 2 ** zoom;
    return { x: width / 2 + difference(pixel.x - middle.x, size), y: height / 2 + pixel.y - middle.y };
  }
  function drawTiles(width, height) {
    if (demo || offline()) { tiles.hidden = true; return; }
    tiles.hidden = false;
    const pixel = project(center, zoom);
    const n = 2 ** zoom;
    const visible = new Set();
    const minX = Math.floor((pixel.x - width / 2) / TILE_SIZE);
    const maxX = Math.floor((pixel.x + width / 2) / TILE_SIZE);
    const minY = Math.max(0, Math.floor((pixel.y - height / 2) / TILE_SIZE));
    const maxY = Math.min(n - 1, Math.floor((pixel.y + height / 2) / TILE_SIZE));
    for (let y = minY; y <= maxY; y++) for (let x = minX; x <= maxX; x++) {
      const id = `${zoom}/${x}/${y}`;
      visible.add(id);
      let image = tileNodes.get(id);
      if (!image) {
        image = doc.createElement('img');
        image.alt = ''; image.width = TILE_SIZE; image.height = TILE_SIZE;
        image.draggable = false; image.decoding = 'async';
        image.referrerPolicy = 'strict-origin-when-cross-origin';
        image.onload = () => { image.style.visibility = ''; failedTiles.delete(id); setNotice(); };
        image.onerror = () => { image.style.visibility = 'hidden'; failedTiles.add(id); setNotice(); };
        image.src = `https://tile.openstreetmap.org/${zoom}/${wrap(x, n)}/${y}.png`;
        tiles.append(image); tileNodes.set(id, image);
      }
      image.style.left = `${x * TILE_SIZE - pixel.x + width / 2}px`;
      image.style.top = `${y * TILE_SIZE - pixel.y + height / 2}px`;
    }
    for (const [id, image] of tileNodes) if (!visible.has(id)) {
      image.onload = null; image.onerror = null; image.remove(); tileNodes.delete(id); failedTiles.delete(id);
    }
  }
  function draw() {
    frame = null;
    if (destroyed) return;
    const { width, height } = dimensions();
    drawTiles(width, height);
    const wanted = new Set();
    stores.forEach((store, index) => {
      if (!validPoint(store)) return;
      wanted.add(store.id);
      let button = markerNodes.get(store.id);
      if (!button) {
        button = node('button', 'bc-map-marker map-marker');
        button.type = 'button';
        button.addEventListener('click', () => onSelect(store.id));
        markerNodes.set(store.id, button); markers.append(button);
      }
      button.textContent = String(index + 1);
      button.setAttribute('aria-label', `${index + 1}. ${store.name || 'Liquor store'}`);
      button.setAttribute('aria-pressed', String(store.id === selectedId));
      button.classList.toggle('is-selected', store.id === selectedId);
      const point = position(store, width, height);
      button.style.left = `${point.x}px`; button.style.top = `${point.y}px`;
    });
    for (const [id, button] of markerNodes) if (!wanted.has(id)) { button.remove(); markerNodes.delete(id); }
    if (validPoint(origin)) {
      const point = position(origin, width, height);
      user.style.left = `${point.x}px`; user.style.top = `${point.y}px`;
      markers.append(user);
      const selected = stores.find((store) => store.id === selectedId && validPoint(store));
      const target = selected && position(selected, width, height);
      path.setAttribute('d', target ? `M${point.x},${point.y}L${target.x},${target.y}` : '');
    } else { user.remove(); path.setAttribute('d', ''); }
    line.setAttribute('viewBox', `0 0 ${width} ${height}`);
    setNotice();
  }
  function schedule() {
    if (frame === null && !destroyed) frame = win.requestAnimationFrame(draw);
  }
  function fit() {
    const points = [origin, ...stores].filter(validPoint);
    if (!points.length) return;
    const { width, height } = dimensions();
    const first = project(points[0], 0);
    const pixels = points.map((point) => {
      const pixel = project(point, 0);
      return { x: first.x + difference(pixel.x - first.x, TILE_SIZE), y: pixel.y };
    });
    const xs = pixels.map((point) => point.x), ys = pixels.map((point) => point.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    center = unproject({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, 0);
    const scaleX = Math.max(140, width - 110) / Math.max(.0001, maxX - minX);
    const scaleY = Math.max(160, height - 280) / Math.max(.0001, maxY - minY);
    zoom = clamp(Math.floor(Math.log2(Math.min(scaleX, scaleY))), 2, 17);
  }
  function moved() { onCenterChange({ ...center }, zoom); }
  function changeZoom(delta) {
    if (destroyed) return;
    zoom = clamp(zoom + delta, 2, 19); schedule(); moved();
  }
  listen(container, 'pointerdown', (event) => {
    if (drag || event.button !== 0 || event.target.closest?.('button,a')) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY, center: project(center, zoom), moved: false };
    container.setPointerCapture?.(event.pointerId);
    viewport.classList.add('is-dragging');
  });
  listen(container, 'pointermove', (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
    drag.moved ||= Math.abs(dx) + Math.abs(dy) > 3;
    center = unproject({ x: drag.center.x - dx, y: drag.center.y - dy }, zoom); schedule();
  });
  const endDrag = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    if (drag.moved) moved(); drag = null; viewport.classList.remove('is-dragging');
  };
  listen(container, 'pointerup', endDrag); listen(container, 'pointercancel', endDrag); listen(container, 'lostpointercapture', endDrag);
  listen(container, 'wheel', (event) => { if (!event.deltaY) return; event.preventDefault(); changeZoom(event.deltaY < 0 ? 1 : -1); }, { passive: false });
  listen(container, 'keydown', (event) => {
    if (event.target !== container) return;
    const delta = { ArrowLeft: [-64, 0], ArrowRight: [64, 0], ArrowUp: [0, -64], ArrowDown: [0, 64] }[event.key];
    if (delta) { const pixel = project(center, zoom); center = unproject({ x: pixel.x + delta[0], y: pixel.y + delta[1] }, zoom); schedule(); moved(); }
    else if (event.key === '+' || event.key === '=') changeZoom(1);
    else if (event.key === '-') changeZoom(-1);
    else if (event.key === 'Home') api.recenter();
    else return;
    event.preventDefault();
  });
  listen(win, 'resize', schedule);
  listen(win, 'offline', schedule);
  listen(win, 'online', () => { clearTiles(); schedule(); });
  const observer = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(schedule) : null;
  observer?.observe(container);
  const api = {
    render(nextOrigin, nextStores = [], nextSelectedId, shouldFit = true) {
      if (destroyed) return;
      const nextDemo = nextOrigin?.demo === true;
      const modeChanged = demo !== nextDemo;
      origin = validPoint(nextOrigin) ? { ...nextOrigin } : null;
      stores = nextStores; selectedId = nextSelectedId; demo = nextDemo;
      if (modeChanged) clearTiles();
      if (shouldFit || !initialized || modeChanged) fit();
      initialized = true;
      attribution.replaceChildren();
      if (demo) attribution.textContent = 'Illustrative map · fictional stores';
      else {
        const link = doc.createElement('a');
        link.href = 'https://www.openstreetmap.org/copyright'; link.target = '_blank'; link.rel = 'noopener noreferrer';
        link.textContent = '© OpenStreetMap contributors'; attribution.append(link);
      }
      draw();
    },
    recenter() { if (!destroyed && origin) { center = { lat: origin.lat, lng: origin.lng }; schedule(); moved(); } },
    zoomIn() { changeZoom(1); },
    zoomOut() { changeZoom(-1); },
    destroy() {
      if (destroyed) return;
      destroyed = true; observer?.disconnect(); listeners.forEach((remove) => remove());
      if (frame !== null) win.cancelAnimationFrame(frame);
      clearTiles(); markerNodes.clear(); container.replaceChildren(); container.classList.remove('bc-map');
      for (const [attribute, value] of [['role', original.role], ['aria-label', original.label], ['tabindex', original.tab]]) {
        if (value === null) container.removeAttribute(attribute); else container.setAttribute(attribute, value);
      }
    },
  };
  return api;
}
