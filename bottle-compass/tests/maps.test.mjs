import test from 'node:test';
import assert from 'node:assert/strict';

let fixtureId = 0;

// Each import gets fresh module state; Google is replaced at the API boundary.
async function fixture({ places = [], importError, importGate } = {}) {
  const calls = [];
  const requests = [];
  let response = { places };
  let searchError;
  const mapInstances = [];
  const markerInstances = [];
  const cleared = [];
  class FakeMap {
    constructor(container, options) { this.container = container; this.options = options; this.zoom = options.zoom; this.fits = []; this.centres = []; this.pans = []; mapInstances.push(this); }
    fitBounds(bounds, padding) { this.fits.push({ bounds, padding }); }
    setCenter(value) { this.centres.push(value); }
    setZoom(value) { this.zoom = value; }
    getZoom() { return this.zoom; }
    panTo(value) { this.pans.push(value); }
  }
  class FakeMarker {
    constructor(options) { Object.assign(this, options); this.listeners = new Map(); markerInstances.push(this); }
    addListener(name, callback) { this.listeners.set(name, callback); }
  }
  class FakeBounds {
    constructor() { this.points = []; }
    extend(point) { this.points.push(point); }
    isEmpty() { return !this.points.length; }
  }
  const Place = {
    async searchNearby(request) {
      requests.push(request);
      if (searchError) throw searchError;
      return response;
    },
  };
  const browser = new EventTarget();
  const google = {
    maps: {
      ColorScheme: { DARK: 'DARK' },
      LatLngBounds: FakeBounds,
      event: { clearInstanceListeners(value) { cleared.push(value); } },
      async importLibrary(name) {
        calls.push(name);
        if (importGate) await importGate;
        if (importError) throw importError;
        if (name === 'places') return { Place, SearchNearbyRankPreference: { DISTANCE: 'DISTANCE' } };
        if (name === 'maps') return { Map: FakeMap };
        if (name === 'marker') return { AdvancedMarkerElement: FakeMarker };
        return {};
      },
    },
  };
  globalThis.window = browser;
  globalThis.google = browser.google = google;
  globalThis.document = {
    createElement(tag) {
      return {
        tagName: tag, style: {}, children: [], textContent: '',
        append(...values) { this.children.push(...values); },
        replaceChildren(...values) { this.children = values; },
      };
    },
  };
  const adapter = await import(`../maps.mjs?fixture=${++fixtureId}`);
  return {
    adapter, browser, calls, requests, mapInstances, markerInstances, cleared,
    respond(value) { response = value; },
    fail(error) { searchError = error; },
  };
}

test('concurrent consumers share one Maps, marker, and Places load', async () => {
  const { adapter, calls } = await fixture();
  const [first, second] = await Promise.all([adapter.loadGoogleMaps(), adapter.loadGoogleMaps()]);
  assert.equal(first, second);
  await adapter.loadGoogleMaps();
  assert.deepEqual(calls, ['maps', 'marker', 'places']);
});

test('already-cancelled searches do not load Google or request billable Places data', async () => {
  const { adapter, calls, requests } = await fixture();
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(adapter.searchStores({ lat: 0, lng: 0 }, 1000, { signal: controller.signal }), { name: 'AbortError' });
  assert.deepEqual(calls, []);
  assert.deepEqual(requests, []);
});

test('cancellation during Maps loading prevents a later Places search', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { adapter, requests } = await fixture({ importGate: gate });
  const controller = new AbortController();
  const pending = adapter.searchStores({ lat: 0, lng: 0 }, 1000, { signal: controller.signal });
  controller.abort();
  release();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.deepEqual(requests, []);
});

test('Places results arriving after cancellation are never published', async () => {
  const { adapter, respond, requests } = await fixture();
  await adapter.loadGoogleMaps();
  let release;
  respond(new Promise((resolve) => { release = resolve; }));
  const controller = new AbortController();
  const pending = adapter.searchStores({ lat: 0, lng: 0 }, 1000, { signal: controller.signal });
  await Promise.resolve();
  assert.equal(requests.length, 1);
  controller.abort();
  release({ places: [{ id: 'late', location: { lat: 0, lng: 0 } }] });
  await assert.rejects(pending, { name: 'AbortError' });
});

test('dark map keeps native branding and fits markers above the navigation card', async () => {
  const { adapter, mapInstances, markerInstances } = await fixture();
  await adapter.loadGoogleMaps();
  const selections = [];
  const container = { clientWidth: 390, clientHeight: 844, replaceChildren() {} };
  const controller = adapter.createStoreMap(container, { onSelect: (id) => selections.push(id) });
  controller.render({ lat: 0, lng: 0 }, [{ id: 'shop', name: 'Local Shop', lat: .001, lng: .001 }], 'shop');
  const map = mapInstances[0];
  assert.equal(map.options.colorScheme, 'DARK');
  assert.equal(map.options.mapId, 'DEMO_MAP_ID');
  assert.equal(map.options.gestureHandling, 'cooperative');
  assert.equal(map.options.disableDefaultUI, true);
  assert.deepEqual(map.fits[0].padding, { top: 110, right: 36, bottom: 24, left: 36 });
  assert.equal(map.fits[0].bounds.points.length, 2);
  assert.equal(markerInstances[0].title, 'Your location');
  assert.equal(markerInstances[1].title, '1. Local Shop');
  markerInstances[1].listeners.get('click')();
  assert.deepEqual(selections, ['shop']);
});

test('map controls use the latest user origin, bound zoom, and stop after destruction', async () => {
  const { adapter, mapInstances, markerInstances, cleared } = await fixture();
  await adapter.loadGoogleMaps();
  let containerCleared = false;
  const controller = adapter.createStoreMap({ clientWidth: 1200, clientHeight: 900, replaceChildren() { containerCleared = true; } });
  controller.render({ lat: 1, lng: 2 }, [{ id: 'shop', name: 'Shop', lat: 1.1, lng: 2.1 }], 'shop');
  const firstMarkers = markerInstances.slice();
  const map = mapInstances[0];
  controller.render({ lat: 3, lng: 4 }, [], null, false);
  assert.ok(firstMarkers.every((marker) => marker.map === null && cleared.includes(marker)));
  controller.recenter();
  assert.deepEqual(map.pans, [{ lat: 3, lng: 4 }]);
  assert.equal(map.fits.length, 1, 'a location refresh does not refit a panned map');
  controller.zoomIn(); assert.equal(map.zoom, 15);
  controller.zoomOut(); assert.equal(map.zoom, 14);
  map.zoom = 20; controller.zoomIn(); assert.equal(map.zoom, 20);
  map.zoom = 3; controller.zoomOut(); assert.equal(map.zoom, 3);
  const markerCount = markerInstances.length;
  controller.destroy();
  assert.ok(containerCleared && cleared.includes(map));
  controller.render({ lat: 4, lng: 5 }, [], null);
  controller.recenter(); controller.zoomIn(); controller.zoomOut(); controller.destroy();
  assert.equal(map.pans.length, 1);
  assert.equal(markerInstances.length, markerCount);
  assert.equal(map.zoom, 3);
});

test('fictional demo origins are labelled as examples rather than the user location', async () => {
  const { adapter, markerInstances } = await fixture();
  await adapter.loadGoogleMaps();
  const controller = adapter.createStoreMap({ clientWidth: 390, clientHeight: 844, replaceChildren() {} });
  controller.render({ lat: 28.6304, lng: 77.2177, demo: true }, [], null);
  assert.equal(markerInstances[0].title, 'Example location');
  controller.destroy();
});

test('requests only basic store fields and ranks liquor stores by distance', async () => {
  const { adapter, requests } = await fixture();
  await adapter.searchStores({ lat: 28.6, lng: 77.2 }, 5000);
  assert.deepEqual(requests, [{
    fields: ['id', 'displayName', 'formattedAddress', 'location', 'googleMapsURI', 'businessStatus'],
    locationRestriction: { center: { lat: 28.6, lng: 77.2 }, radius: 5000 },
    includedTypes: ['liquor_store'],
    maxResultCount: 20,
    rankPreference: 'DISTANCE',
  }]);
});

test('normalizes LatLng values, preserves zero, and filters invalid or permanently closed places', async () => {
  const { adapter } = await fixture({ places: [
    {
      id: 'equator', displayName: 'Equator Store', formattedAddress: 'Zero Street',
      location: { lat: () => 0, lng: () => 0 }, businessStatus: 'OPERATIONAL',
      googleMapsURI: 'https://maps.google.com/?cid=123',
    },
    { id: 'temporary', location: { lat: 2, lng: 3 }, businessStatus: 'CLOSED_TEMPORARILY' },
    { id: 'permanent', location: { lat: 2, lng: 3 }, businessStatus: 'CLOSED_PERMANENTLY' },
    { id: 'no-location' },
    { location: { lat: 2, lng: 3 } },
    { id: 'latitude', location: { lat: 91, lng: 0 } },
    { id: 'longitude', location: { lat: 0, lng: -181 } },
    { id: 'not-finite', location: { lat: NaN, lng: 0 } },
    { id: 'string', location: { lat: '1', lng: 0 } },
  ] });
  const stores = await adapter.searchStores({ lat: 0, lng: 0 }, 5000);
  assert.deepEqual(stores.map((store) => store.id), ['equator', 'temporary']);
  assert.deepEqual(stores[0], {
    id: 'equator', name: 'Equator Store', address: 'Zero Street', lat: 0, lng: 0,
    mapsURI: 'https://maps.google.com/?cid=123', businessStatus: 'OPERATIONAL', attributions: [],
  });
  assert.equal(stores[1].name, 'Liquor store');
  assert.equal(stores[1].address, 'Address unavailable');
  assert.equal(stores[1].businessStatus, 'CLOSED_TEMPORARILY');
});

test('retains provider names while allowing only HTTPS attribution and map links', async () => {
  const { adapter } = await fixture({ places: [{
    id: 'store', location: { lat: 1, lng: 2 }, googleMapsURI: 'javascript:alert(1)',
    attributions: [
      { provider: 'Safe provider', providerURI: 'https://example.com' },
      { provider: 'Unsafe link', providerURI: 'javascript:alert(1)' },
      { provider: 'Insecure link', providerURI: 'http://example.com' },
      { provider: 'Malformed link', providerURI: 'not a URL' },
      { provider: 'No link' },
      { providerURI: 'https://example.com' },
    ],
  }] });
  const [store] = await adapter.searchStores({ lat: 1, lng: 2 }, 1000);
  assert.equal(store.mapsURI, '');
  assert.deepEqual(store.attributions, [
    { provider: 'Safe provider', providerURI: 'https://example.com/' },
    { provider: 'Unsafe link', providerURI: '' },
    { provider: 'Insecure link', providerURI: '' },
    { provider: 'Malformed link', providerURI: '' },
    { provider: 'No link', providerURI: '' },
  ]);
});

test('returns an empty list for a successful search without places', async () => {
  const { adapter, respond } = await fixture();
  assert.deepEqual(await adapter.searchStores({ lat: 0, lng: 0 }, 1000), []);
  respond({});
  assert.deepEqual(await adapter.searchStores({ lat: 0, lng: 0 }, 1000), []);
});

test('rejects invalid locations and radii before loading Google or charging a search', async () => {
  const { adapter, calls, requests } = await fixture();
  for (const center of [null, { lat: 91, lng: 0 }, { lat: 0, lng: Infinity }]) {
    await assert.rejects(adapter.searchStores(center, 1000), /valid location/);
  }
  for (const radius of [0, -1, NaN, Infinity, 50001]) {
    await assert.rejects(adapter.searchStores({ lat: 0, lng: 0 }, radius), /search radius/);
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(requests, []);
});

test('replaces upstream search and loader errors with safe actionable messages', async () => {
  const privateError = new Error('https://example.com/?key=DO_NOT_DISPLAY');
  const search = await fixture();
  search.fail(privateError);
  await assert.rejects(search.adapter.searchStores({ lat: 0, lng: 0 }, 1000), (error) => {
    assert.match(error.message, /Nearby stores could not be loaded/);
    assert.doesNotMatch(error.message, /DO_NOT_DISPLAY|example\.com/);
    return true;
  });
  const loader = await fixture({ importError: privateError });
  await assert.rejects(loader.adapter.loadGoogleMaps(), (error) => {
    assert.match(error.message, /Google Maps could not start/);
    assert.doesNotMatch(error.message, /DO_NOT_DISPLAY|example\.com/);
    return true;
  });
});

test('reports authorization failure even after Maps has loaded successfully', async () => {
  const { adapter, browser, requests } = await fixture();
  await adapter.loadGoogleMaps();
  let detail;
  browser.addEventListener('bottle-maps-error', (event) => { detail = event.detail; });
  browser.gm_authFailure();
  assert.match(detail.message, /could not authorize this website/);
  await assert.rejects(adapter.loadGoogleMaps(), /could not authorize this website/);
  await assert.rejects(adapter.searchStores({ lat: 0, lng: 0 }, 1000), /could not authorize this website/);
  assert.deepEqual(requests, []);
});
