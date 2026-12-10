import { bearingBetween, distanceBetween, normalizeDegrees } from './compass.mjs';
import { createStoreMap } from './google-map.mjs';
import { searchStores } from './maps.mjs';
import { createOrientation } from './orientation.mjs';
import { createCamera, projectBeacon } from './camera.mjs';
import { createBottleScene } from './bottle-scene.mjs';
import './pwa.mjs';

const $ = (id) => document.getElementById(id);
const DEMO_ORIGIN = { lat: 28.6304, lng: 77.2177, demo: true };
const DEMO_STORES = [
  { id: 'demo-oak', name: 'Oak & Barrel', address: 'Market Lane · fictional demo store', lat: 28.6321, lng: 77.2191 },
  { id: 'demo-bottle', name: 'The Bottle Shop', address: 'Garden Street · fictional demo store', lat: 28.6279, lng: 77.2150 },
  { id: 'demo-cellar', name: 'Corner Cellar', address: 'Park Avenue · fictional demo store', lat: 28.6349, lng: 77.2139 },
];
const state = {
  mode: 'idle', view: 'map', cameraWanted: false, cameraState: 'idle', cameraFacing: 'unknown',
  origin: null, accuracy: null, fixAt: 0, stores: [], selectedId: null, pinned: false,
  watchId: null, locationGeneration: 0, locationPaused: false, searchId: 0, searchAbort: null,
  searching: false, lastAttempt: null, refreshTimer: null, tipsy: false,
  sensorState: 'idle', sensorMessage: 'Enable sensors to turn with your phone.',
  orientation: null, disposed: false, mapState: 'loading',
};
const cardinal = (angle) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(normalizeDegrees(angle) / 45) % 8];
const formatDistance = (m) => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
const fresh = () => state.mode === 'demo' || !!state.origin && Date.now() - state.fixAt < 120000;
const selected = () => state.stores.find((store) => store.id === state.selectedId);
const hasHeading = (value) => Number.isFinite(value);
function status(message, error = false) {
  $('appStatus').textContent = message;
  $('appStatus').dataset.error = String(error);
}
function element(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value != null) node.textContent = value;
  return node;
}
function updateDistances() {
  if (!state.origin) return;
  for (const store of state.stores) {
    store.distance = distanceBetween(state.origin, store);
    store.bearing = bearingBetween(state.origin, store);
  }
  state.stores.sort((a, b) => a.distance - b.distance);
  if (!state.pinned || !selected()) state.selectedId = state.stores[0]?.id ?? null;
}
function currentHeading() {
  if (state.sensorState !== 'active') return null;
  return state.view === 'camera' ? state.cameraFacing === 'environment' ? state.orientation?.cameraHeading ?? null : null : state.orientation?.heading ?? null;
}
function renderNavigation() {
  const store = selected();
  const valid = !!store && fresh();
  document.body.classList.toggle('has-target', !!store);
  const heading = currentHeading();
  const sensorActive = hasHeading(heading);
  $('targetName').textContent = store ? store.name : 'Good spirits. This way.';
  $('selectedName').textContent = store ? store.name : 'Find your nearest theka';
  $('distanceValue').textContent = valid ? formatDistance(store.distance) : '—';
  $('bearingValue').textContent = valid ? `${Math.round(store.bearing) % 360}° ${cardinal(store.bearing)}` : '—';
  $('headingValue').textContent = sensorActive ? `${Math.round(heading) % 360}° ${cardinal(heading)}` : 'NORTH UP';
  $('modeBadge').textContent = state.mode === 'demo' ? 'DEMO · FICTIONAL STORES' : state.mode === 'live' ? 'NEAR YOU · GOOGLE MAPS' : 'YOUR LOCAL, A LITTLE CLOSER';
  $('signalStatus').textContent = state.cameraState === 'requesting' ? 'OPENING CAMERA' : sensorActive ? 'SENSORS CONNECTED' : state.sensorState === 'requesting' ? 'CONNECTING SENSORS' : 'NORTH-UP COMPASS';
  let guidance;
  if (!store) guidance = 'Share your location, or explore a fictional neighborhood.';
  else if (!fresh()) guidance = 'Location is stale. Direction paused until a fresh GPS fix arrives.';
  else if (state.view === 'camera' && state.cameraFacing !== 'environment') guidance = 'Rear-camera alignment is unavailable. Use the bottle bearing or switch to the map.';
  else if (state.view === 'camera' && !sensorActive) guidance = state.sensorMessage;
  else if (state.mode === 'demo') guidance = 'Fictional demo stores · direct geographic bearing.';
  else guidance = sensorActive ? state.sensorMessage : `North stays at the top. ${state.sensorMessage}`;
  if (store?.businessStatus === 'CLOSED_TEMPORARILY') guidance = `Temporarily closed. ${guidance}`;
  $('compassStatus').textContent = guidance;
  $('sensorBtn').disabled = state.sensorState === 'requesting';
  $('sensorBtn').setAttribute('aria-pressed', String(state.sensorState === 'active'));
  const sensorLabel = $('sensorBtn').querySelector('[data-label]');
  if (sensorLabel) sensorLabel.textContent = state.sensorState === 'requesting' ? 'Connecting…' : state.sensorState === 'active' ? 'Pause sensors' : 'Enable sensors';
  $('cameraViewBtn').setAttribute('aria-pressed', String(state.view === 'camera'));
  $('mapViewBtn').setAttribute('aria-pressed', String(state.view === 'map'));
  $('cameraViewBtn').classList.toggle('is-active', state.view === 'camera');
  $('mapViewBtn').classList.toggle('is-active', state.view === 'map');
  $('cameraViewBtn').setAttribute('aria-busy', String(state.cameraState === 'requesting'));
  const link = $('directionsLink');
  const canNavigate = !!store && state.mode === 'live';
  link.setAttribute('aria-disabled', String(!canNavigate));
  link.tabIndex = canNavigate ? 0 : -1;
  link.target = '_blank'; link.rel = 'noopener noreferrer';
  if (canNavigate) {
    const params = new URLSearchParams({ api: '1', destination: `${store.lat},${store.lng}`, destination_place_id: store.id, travelmode: 'walking' });
    link.href = `https://www.google.com/maps/dir/?${params}`;
  } else link.removeAttribute('href');
  const linkTitle = link.querySelector('strong');
  const linkDetail = link.querySelector('small');
  if (linkTitle) linkTitle.textContent = canNavigate ? 'Walking directions' : 'Find your way';
  if (linkDetail) linkDetail.textContent = canNavigate ? 'Open a route in Google Maps' : 'Find a real store to open directions';
  scene.setNavigation({
    bearing: valid ? store.bearing : 32, heading: sensorActive ? heading : null,
    pitch: state.orientation?.pitch ?? 0, roll: state.orientation?.roll ?? 0,
    active: valid, mode: state.view, tipsy: state.tipsy,
  });
  renderBeacon(store, valid, heading);
}
function renderBeacon(store, valid, heading) {
  const level = Number.isFinite(state.orientation?.pitch) && Number.isFinite(state.orientation?.roll) && Math.abs(state.orientation.pitch) <= 35 && Math.abs(state.orientation.roll) <= 25;
  const eligible = state.view === 'camera' && state.cameraFacing === 'environment' && valid && hasHeading(heading) && level && state.cameraState === 'active';
  $('arBeacon').hidden = !eligible;
  $('arEdgeCue').hidden = true;
  $('arAlignment').hidden = state.view !== 'camera';
  if (!eligible) {
    $('arAlignment').textContent = state.view === 'camera' ? state.cameraFacing !== 'environment' ? 'Camera preview · rear-camera alignment could not be verified' : !level && state.sensorState === 'active' ? 'Hold your phone upright and level, facing the horizon' : 'GPS + compass overlay · enable a reliable heading to point the way' : '';
    return;
  }
  const projected = projectBeacon({ bearing: store.bearing, heading, horizontalFov: 60 });
  $('arName').textContent = store.name;
  $('arDistance').textContent = formatDistance(store.distance);
  $('arBeacon').hidden = !projected.visible;
  if (projected.visible) {
    const offset = Math.max(-1, Math.min(1, projected.offset));
    $('arBeacon').style.left = `${50 + offset * 38}%`;
    $('arAlignment').textContent = Math.abs(projected.delta) < 8 ? 'You’re facing your store · direct bearing, not a walking route' : 'Turn gently toward the beacon · approximate GPS compass';
  } else {
    $('arEdgeCue').hidden = false;
    $('arEdgeCue').dataset.direction = projected.direction;
    $('arEdgeCue').textContent = `${projected.direction === 'left' ? '←' : '→'} Turn ${projected.direction} · ${Math.round(Math.abs(projected.delta))}°`;
    $('arAlignment').textContent = 'Your store is outside the camera view · follow the compass';
  }
}
function renderStores() {
  $('storeCount').textContent = String(state.stores.length).padStart(2, '0');
  $('resultsHeading').textContent = state.mode === 'demo' ? 'A fictional little neighborhood' : 'Your nearby thekas';
  const list = $('resultsList');
  const focused = document.activeElement?.closest('[data-store-id]')?.dataset.storeId;
  list.replaceChildren();
  if (!state.stores.length) {
    const empty = element('div', 'empty-state');
    empty.append(element('h3', '', state.mode === 'live' ? 'No stores to show yet' : 'A good find starts here'), element('p', '', state.mode === 'live' ? 'Try a wider radius or search again with Google Places.' : 'Find nearby with your location, or try the fictional demo.'));
    list.append(empty);
  }
  state.stores.forEach((store, index) => {
    const button = element('button', `store-card${store.id === state.selectedId ? ' is-selected' : ''}`);
    button.type = 'button'; button.dataset.storeId = store.id;
    button.setAttribute('aria-pressed', String(store.id === state.selectedId));
    const detail = element('span', 'store-details');
    detail.append(element('span', 'store-title', store.name), element('span', 'store-address', store.address || 'Address not listed'));
    if (store.businessStatus === 'CLOSED_TEMPORARILY') detail.append(element('span', 'store-closed', 'Temporarily closed'));
    const meta = element('span', 'store-meta');
    meta.append(element('span', 'store-distance', formatDistance(store.distance)), element('span', 'store-direction', `${cardinal(store.bearing)} · ${Math.round(store.bearing)}°`));
    button.append(element('span', 'store-number', String(index + 1).padStart(2, '0')), detail, meta);
    button.addEventListener('click', () => {
      selectStore(store.id);
      if ($('storesDialog').open) $('storesDialog').close();
    });
    list.append(button);
  });
  if (focused) Array.from(list.querySelectorAll('[data-store-id]')).find((node) => node.dataset.storeId === focused)?.focus({ preventScroll: true });
  const label = $('storesBtn').querySelector('[data-label]');
  if (label) label.textContent = state.stores.length ? `Nearby · ${state.stores.length}` : 'Nearby stores';
  const hasGoogleContent = state.mode === 'live' && state.stores.length > 0;
  $('mapAttribution').hidden = !hasGoogleContent;
  document.querySelectorAll('.google-attribution').forEach((node) => { node.hidden = !hasGoogleContent; });
  renderProviderAttributions();
}
function renderProviderAttributions() {
  const root = $('providerAttributions');
  if (!root) return;
  root.replaceChildren();
  if (state.mode !== 'live') return;
  const seen = new Set();
  for (const store of state.stores) for (const attribution of store.attributions || []) {
    if (!attribution.provider || seen.has(attribution.provider)) continue;
    seen.add(attribution.provider);
    let href;
    try { const url = new URL(attribution.providerURI); if (url.protocol === 'https:') href = url.href; } catch { /* A name without a link is still attribution. */ }
    const item = element(href ? 'a' : 'span', '', attribution.provider);
    if (href) { item.href = href; item.target = '_blank'; item.rel = 'noopener noreferrer'; }
    root.append(item, document.createTextNode(' '));
  }
}
function selectStore(id) {
  state.selectedId = id; state.pinned = true;
  renderStores(); renderNavigation(); renderMap(false);
}
function renderMap(fit = true) {
  map.render(state.origin || DEMO_ORIGIN, state.stores, state.selectedId, fit);
}
function setView(view) {
  state.view = view;
  document.body.dataset.view = view;
  $('cameraVideo').hidden = view !== 'camera';
  renderNavigation();
}
function invalidateSearch() {
  state.searchId += 1;
  state.searchAbort?.abort(); state.searchAbort = null;
  clearTimeout(state.refreshTimer); state.refreshTimer = null;
  state.searching = false;
}
function stopLocation() {
  state.locationGeneration += 1;
  if (state.watchId != null) navigator.geolocation.clearWatch(state.watchId);
  state.watchId = null;
}
function startDemo() {
  stopLocation(); invalidateSearch();
  state.locationPaused = false;
  state.mode = 'demo'; document.body.dataset.mode = 'demo';
  state.origin = { ...DEMO_ORIGIN }; state.stores = DEMO_STORES.map((store) => ({ ...store }));
  state.selectedId = null; state.pinned = false; state.lastAttempt = null;
  updateDistances(); renderStores(); renderNavigation(); renderMap();
  $('locationLabel').textContent = 'DEMO · DELHI NEIGHBORHOOD';
  $('locateBtn').disabled = false; $('refreshBtn').disabled = false;
  status('Demo · three fictional stores. Try a marker, the 3D bottle, or camera mode.');
}
async function runSearch() {
  if (state.mode !== 'live' || !fresh()) {
    if (state.mode === 'demo') startDemo();
    else status('Find your location first to search nearby stores.');
    return;
  }
  invalidateSearch();
  const requestId = state.searchId;
  const origin = { ...state.origin };
  state.searchAbort = new AbortController();
  state.lastAttempt = { origin, at: Date.now() }; state.searching = true;
  $('refreshBtn').disabled = true;
  void map.retry?.();
  status('Finding nearby thekas with Google Places…');
  try {
    const stores = await searchStores(origin, Number($('radiusSelect').value), { signal: state.searchAbort.signal });
    if (state.mode !== 'live' || requestId !== state.searchId) return;
    if (distanceBetween(origin, state.origin) > 300) {
      state.stores = []; state.selectedId = null;
      renderStores(); renderNavigation(); renderMap(false);
      status('You moved while stores loaded. Updating shortly, or tap Search again.');
      state.refreshTimer = setTimeout(() => { if (requestId === state.searchId) void runSearch(); }, Math.max(0, 60000 - (Date.now() - state.lastAttempt.at)));
      return;
    }
    state.stores = stores;
    updateDistances(); renderStores(); renderNavigation(); renderMap();
    status(stores.length ? `${stores.length} nearby stores · Google Places · opening hours aren’t verified.` : 'No liquor stores found by Google Places in this area. Try a wider radius.');
  } catch (error) {
    if (state.mode !== 'live' || requestId !== state.searchId) return;
    state.stores = []; state.selectedId = null;
    renderStores(); renderNavigation(); renderMap(false);
    status(error.name === 'AbortError' ? 'The search was stopped. Search again when you’re ready.' : error.message || 'Nearby search is unavailable. Please try again.', true);
  } finally {
    if (requestId === state.searchId) {
      state.searching = false; $('refreshBtn').disabled = false;
    }
  }
}
function onLocation(position, generation) {
  if (state.mode !== 'live' || generation !== state.locationGeneration) return;
  const { latitude: lat, longitude: lng, accuracy } = position.coords;
  $('locateBtn').disabled = false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || !Number.isFinite(accuracy) || accuracy > 500) {
    status('Your location is too approximate. Enable precise location or move outdoors, then try again.', true);
    return;
  }
  state.origin = { lat, lng }; state.accuracy = accuracy; state.fixAt = Date.now();
  $('locationLabel').textContent = `LIVE GPS · ±${Math.round(accuracy)} M`;
  updateDistances(); renderStores(); renderNavigation(); renderMap(false);
  if (!state.searching && (!state.lastAttempt || distanceBetween(state.origin, state.lastAttempt.origin) > 300 && Date.now() - state.lastAttempt.at > 60000)) void runSearch();
}
function startLocation() {
  if (!window.isSecureContext || !navigator.geolocation) {
    status('Location needs HTTPS and a supported browser. You can explore the demo.', true); return;
  }
  stopLocation(); invalidateSearch();
  state.locationPaused = false;
  state.mode = 'live'; document.body.dataset.mode = 'live';
  state.origin = null; state.stores = []; state.selectedId = null; state.pinned = false; state.lastAttempt = null;
  $('locateBtn').disabled = true; $('refreshBtn').disabled = true;
  $('locationLabel').textContent = 'WAITING FOR LOCATION';
  renderStores(); renderNavigation(); renderMap();
  status('Allow location to find your nearest stores with Google Maps and Places.');
  watchLocation();
}
function watchLocation() {
  const generation = state.locationGeneration;
  state.watchId = navigator.geolocation.watchPosition((position) => onLocation(position, generation), (error) => {
    if (generation !== state.locationGeneration || state.mode !== 'live') return;
    $('locateBtn').disabled = false;
    status(error.code === 1 ? 'Location is blocked. Allow it in your browser’s site settings, then try again.' : error.code === 3 ? 'Location timed out. Move outdoors and try again.' : 'Location is unavailable. Check your phone settings and try again.', true);
    if (error.code === 1) stopLocation();
  }, { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
}

const map = createStoreMap($('map'), { onSelect: selectStore, onStatus(result) {
  state.mapState = result.state;
  document.body.dataset.mapProvider = result.state === 'ready' ? 'google' : 'illustration';
  document.body.dataset.mapState = result.state;
  if (state.view === 'map' && result.state === 'error') status(result.message, true);
  else if (state.mode === 'idle' && state.view === 'map' && result.state === 'ready') status('Google Maps is ready. Find your nearest theka, or explore the demo.');
} });
const scene = createBottleScene({ canvas: $('sceneCanvas'), fallback: $('bottleFallback'), onStatus(result) {
  document.body.dataset.renderer = result?.state || 'ready';
} });
const orientation = createOrientation({
  onChange(reading) { state.orientation = reading; renderNavigation(); },
  onStatus(result) {
    state.sensorState = result.state; state.sensorMessage = result.message;
    if (result.state !== 'active') state.orientation = null;
    renderNavigation();
  },
});
const camera = createCamera({ video: $('cameraVideo'), onStatus(result) {
  state.cameraState = result.state;
  state.cameraFacing = result.facingMode || 'unknown';
  if (result.state === 'active' && state.cameraWanted) {
    setView('camera');
    status('Camera compass · approximate GPS direction. Follow actual streets for your walking route.');
  } else if (['denied', 'unavailable'].includes(result.state)) {
    state.cameraWanted = false; setView('map'); status(result.message, true);
  } else if (result.state === 'idle' && state.view === 'camera') {
    state.cameraWanted = false; setView('map');
  } else if (result.state === 'requesting') status('Opening the rear camera. Your video stays on this phone.');
  renderNavigation();
} });
$('locateBtn').addEventListener('click', startLocation);
$('demoBtn').addEventListener('click', startDemo);
$('sensorBtn').addEventListener('click', () => state.sensorState === 'active' ? orientation.stop() : void orientation.start());
$('cameraViewBtn').addEventListener('click', () => {
  if (state.view === 'camera' || state.cameraState === 'requesting') return;
  state.cameraWanted = true;
  // Both calls begin in the button gesture, preserving iOS permission activation.
  if (state.sensorState !== 'active') void orientation.start();
  void camera.start();
});
$('mapViewBtn').addEventListener('click', () => { state.cameraWanted = false; setView('map'); camera.stop(); });
$('tipsyBtn').addEventListener('click', () => {
  state.tipsy = !state.tipsy; document.body.classList.toggle('tipsy', state.tipsy);
  $('tipsyBtn').setAttribute('aria-pressed', String(state.tipsy)); renderNavigation();
});
$('storesBtn').addEventListener('click', () => $('storesDialog').showModal());
$('closeStoresBtn').addEventListener('click', () => $('storesDialog').close());
$('refreshBtn').addEventListener('click', () => void runSearch());
$('radiusSelect').addEventListener('change', () => { if (state.mode === 'live') void runSearch(); });
$('recenterBtn').addEventListener('click', () => map.recenter());
$('zoomInBtn').addEventListener('click', () => map.zoomIn());
$('zoomOutBtn').addEventListener('click', () => map.zoomOut());
$('helpBtn').addEventListener('click', () => $('helpDialog').showModal());
$('closeHelpBtn').addEventListener('click', () => $('helpDialog').close());
$('directionsLink').addEventListener('click', (event) => { if ($('directionsLink').getAttribute('aria-disabled') === 'true') event.preventDefault(); });
window.addEventListener('bottle-maps-error', (event) => {
  invalidateSearch(); state.stores = []; state.selectedId = null;
  renderStores(); renderNavigation();
  $('refreshBtn').disabled = false;
  status(event.detail?.message || 'Google Maps could not authorize this website. Reload to retry.', true);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    state.locationPaused = state.watchId != null;
    if (state.locationPaused) stopLocation();
    orientation.stop(); state.cameraWanted = false; camera.stop();
  } else {
    if (state.locationPaused && state.mode === 'live') { state.locationPaused = false; watchLocation(); }
    renderNavigation();
  }
});
window.addEventListener('pagehide', (event) => {
  stopLocation(); invalidateSearch(); orientation.stop(); camera.stop();
  if (!event.persisted) { state.disposed = true; scene.destroy(); map.destroy(); }
});
window.addEventListener('pageshow', (event) => { if (event.persisted && state.mode === 'live') startLocation(); });
setInterval(() => { if (state.mode === 'live' && state.origin && !fresh()) renderNavigation(); }, 15000);
document.body.dataset.mode = 'idle'; document.body.dataset.view = 'map';
renderStores(); renderNavigation(); renderMap();
