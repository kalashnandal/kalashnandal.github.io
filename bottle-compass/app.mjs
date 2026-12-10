import { bearingBetween, distanceBetween, normalizeDegrees, shortestRotation, createCompass } from './compass.mjs';
import { loadGoogleMaps, searchStores, createStoreMap } from './maps.mjs';
import './pwa.mjs';

const $ = (id) => document.getElementById(id);
const state = {
  mode: 'idle', origin: null, accuracy: null, fixAt: 0, stores: [], selectedId: null,
  pinned: false, heading: null, arrowAngle: 0, roseAngle: 0, watchId: null,
  searchId: 0, searching: false, lastSearch: null, map: null, mapReady: false,
  sensorState: 'idle', sensorMessage: 'Enable the compass to point the way.', movedSearchTimer: null,
};
const demoOrigin = { lat: 28.6304, lng: 77.2177 };
const demoStores = [
  { id: 'demo-oak', name: 'Oak & Barrel', address: '12 Market Lane · example address', lat: 28.6321, lng: 77.2191, x: 61, y: 28 },
  { id: 'demo-bottle', name: 'The Bottle Shop', address: '8 Garden Street · example address', lat: 28.6279, lng: 77.2150, x: 29, y: 64 },
  { id: 'demo-cellar', name: 'Corner Cellar', address: '23 Park Avenue · example address', lat: 28.6349, lng: 77.2139, x: 25, y: 21 },
];
const cardinal = (bearing) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(bearing / 45) % 8];
const distanceLabel = (m) => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
const isFresh = () => state.mode === 'demo' || (state.origin && Date.now() - state.fixAt < 120000);
const selected = () => state.stores.find((store) => store.id === state.selectedId);
function status(message, error = false) {
  $('appStatus').textContent = message;
  $('appStatus').dataset.error = String(error);
}
function safeURL(value) {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : null; } catch { return null; }
}
function make(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content != null) node.textContent = content;
  return node;
}
function setMode(mode) {
  state.mode = mode;
  document.body.dataset.mode = mode;
  $('modeBadge').textContent = mode === 'demo' ? 'DEMO · FICTIONAL STORES' : mode === 'live' ? 'NEAR YOU' : 'READY WHEN YOU ARE';
  document.querySelectorAll('.google-attribution').forEach((node) => { node.hidden = mode !== 'live' || !state.stores.length; });
}
function updateDistances() {
  if (!state.origin) return;
  state.stores.forEach((store) => {
    store.distance = distanceBetween(state.origin, store);
    store.bearing = bearingBetween(state.origin, store);
  });
  state.stores.sort((a, b) => a.distance - b.distance);
  if (!state.pinned || !selected()) state.selectedId = state.stores[0]?.id ?? null;
}
function renderCompass() {
  const store = selected();
  const fresh = isFresh();
  $('selectedName').textContent = store?.name ?? 'A little direction.';
  $('distanceValue').textContent = store && fresh ? distanceLabel(store.distance) : '—';
  $('bearingValue').textContent = store && fresh ? `${Math.round(store.bearing) % 360}° ${cardinal(store.bearing)}` : '—';
  $('compassArrow').style.opacity = store && fresh ? '1' : '0';
  const sensorActive = fresh && state.mode === 'live' && state.sensorState === 'active' && state.heading != null;
  const relative = normalizeDegrees((store?.bearing ?? 25) - (sensorActive ? state.heading : 0));
  state.arrowAngle = shortestRotation(state.arrowAngle, relative);
  state.roseAngle = shortestRotation(state.roseAngle, sensorActive ? normalizeDegrees(-state.heading) : 0);
  $('compassArrow').style.transform = `rotate(${state.arrowAngle}deg)`;
  $('compassRose').style.transform = `rotate(${state.roseAngle}deg)`;
  $('compassDial').setAttribute('aria-label', store && fresh ? `${store.name}, ${distanceLabel(store.distance)}, bearing ${Math.round(store.bearing)} degrees ${cardinal(store.bearing)}. ${sensorActive ? 'Phone compass active.' : 'North is at the top.'}` : 'Compass waiting for a nearby store.');
  $('compassStatus').textContent = !fresh && store ? 'Waiting for a fresh location. Direction paused.' : state.mode === 'demo' ? 'Demo · north is at the top. Stores are fictional.' : sensorActive ? state.sensorMessage : `North is at the top. ${state.sensorMessage}`;
  $('sensorBtn').disabled = state.mode !== 'live' || !store || !fresh || state.sensorState === 'requesting';
  $('sensorBtn').textContent = state.sensorState === 'requesting' ? 'Connecting…' : sensorActive ? 'Pause compass' : 'Enable compass';
  const link = $('directionsLink');
  const enabled = state.mode === 'live' && !!store;
  link.setAttribute('aria-disabled', String(!enabled));
  link.tabIndex = enabled ? 0 : -1;
  if (enabled) {
    const params = new URLSearchParams({ api: '1', destination: `${store.lat},${store.lng}`, destination_place_id: store.id, travelmode: 'walking' });
    link.href = `https://www.google.com/maps/dir/?${params}`;
  } else link.removeAttribute('href');
  const title = link.querySelector('strong');
  const caption = link.querySelector('small');
  if (title) title.textContent = enabled ? `Walk to ${store.name}` : 'Take the scenic route';
  if (caption) caption.textContent = enabled ? 'Open Google Maps for a route along the streets' : state.mode === 'demo' ? 'Use your location for real walking directions' : 'Select a store for walking directions';
  link.target = '_blank'; link.rel = 'noopener noreferrer';
}
function renderAttributions() {
  const root = $('providerAttributions');
  if (!root) return;
  root.replaceChildren();
  const seen = new Set();
  for (const store of state.stores) {
    for (const attribution of store.attributions ?? []) {
      const name = attribution.provider ?? attribution.providerName;
      if (!name || seen.has(name)) continue;
      seen.add(name);
      const url = safeURL(attribution.providerURI);
      const node = make(url ? 'a' : 'span', '', name);
      if (url) { node.href = url; node.target = '_blank'; node.rel = 'noopener noreferrer'; }
      root.append(node, document.createTextNode(' '));
    }
  }
}
function renderStores() {
  $('storeCount').textContent = String(state.stores.length).padStart(2, '0');
  $('resultsHeading').textContent = state.mode === 'demo' ? 'A look around the neighborhood' : 'Liquor stores near you';
  const list = $('resultsList');
  const focusedId = document.activeElement?.closest('[data-store-id]')?.dataset.storeId;
  list.replaceChildren();
  if (!state.stores.length) {
    const empty = make('div', 'empty-state');
    empty.append(make('h3', '', state.origin ? 'No stores to show yet.' : 'Your neighborhood is waiting.'), make('p', '', state.origin ? 'Try a wider search radius or search again.' : 'Use your location to find the closest liquor stores, or explore the demo.'));
    list.append(empty);
  }
  state.stores.forEach((store, index) => {
    const button = make('button', `store-card${store.id === state.selectedId ? ' is-selected' : ''}`);
    button.type = 'button';
    button.dataset.storeId = store.id;
    button.setAttribute('aria-pressed', String(store.id === state.selectedId));
    const details = make('span', 'store-details');
    details.append(make('span', 'store-title', store.name), make('span', 'store-address', store.address));
    const meta = make('span', 'store-meta');
    const direction = make('span', 'store-direction', cardinal(store.bearing));
    direction.style.setProperty('--store-bearing', `${store.bearing - 45}deg`);
    meta.append(make('span', 'store-distance', distanceLabel(store.distance)), direction);
    if (store.businessStatus === 'CLOSED_TEMPORARILY') details.append(make('span', 'store-closed', 'Temporarily closed'));
    button.append(make('span', 'store-number', String(index + 1).padStart(2, '0')), details, meta);
    button.addEventListener('click', () => selectStore(store.id));
    list.append(button);
  });
  if (focusedId) Array.from(list.querySelectorAll('[data-store-id]')).find((node) => node.dataset.storeId === focusedId)?.focus({ preventScroll: true });
  document.querySelectorAll('.google-attribution').forEach((node) => { node.hidden = state.mode !== 'live' || !state.stores.length; });
  renderAttributions();
}
function selectStore(id) {
  state.selectedId = id;
  state.pinned = true;
  renderStores();
  renderCompass();
  renderMap(false);
}
function renderMap(fit = true) {
  if (state.mode === 'live' && state.mapReady) {
    $('mapPlaceholder').hidden = true;
    $('map').hidden = false;
    state.map.render(state.origin, state.stores, state.selectedId, fit);
    $('mapLegend').textContent = 'Numbered pins match the list · select a store to point the compass.';
  } else if (state.mode === 'demo') {
    $('map').hidden = true;
    $('mapPlaceholder').hidden = false;
    $('mapHint').hidden = true;
    let pins = $('mapPlaceholder').querySelector('.demo-markers');
    if (!pins) { pins = make('div', 'demo-markers'); $('mapPlaceholder').append(pins); }
    pins.replaceChildren();
    state.stores.forEach((store, index) => {
      const pin = make('button', `demo-pin${store.id === state.selectedId ? ' is-selected' : ''}`, index + 1);
      pin.type = 'button';
      pin.style.left = `${store.x}%`; pin.style.top = `${store.y}%`;
      pin.setAttribute('aria-label', `Select ${store.name}, fictional demo store`);
      pin.addEventListener('click', () => selectStore(store.id));
      pins.append(pin);
    });
    const you = make('span', 'demo-you');
    you.style.left = '51%'; you.style.top = '52%';
    you.setAttribute('aria-label', 'Example starting point');
    pins.append(you);
    $('mapLegend').textContent = 'Illustrative map · fictional stores · example distances.';
  }
}
function stopLocation() {
  if (state.watchId != null) navigator.geolocation.clearWatch(state.watchId);
  state.watchId = null;
  clearTimeout(state.movedSearchTimer); state.movedSearchTimer = null;
}
const compass = createCompass({
  onChange({ heading }) { state.heading = heading; renderCompass(); },
  onStatus({ state: sensorState, message }) {
    state.sensorState = sensorState; state.sensorMessage = message;
    if (sensorState !== 'active') state.heading = null;
    renderCompass();
  },
});
function startDemo() {
  stopLocation(); compass.stop();
  state.searchId += 1; state.searching = false;
  state.origin = { ...demoOrigin }; state.stores = demoStores.map((store) => ({ ...store }));
  state.pinned = false; state.selectedId = null;
  setMode('demo'); updateDistances(); renderStores(); renderCompass(); renderMap();
  $('locationLabel').textContent = 'An example neighborhood';
  $('locateBtn').disabled = false;
  $('locateBtn').textContent = 'Use my location';
  $('refreshBtn').disabled = false;
  status('You’re exploring a demo. These stores are fictional. Use your location for real results.');
}
async function searchNearby() {
  if (state.mode !== 'live' || !isFresh()) return;
  clearTimeout(state.movedSearchTimer); state.movedSearchTimer = null;
  const searchId = ++state.searchId;
  const origin = { ...state.origin };
  const radius = Number($('radiusSelect').value);
  // Record attempts as well as successes so GPS updates cannot loop failed requests.
  state.lastSearch = { origin, at: Date.now() };
  state.searching = true;
  $('refreshBtn').disabled = true;
  status('Finding liquor stores around you…');
  try {
    await loadGoogleMaps();
    if (searchId !== state.searchId || state.mode !== 'live') return;
    if (!state.map) state.map = createStoreMap($('map'), { onSelect: selectStore });
    state.mapReady = true;
    const stores = await searchStores(origin, radius);
    if (searchId !== state.searchId || state.mode !== 'live') return;
    if (distanceBetween(origin, state.origin) > 300) {
      state.stores = []; state.selectedId = null;
      renderStores(); renderCompass(); renderMap(false);
      status('You moved while stores were loading. Updating the search area shortly, or tap Search again.');
      state.movedSearchTimer = setTimeout(() => {
        if (searchId === state.searchId && state.mode === 'live') void searchNearby();
      }, Math.max(0, 60000 - (Date.now() - state.lastSearch.at)));
      return;
    }
    state.stores = stores;
    state.lastSearch = { origin, at: Date.now() };
    updateDistances(); renderStores(); renderCompass(); renderMap();
    status(stores.length ? `${stores.length} store${stores.length === 1 ? '' : 's'} found within ${radius / 1000} km. Distances are straight-line; opening hours aren’t checked.` : `No liquor stores found within ${radius / 1000} km. Try a wider radius.`);
  } catch (error) {
    if (searchId !== state.searchId || state.mode !== 'live') return;
    state.stores = []; state.selectedId = null;
    renderStores(); renderCompass();
    status(`${error.message || 'Store search failed.'} Search again to retry.`, true);
    // Never retain demo pins behind a failed real search.
    $('mapPlaceholder').hidden = false; $('mapHint').hidden = false;
    $('mapHint').textContent = 'The map couldn’t connect.';
    $('map').hidden = true;
  } finally {
    if (searchId === state.searchId) {
      state.searching = false;
      $('refreshBtn').disabled = false;
      $('locateBtn').disabled = false;
    }
  }
}
function onLocation(position) {
  if (state.mode !== 'live') return;
  const { latitude: lat, longitude: lng, accuracy } = position.coords;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || accuracy > 1000) {
    $('locateBtn').disabled = false;
    status('Your location is too approximate. Move outdoors or enable precise location, then try again.', true);
    return;
  }
  state.origin = { lat, lng }; state.accuracy = accuracy; state.fixAt = Date.now();
  $('locationLabel').textContent = `Near you · GPS ±${Math.round(accuracy)} m`;
  $('locateBtn').textContent = 'Update location'; $('locateBtn').disabled = false;
  updateDistances(); renderStores(); renderCompass();
  if (state.mapReady) renderMap(false);
  const moved = state.lastSearch && distanceBetween(state.origin, state.lastSearch.origin) > 300;
  if (!state.searching && (!state.lastSearch || (moved && Date.now() - state.lastSearch.at > 60000))) void searchNearby();
}
function startLive() {
  if (!window.isSecureContext || !navigator.geolocation) {
    status('Location needs HTTPS and a browser with location support. You can still explore the demo.', true);
    return;
  }
  stopLocation(); compass.stop();
  state.searchId += 1; state.searching = false; state.lastSearch = null;
  state.origin = null; state.stores = []; state.selectedId = null; state.pinned = false;
  setMode('live');
  $('mapPlaceholder').querySelector('.demo-markers')?.remove();
  $('mapPlaceholder').hidden = false; $('mapHint').hidden = false; $('map').hidden = true;
  $('mapHint').textContent = 'Your neighborhood starts here';
  $('mapLegend').textContent = 'Waiting for your location and nearby stores.';
  $('locateBtn').disabled = true; $('locateBtn').textContent = 'Locating…';
  $('refreshBtn').disabled = true;
  $('locationLabel').textContent = 'Waiting for your location';
  renderStores(); renderCompass();
  status('Allow location access to find stores nearby. Your location is used for this search.');
  state.watchId = navigator.geolocation.watchPosition(onLocation, (error) => {
    if (state.mode !== 'live') return;
    $('locateBtn').disabled = false; $('locateBtn').textContent = 'Try location again';
    const message = error.code === 1 ? 'Location permission is blocked. Allow location in your browser’s site settings, then try again.' : error.code === 3 ? 'Location timed out. Move outdoors and try again.' : 'Your location is unavailable. Check device location settings and try again.';
    status(message, true);
    if (error.code === 1) stopLocation();
  }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 });
}
$('locateBtn').addEventListener('click', startLive);
$('demoBtn').addEventListener('click', startDemo);
$('refreshBtn').addEventListener('click', () => state.mode === 'demo' ? startDemo() : void searchNearby());
$('radiusSelect').addEventListener('change', () => {
  if (state.mode === 'live') void searchNearby();
  else if (state.mode === 'demo') status('Demo stores are illustrative. Use your location to search this radius.');
});
$('sensorBtn').addEventListener('click', () => state.sensorState === 'active' ? compass.stop() : void compass.start());
$('directionsLink').addEventListener('click', (event) => { if ($('directionsLink').getAttribute('aria-disabled') === 'true') event.preventDefault(); });
$('helpBtn').addEventListener('click', () => $('helpDialog').showModal());
$('closeHelpBtn').addEventListener('click', () => $('helpDialog').close());
$('tipsyBtn')?.addEventListener('click', () => {
  const enabled = document.body.classList.toggle('tipsy');
  $('tipsyBtn').setAttribute('aria-pressed', String(enabled));
  status(enabled ? 'Tipsy mode on. A little liquid motion for your local discovery.' : 'Tipsy mode off. Steady as you go.');
});
window.addEventListener('bottle-maps-error', (event) => {
  if (state.mode !== 'live') return;
  state.searchId += 1; state.searching = false; state.mapReady = false;
  state.stores = []; state.selectedId = null;
  state.map?.destroy(); state.map = null;
  $('map').hidden = true; $('mapPlaceholder').hidden = false; $('mapHint').hidden = false;
  $('refreshBtn').disabled = false; $('locateBtn').disabled = false;
  renderStores(); renderCompass();
  status(event.detail?.message || 'Google Maps couldn’t authorize this website.', true);
});
window.addEventListener('pagehide', () => { stopLocation(); compass.stop(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) compass.stop();
  else renderCompass();
});
window.addEventListener('pageshow', (event) => { if (event.persisted && state.mode === 'live') startLive(); });
setInterval(() => { if (state.mode === 'live' && state.origin && !isFresh()) renderCompass(); }, 15000);
setMode('idle'); renderCompass();
