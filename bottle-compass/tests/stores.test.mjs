import test from 'node:test';
import assert from 'node:assert/strict';
import { searchStores } from '../stores.mjs';

function node(id, lat, lon, tags = {}) {
  return { type: 'node', id, lat, lon, tags };
}

function installFetch(context, implementation) {
  context.mock.method(globalThis, 'fetch', implementation);
}

test('sends one free POST query, with no API key, cookies, or cache', async (context) => {
  const requests = [];
  installFetch(context, async (url, options) => {
    requests.push({ url, options });
    return { ok: true, json: async () => ({ elements: [] }) };
  });
  assert.deepEqual(await searchStores({ lat: 0, lng: 0 }, 5000), []);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'https://overpass-api.de/api/interpreter');
  const options = requests[0].options;
  assert.equal(options.method, 'POST');
  assert.equal(options.cache, 'no-store');
  assert.equal(options.credentials, 'omit');
  assert.equal(new URLSearchParams(options.body).get('data'), '[out:json][timeout:20];nwr["shop"="alcohol"](around:5000,0.0000000,0.0000000);out center tags;');
  assert.doesNotMatch(options.body, /key=|google/i);
  assert.equal(options.signal.aborted, false);
});

test('coordinates near the equator and prime meridian use decimal query literals', async (context) => {
  let query;
  installFetch(context, async (_, options) => {
    query = new URLSearchParams(options.body).get('data');
    return { ok: true, json: async () => ({ elements: [] }) };
  });
  await searchStores({ lat: 1e-7, lng: -1e-7 }, 1000);
  assert.ok(query.includes('(around:1000,0.0000001,-0.0000001)'));
  assert.doesNotMatch(query, /\d[eE][+-]?\d/);
});

test('normalizes nodes and polygon centres, preserving zero and safe element links', async (context) => {
  installFetch(context, async () => ({ ok: true, json: async () => ({ elements: [
    node(1, 0, 0, { name: 'Zero Shop', 'addr:housenumber': '12', 'addr:street': 'Market Road', 'addr:city': 'Delhi' }),
    { type: 'way', id: 2, center: { lat: 0.001, lon: 0 }, tags: { brand: 'Brand Shop', 'addr:full': 'Full address' } },
    { type: 'relation', id: 3, center: { lat: 0.002, lon: 0 }, tags: {} },
  ] }) }));
  const stores = await searchStores({ lat: 0, lng: 0 }, 1000);
  assert.deepEqual(stores[0], {
    id: 'osm/node/1', name: 'Zero Shop', address: '12 Market Road, Delhi', lat: 0, lng: 0,
    source: 'OpenStreetMap', mapsURI: 'https://www.openstreetmap.org/node/1',
  });
  assert.equal(stores[1].id, 'osm/way/2');
  assert.equal(stores[1].address, 'Full address');
  assert.equal(stores[2].id, 'osm/relation/3');
  assert.equal(stores[2].name, 'Liquor store');
  assert.equal(stores[2].address, 'Address not listed');
  assert.equal(stores[2].openingHours, undefined, 'missing hours never invent an open status');
});

test('filters bad IDs, bad coordinates, missing centres and out-of-radius geometry centres', async (context) => {
  installFetch(context, async () => ({ ok: true, json: async () => ({ elements: [
    node(1, 0, 0), node(1, 0, 0),
    node(2, 91, 0), node(3, 0, Infinity), node(4, '0', 0), node(0, 0, 0),
    node('5', 0, 0), node(6, 1, 0),
    { type: 'way', id: 7 }, { type: 'unexpected', id: 8, lat: 0, lon: 0 }, null,
  ] }) }));
  const stores = await searchStores({ lat: 0, lng: 0 }, 1000);
  assert.deepEqual(stores.map((store) => store.id), ['osm/node/1']);
});

test('sorts nearest first, deduplicates nearby same-name points/buildings and caps at 20', async (context) => {
  const elements = [
    node(1, 0.001, 0, { name: 'Oak & Barrel' }),
    { type: 'way', id: 2, center: { lat: 0.0011, lon: 0 }, tags: { name: '  OAK & BARREL ' } },
    node(3, 0.003, 0, { name: 'Oak & Barrel' }),
    ...Array.from({ length: 25 }, (_, index) => node(100 + index, 0.004 + index * 0.0001, 0, { name: `Shop ${index}` })),
  ].reverse();
  installFetch(context, async () => ({ ok: true, json: async () => ({ elements }) }));
  const stores = await searchStores({ lat: 0, lng: 0 }, 5000);
  assert.equal(stores.length, 20);
  assert.deepEqual(stores.slice(0, 3).map((store) => store.id), ['osm/node/1', 'osm/node/3', 'osm/node/100']);
  assert.equal(stores.some((store) => store.id === 'osm/way/2'), false);
});

test('validates origin and maximum radius before a request can leave the device', async (context) => {
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => { throw new Error('Should never fetch'); });
  for (const center of [null, {}, { lat: 0, lng: NaN }, { lat: -91, lng: 0 }, { lat: 0, lng: 181 }]) {
    await assert.rejects(searchStores(center, 1000), /valid location/);
  }
  for (const radius of [0, -1, 5001, Infinity, '1000']) {
    await assert.rejects(searchStores({ lat: 0, lng: 0 }, radius), /5 kilometres/);
  }
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('sanitizes server, network and JSON errors, and never retries automatically', async (context) => {
  for (const response of [
    async () => { throw new Error('private request coordinates or server text'); },
    async () => ({ ok: false, status: 429 }),
    async () => ({ ok: true, json: async () => { throw new Error('private malformed JSON'); } }),
    async () => ({ ok: true, json: async () => ({ remark: 'private server timeout', elements: [] }) }),
    async () => ({ ok: true, json: async () => ({}) }),
  ]) {
    const mock = context.mock.method(globalThis, 'fetch', response);
    await assert.rejects(searchStores({ lat: 0, lng: 0 }, 1000), (error) => {
      assert.doesNotMatch(error.message, /private/);
      assert.match(error.message, /store|stores/);
      return true;
    });
    assert.equal(mock.mock.callCount(), 1);
    mock.mock.restore();
  }
});

test('external cancellation aborts promptly even if an implementation ignores its fetch signal', async (context) => {
  let requestSignal;
  installFetch(context, async (_, options) => {
    requestSignal = options.signal;
    return new Promise(() => {});
  });
  const controller = new AbortController();
  const search = searchStores({ lat: 0, lng: 0 }, 1000, { signal: controller.signal });
  controller.abort('Private caller detail');
  await assert.rejects(search, (error) => error.name === 'AbortError' && !error.message.includes('Private'));
  assert.equal(requestSignal.aborted, true);
});

test('an already-cancelled request never calls the server', async (context) => {
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => { throw new Error('Should never fetch'); });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(searchStores({ lat: 0, lng: 0 }, 1000, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('the 22-second client timeout aborts one stalled request with an actionable error', async (context) => {
  context.mock.timers.enable({ apis: ['setTimeout'] });
  let requestSignal;
  installFetch(context, async (_, options) => {
    requestSignal = options.signal;
    return new Promise(() => {});
  });
  const pending = searchStores({ lat: 0, lng: 0 }, 1000);
  context.mock.timers.tick(22000);
  await assert.rejects(pending, /took too long/);
  assert.equal(requestSignal.aborted, true);
});
