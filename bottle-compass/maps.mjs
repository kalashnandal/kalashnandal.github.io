import { readMapsKey } from './config.mjs';

const LOAD_TIMEOUT_MS = 18000;
let libraries;
let loading;
let authorizationFailed = false;
let rejectAuthorization;
let installedAuthHandler = false;

const AUTH_MESSAGE = 'Google Maps could not authorize this website. Open the app on kalashnandal.co.in, or allow this website in your Maps key restrictions.';

function mapsError(message) {
  const error = new Error(message);
  error.bottleMaps = true;
  return error;
}

function installAuthHandler() {
  if (installedAuthHandler) return;
  installedAuthHandler = true;
  const previous = window.gm_authFailure;
  window.gm_authFailure = () => {
    authorizationFailed = true;
    libraries = undefined;
    rejectAuthorization?.(mapsError(AUTH_MESSAGE));
    window.dispatchEvent(new CustomEvent('bottle-maps-error', { detail: { message: AUTH_MESSAGE } }));
    if (typeof previous === 'function') {
      try { previous(); } catch { /* Keep our error reporting usable. */ }
    }
  };
}

async function loadScript() {
  if (typeof window.google?.maps?.importLibrary === 'function') return Promise.resolve();
  let key;
  try { key = await readMapsKey(); }
  catch { throw mapsError('Google Maps setup could not be loaded from this website. Use the demo, or open Bottle Compass on kalashnandal.co.in after deployment.'); }
  return new Promise((resolve, reject) => {
    const callback = `__bottleMapsReady_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const script = document.createElement('script');
    const finish = (error) => {
      clearTimeout(timer);
      delete window[callback];
      script.onerror = null;
      if (error) {
        script.remove();
        reject(error);
      } else resolve();
    };
    window[callback] = () => finish();
    const params = new URLSearchParams({ key, v: 'weekly', loading: 'async', callback });
    script.src = `https://maps.googleapis.com/maps/api/js?${params}`;
    script.async = true;
    script.onerror = () => finish(mapsError('Google Maps could not load. Check your connection and try again.'));
    const timer = setTimeout(() => finish(mapsError('Google Maps took too long to load. Check your connection and try again.')), LOAD_TIMEOUT_MS);
    document.head.append(script);
  });
}

/** Loads Maps, Places (New), and Advanced Markers once for this page. */
export async function loadGoogleMaps() {
  if (authorizationFailed) throw mapsError(AUTH_MESSAGE);
  if (libraries) return libraries;
  if (loading) return loading;
  installAuthHandler();
  loading = (async () => {
    let timeout;
    const authorization = new Promise((_, reject) => { rejectAuthorization = reject; });
    const timedOut = new Promise((_, reject) => {
      timeout = setTimeout(() => reject(mapsError('Google Maps took too long to load. Check your connection and try again.')), LOAD_TIMEOUT_MS);
    });
    try {
      const loaded = await Promise.race([
        (async () => {
          await loadScript();
          const [maps, marker, places] = await Promise.all([
            google.maps.importLibrary('maps'),
            google.maps.importLibrary('marker'),
            google.maps.importLibrary('places'),
          ]);
          return { ...maps, ...marker, ...places };
        })(),
        authorization,
        timedOut,
      ]);
      if (authorizationFailed) throw mapsError(AUTH_MESSAGE);
      libraries = loaded;
      return libraries;
    } catch (error) {
      // Never echo an upstream error: it can include the API key or request URL.
      if (authorizationFailed) throw mapsError(AUTH_MESSAGE);
      if (error?.bottleMaps) throw error;
      throw mapsError('Google Maps could not start. Check your connection and Maps API configuration, then try again.');
    } finally {
      clearTimeout(timeout);
      rejectAuthorization = undefined;
      loading = undefined;
    }
  })();
  return loading;
}

function coordinate(value) {
  if (!value) return null;
  const lat = typeof value.lat === 'function' ? value.lat() : value.lat;
  const lng = typeof value.lng === 'function' ? value.lng() : value.lng;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

function httpsURI(value) {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : '';
  } catch { return ''; }
}

/** Up to 20 stores, ranked by geographic distance within the requested radius. */
export async function searchStores(center, radius, { signal } = {}) {
  const checkCancellation = () => {
    if (!signal?.aborted) return;
    const error = new Error('The store search was cancelled.');
    error.name = 'AbortError';
    throw error;
  };
  checkCancellation();
  const location = coordinate(center);
  if (!location) throw mapsError('A valid location is needed to find nearby stores.');
  if (!Number.isFinite(radius) || radius < 1 || radius > 50000) throw mapsError('Choose a search radius between 1 metre and 50 kilometres.');
  let placesLibrary;
  try { placesLibrary = await loadGoogleMaps(); }
  catch (error) { checkCancellation(); throw error; }
  checkCancellation();
  const { Place, SearchNearbyRankPreference } = placesLibrary;
  let result;
  try {
    result = await Place.searchNearby({
      fields: ['id', 'displayName', 'formattedAddress', 'location', 'googleMapsURI', 'businessStatus'],
      locationRestriction: { center: location, radius },
      includedTypes: ['liquor_store'],
      maxResultCount: 20,
      rankPreference: SearchNearbyRankPreference.DISTANCE,
    });
  } catch {
    checkCancellation();
    if (authorizationFailed) throw mapsError(AUTH_MESSAGE);
    throw mapsError('Nearby stores could not be loaded. Check your connection, Maps billing, and Places API (New), then try again.');
  }
  checkCancellation();
  if (authorizationFailed) throw mapsError(AUTH_MESSAGE);
  return (result?.places || []).flatMap((place) => {
    const point = coordinate(place.location);
    if (!point || !place.id || place.businessStatus === 'CLOSED_PERMANENTLY') return [];
    return [{
      id: place.id,
      name: place.displayName || 'Liquor store',
      address: place.formattedAddress || 'Address unavailable',
      ...point,
      mapsURI: httpsURI(place.googleMapsURI),
      businessStatus: place.businessStatus || '',
      attributions: (place.attributions || []).map((attribution) => ({
        provider: attribution.provider || '',
        providerURI: httpsURI(attribution.providerURI),
      })).filter((attribution) => attribution.provider),
    }];
  });
}

function storePin(number, selected) {
  const pin = document.createElement('div');
  pin.textContent = String(number);
  Object.assign(pin.style, {
    width: selected ? '38px' : '32px', height: selected ? '38px' : '32px',
    borderRadius: '50% 50% 50% 7px', transform: 'rotate(-45deg)',
    background: selected ? '#dcaa68' : '#2a2028', color: selected ? '#2a2028' : '#faf6ed',
    border: '2px solid #faf6ed', boxShadow: '0 3px 10px #0005',
    display: 'grid', placeItems: 'center', font: '700 14px system-ui, sans-serif',
    cursor: 'pointer',
  });
  const label = document.createElement('span');
  label.textContent = pin.textContent;
  label.style.transform = 'rotate(45deg)';
  pin.replaceChildren(label);
  return pin;
}

/** Call after loadGoogleMaps(). Map controls and attribution remain unobscured. */
export function createStoreMap(container, { onSelect = () => {} } = {}) {
  if (!libraries || authorizationFailed) throw mapsError('Google Maps is not ready yet.');
  const { Map, AdvancedMarkerElement } = libraries;
  const map = new Map(container, {
    center: { lat: 28.6139, lng: 77.209 }, zoom: 14,
    mapId: 'DEMO_MAP_ID', colorScheme: google.maps.ColorScheme?.DARK || 'DARK',
    disableDefaultUI: true, mapTypeControl: false, streetViewControl: false,
    fullscreenControl: false, gestureHandling: 'cooperative', clickableIcons: false,
    minZoom: 3, maxZoom: 20,
  });
  let markers = [];
  let destroyed = false;
  let lastOrigin = null;

  function zoomBy(delta) {
    if (destroyed) return;
    map.setZoom(Math.min(20, Math.max(3, (map.getZoom() ?? 14) + delta)));
  }

  function fitPadding() {
    const width = container.clientWidth || 390;
    const height = container.clientHeight || 700;
    const mobile = width <= 700;
    return {
      // The wrapper reserves a separate map canvas above the destination card.
      top: Math.min(110, Math.round(height * .3)), right: mobile ? 36 : 60,
      bottom: Math.min(24, Math.round(height * .1)), left: mobile ? 36 : 60,
    };
  }

  function clearMarkers() {
    for (const marker of markers) {
      google.maps.event.clearInstanceListeners(marker);
      marker.map = null;
    }
    markers = [];
  }

  return {
    render(origin, stores, selectedId, fit = true) {
      if (destroyed) return;
      clearMarkers();
      const location = coordinate(origin);
      lastOrigin = location;
      const bounds = new google.maps.LatLngBounds();
      if (location) {
        const dot = document.createElement('div');
        Object.assign(dot.style, {
          width: '16px', height: '16px', border: '3px solid white', borderRadius: '50%',
          background: '#357cf5', boxShadow: '0 0 0 7px #357cf52b, 0 2px 8px #0004',
        });
        markers.push(new AdvancedMarkerElement({ map, position: location, content: dot, title: origin.demo ? 'Example location' : 'Your location', zIndex: 1000 }));
        bounds.extend(location);
      }
      stores.forEach((store, index) => {
        const point = coordinate(store);
        if (!point) return;
        const selected = store.id === selectedId;
        const marker = new AdvancedMarkerElement({
          map, position: point, title: `${index + 1}. ${store.name}`,
          content: storePin(index + 1, selected), zIndex: selected ? 999 : index + 1,
        });
        marker.addListener('click', () => onSelect(store.id));
        markers.push(marker);
        bounds.extend(point);
      });
      if (fit && !bounds.isEmpty()) {
        if (markers.length > 1) map.fitBounds(bounds, fitPadding());
        else {
          const target = location || stores.map(coordinate).find(Boolean);
          if (target) { map.setCenter(target); map.setZoom(15); }
        }
      }
    },
    recenter() {
      if (!destroyed && lastOrigin) map.panTo(lastOrigin);
    },
    zoomIn() { zoomBy(1); },
    zoomOut() { zoomBy(-1); },
    resize() { if (!destroyed) google.maps.event.trigger?.(map, 'resize'); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearMarkers();
      google.maps.event.clearInstanceListeners(map);
      container.replaceChildren();
    },
  };
}
