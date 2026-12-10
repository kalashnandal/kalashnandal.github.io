import { loadGoogleMaps, createStoreMap as createGoogleMap } from './maps.mjs';

// This is a decorative illustration, not a tile source or a real street map.
const ILLUSTRATION = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 1200 900" preserveAspectRatio="xMidYMid slice"><defs><pattern id="bottle-google-fallback-blocks" width="270" height="235" patternUnits="userSpaceOnUse"><rect width="270" height="235" fill="#dedecf"/><rect x="26" y="24" width="96" height="72" rx="8" fill="#c5cfb4"/><rect x="145" y="24" width="99" height="72" rx="8" fill="#d2d1bf"/><rect x="26" y="122" width="218" height="82" rx="8" fill="#cccdbd"/><path d="M0 110h270M135 0v110M0 223h270M12 0v235M258 0v235" fill="none" stroke="#f4f0df" stroke-width="13"/></pattern></defs><rect width="1200" height="900" fill="url(#bottle-google-fallback-blocks)"/><path d="M-100 840 1330-40" stroke="#c0c8ad" stroke-width="92"/><path d="M-100 840 1330-40" stroke="#f4f0df" stroke-width="65"/><path d="M-50 340c360-145 650 300 1300 80" fill="none" stroke="#f7f2e2" stroke-width="29"/><g fill="#b4bea0"><circle cx="410" cy="440" r="24"/><circle cx="450" cy="460" r="18"/><circle cx="890" cy="180" r="21"/></g></svg>`;

const validPoint = (point) => point && Number.isFinite(point.lat) && Number.isFinite(point.lng)
  && Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180;

/** Google Maps with an explicitly illustrative loading/offline backdrop. */
export function createStoreMap(container, {
  onSelect = () => {}, onStatus = () => {},
  loadMaps = loadGoogleMaps, makeGoogleMap = createGoogleMap,
} = {}) {
  const doc = container.ownerDocument || document;
  const win = doc.defaultView || window;
  const originalBackground = container.style.background;
  const element = (tag, className) => {
    const node = doc.createElement(tag);
    node.className = className;
    return node;
  };
  const canvas = element('div', 'bc-google-map-canvas');
  Object.assign(canvas.style, { position: 'absolute', inset: '0', background: '#111b1b' });
  const fallback = element('div', 'bc-google-map-fallback');
  Object.assign(fallback.style, { position: 'absolute', inset: '0', overflow: 'hidden' });
  fallback.setAttribute('role', 'group');
  fallback.setAttribute('aria-label', 'Illustrative neighborhood backdrop. This is not a real street map.');
  const streets = element('div', 'bc-map-backdrop');
  streets.innerHTML = ILLUSTRATION;
  Object.assign(streets.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
  const markers = element('div', 'bc-map-markers');
  Object.assign(markers.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
  const note = element('div', 'bc-map-notice');
  note.setAttribute('role', 'status');
  Object.assign(note.style, {
    position: 'absolute', left: '18px', bottom: '274px', zIndex: '6',
    maxWidth: 'calc(100% - 80px)', padding: '5px 8px', borderRadius: '20px',
    background: '#252322e8', color: '#e5cdab', border: '1px solid #d7b98b2e',
    font: '600 7px/1.5 Arial,sans-serif', letterSpacing: '.8px', pointerEvents: 'none',
  });
  fallback.append(streets, markers, note);
  container.replaceChildren(canvas, fallback);
  container.classList.add('bc-google-map');
  container.style.background = '#111b1b';
  canvas.hidden = true;

  let latest = { origin: null, stores: [], selectedId: null, fit: true };
  let nativeMap = null;
  let pending = null;
  let destroyed = false;
  let generation = 0;
  let reservedBottom = 0;
  let resizeFrame = null;
  let status = { state: 'loading', message: '' };
  const offline = () => win.navigator?.onLine === false;
  const panel = doc.querySelector?.('.bottom-cluster');

  function layout() {
    if (destroyed) return;
    const bounds = container.getBoundingClientRect();
    const panelBounds = panel?.getBoundingClientRect();
    reservedBottom = panelBounds?.height > 0 && panelBounds.top > bounds.top && panelBounds.top < bounds.bottom
      ? Math.min(Math.max(0, bounds.height - 160), Math.max(0, bounds.bottom - panelBounds.top + 10)) : 0;
    // Google's native logo and copyright remain in its own unobscured viewport.
    canvas.style.bottom = `${reservedBottom}px`;
  }
  function paintFallback() {
    markers.replaceChildren();
    const demo = latest.origin?.demo === true;
    note.textContent = demo ? 'ILLUSTRATIVE MAP · FICTIONAL DEMO STORES'
      : status.state === 'loading' ? 'ILLUSTRATIVE BACKDROP · GOOGLE MAPS LOADING'
        : 'ILLUSTRATIVE BACKDROP · REAL MAP UNAVAILABLE';
    if (!demo) return;
    const points = [latest.origin, ...latest.stores].filter(validPoint);
    if (!points.length) return;
    const minLat = Math.min(...points.map((point) => point.lat));
    const maxLat = Math.max(...points.map((point) => point.lat));
    const minLng = Math.min(...points.map((point) => point.lng));
    const maxLng = Math.max(...points.map((point) => point.lng));
    const visibleHeight = Math.max(200, (container.clientHeight || 844) - reservedBottom);
    const position = (node, point) => {
      const x = maxLng === minLng ? .5 : .15 + .7 * (point.lng - minLng) / (maxLng - minLng);
      const y = maxLat === minLat ? .5 : .15 + .7 * (maxLat - point.lat) / (maxLat - minLat);
      node.style.left = `${x * 100}%`;
      node.style.top = `${120 + y * Math.max(60, visibleHeight - 150)}px`;
    };
    latest.stores.forEach((store, index) => {
      if (!validPoint(store)) return;
      const button = element('button', 'bc-map-marker map-marker');
      button.type = 'button'; button.textContent = String(index + 1);
      const selected = store.id === latest.selectedId;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-label', `${index + 1}. ${store.name || 'Store'}, fictional demo`);
      button.setAttribute('aria-pressed', String(store.id === latest.selectedId));
      Object.assign(button.style, {
        position: 'absolute', width: selected ? '44px' : '37px', height: selected ? '44px' : '37px',
        borderRadius: '50%', border: '3px solid #f6e4c8', background: selected ? '#b9874d' : '#24392f',
        color: '#fff7e6', font: '700 13px system-ui,sans-serif', display: 'grid', placeItems: 'center',
        transform: 'translate(-50%,-100%)', boxShadow: '0 3px 14px #10131180',
        pointerEvents: 'auto', cursor: 'pointer', zIndex: selected ? '4' : '2', padding: '0',
      });
      button.addEventListener('click', () => onSelect(store.id));
      position(button, store); markers.append(button);
    });
    if (validPoint(latest.origin)) {
      const user = element('div', 'bc-map-user');
      user.setAttribute('aria-label', 'Fictional demo starting point');
      Object.assign(user.style, {
        position: 'absolute', width: '17px', height: '17px', borderRadius: '50%', border: '3px solid white',
        background: '#4b83cf', transform: 'translate(-50%,-50%)', boxShadow: '0 0 0 9px #4b83cf29',
        pointerEvents: 'none', zIndex: '5',
      });
      position(user, latest.origin); markers.append(user);
    }
  }
  function visibility() {
    const ready = !!nativeMap && status.state === 'ready' && !offline();
    canvas.hidden = !ready; fallback.hidden = ready;
    container.classList.toggle('bc-google-map-ready', ready);
    container.dataset.mapState = status.state;
    paintFallback();
  }
  function report(state, message) {
    const changed = status.state !== state || status.message !== message;
    status = { state, message };
    visibility();
    if (changed) onStatus({ ...status });
  }
  function renderNative(fit = latest.fit) {
    if (!nativeMap || offline() || status.state !== 'ready') return;
    nativeMap.render(latest.origin, latest.stores, latest.selectedId, fit);
  }
  async function start() {
    if (destroyed) return null;
    if (offline()) { report('offline', 'You’re offline. Google Maps and nearby store searches need an internet connection.'); return null; }
    if (nativeMap) { report('ready', 'Google Maps is ready.'); nativeMap.resize?.(); renderNative(true); return nativeMap; }
    if (pending) return pending;
    const attempt = ++generation;
    report('loading', 'Loading Google Maps…');
    pending = (async () => {
      try {
        await loadMaps();
        if (destroyed || attempt !== generation) return null;
        if (offline()) { report('offline', 'You’re offline. Google Maps will resume when you reconnect.'); return null; }
        layout();
        canvas.hidden = false;
        nativeMap = makeGoogleMap(canvas, { onSelect });
        report('ready', 'Google Maps is ready.');
        renderNative();
        return nativeMap;
      } catch (error) {
        if (destroyed || attempt !== generation) return null;
        nativeMap?.destroy(); nativeMap = null;
        const message = error?.bottleMaps && typeof error.message === 'string'
          ? error.message : 'Google Maps is unavailable. Check your connection and try again.';
        report(offline() ? 'offline' : 'error', message);
        return null;
      } finally { if (attempt === generation) pending = null; }
    })();
    return pending;
  }
  function resize() {
    if (destroyed || resizeFrame !== null) return;
    resizeFrame = win.requestAnimationFrame(() => {
      resizeFrame = null;
      if (destroyed) return;
      layout(); paintFallback();
      if (nativeMap && !offline()) {
        nativeMap.resize?.();
        renderNative(true);
      }
    });
  }
  const onOffline = () => report('offline', 'You’re offline. The illustration and fictional demo remain available.');
  const onOnline = () => { void start(); };
  const onAuthError = (event) => {
    if (destroyed) return;
    nativeMap?.destroy(); nativeMap = null;
    report('error', event.detail?.message || 'Google Maps could not authorize this website.');
  };
  win.addEventListener('offline', onOffline);
  win.addEventListener('online', onOnline);
  win.addEventListener('resize', resize);
  win.addEventListener('bottle-maps-error', onAuthError);
  const observer = typeof win.ResizeObserver === 'function' ? new win.ResizeObserver(resize) : null;
  observer?.observe(container);
  if (panel) observer?.observe(panel);
  layout(); visibility();
  void start();

  return {
    get ready() { return pending || Promise.resolve(nativeMap); },
    retry() { return start(); },
    render(origin, stores = [], selectedId, fit = true) {
      if (destroyed) return;
      latest = { origin, stores: [...stores], selectedId, fit };
      layout(); visibility(); renderNative(fit);
    },
    recenter() { if (!destroyed && !offline()) nativeMap?.recenter(); },
    zoomIn() { if (!destroyed && !offline()) nativeMap?.zoomIn(); },
    zoomOut() { if (!destroyed && !offline()) nativeMap?.zoomOut(); },
    destroy() {
      if (destroyed) return;
      destroyed = true; generation++;
      observer?.disconnect();
      if (resizeFrame !== null) win.cancelAnimationFrame(resizeFrame);
      win.removeEventListener('offline', onOffline); win.removeEventListener('online', onOnline);
      win.removeEventListener('resize', resize); win.removeEventListener('bottle-maps-error', onAuthError);
      nativeMap?.destroy(); nativeMap = null;
      container.replaceChildren();
      container.classList.remove('bc-google-map', 'bc-google-map-ready');
      container.style.background = originalBackground || '';
      delete container.dataset.mapState;
    },
  };
}
