import test from 'node:test';
import assert from 'node:assert/strict';

let fixtureId = 0;

// Each import gets fresh module state; Google is replaced at the API boundary.
async function fixture({ places = [], importError } = {}) {
  const calls = [];
  const requests = [];
  let response = { places };
  let searchError;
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
      async importLibrary(name) {
        calls.push(name);
        if (importError) throw importError;
        return name === 'places'
          ? { Place, SearchNearbyRankPreference: { DISTANCE: 'DISTANCE' } }
          : {};
      },
    },
  };
  globalThis.window = browser;
  globalThis.google = browser.google = google;
  const adapter = await import(`../maps.mjs?fixture=${++fixtureId}`);
  return {
    adapter, browser, calls, requests,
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
