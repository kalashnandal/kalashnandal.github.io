import { distanceBetween } from './compass.mjs';

const ENDPOINT = 'https://overpass-api.de/api/interpreter';
const MAX_RADIUS_METRES = 5000;
const REQUEST_TIMEOUT_MS = 22000;
const ELEMENT_TYPES = new Set(['node', 'way', 'relation']);

class StoreSearchError extends Error {}

function cancelled() {
  const error = new Error('The store search was cancelled.');
  error.name = 'AbortError';
  return error;
}

function point(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

function text(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function address(tags) {
  if (text(tags['addr:full'])) return text(tags['addr:full']);
  const street = [text(tags['addr:housenumber']), text(tags['addr:street'])].filter(Boolean).join(' ');
  const parts = [street, text(tags['addr:suburb']), text(tags['addr:city']), text(tags['addr:postcode'])].filter(Boolean);
  return [...new Set(parts)].join(', ') || 'Address not listed';
}

function nameKey(value) {
  return value.normalize('NFKC').toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function normalize(elements, center, radius) {
  const ids = new Set();
  const stores = elements.flatMap((element) => {
    if (!element || !ELEMENT_TYPES.has(element.type) || !Number.isSafeInteger(element.id) || element.id <= 0) return [];
    const location = element.type === 'node' ? element : element.center;
    const coordinates = point(location?.lat, location?.lon);
    if (!coordinates || distanceBetween(center, coordinates) > radius) return [];
    const id = `osm/${element.type}/${element.id}`;
    if (ids.has(id)) return [];
    ids.add(id);
    const tags = element.tags || {};
    const named = text(tags.name) || text(tags['name:en']) || text(tags.brand) || text(tags.operator);
    return [{
      id, name: named || 'Liquor store', address: address(tags), ...coordinates,
      source: 'OpenStreetMap', mapsURI: `https://www.openstreetmap.org/${element.type}/${element.id}`,
      dedupeName: named ? nameKey(named) : '',
      distance: distanceBetween(center, coordinates),
    }];
  }).sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));

  const nearest = [];
  for (const store of stores) {
    // A shop is often mapped as both a point and a building. Keep its nearer entry.
    if (store.dedupeName && nearest.some((known) => known.dedupeName === store.dedupeName && distanceBetween(known, store) <= 30)) continue;
    nearest.push(store);
    if (nearest.length === 20) break;
  }
  return nearest.map(({ dedupeName, distance, ...store }) => store);
}

/** One free, on-demand OpenStreetMap query. No API key, background polling, or retries. */
export async function searchStores(center, radius, { signal } = {}) {
  const location = point(center?.lat, center?.lng);
  if (!location) throw new StoreSearchError('A valid location is needed to find nearby stores.');
  if (!Number.isFinite(radius) || radius < 1 || radius > MAX_RADIUS_METRES) {
    throw new StoreSearchError('Choose a search radius between 1 metre and 5 kilometres.');
  }
  if (signal?.aborted) throw cancelled();

  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  let rejectAbort;
  const interrupted = new Promise((_, reject) => { rejectAbort = reject; });
  const onAbort = () => rejectAbort(cancelled());
  controller.signal.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  // Overpass coordinates use decimal literals; tiny numbers must not become 1e-7.
  const latitude = location.lat.toFixed(7);
  const longitude = location.lng.toFixed(7);
  const query = `[out:json][timeout:20];nwr["shop"="alcohol"](around:${radius},${latitude},${longitude});out center tags;`;
  try {
    const payload = await Promise.race([
      (async () => {
        const response = await fetch(ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', Accept: 'application/json' },
          body: new URLSearchParams({ data: query }).toString(),
          signal: controller.signal, cache: 'no-store', credentials: 'omit',
        });
        if (!response.ok) {
          throw new StoreSearchError('The free store service is busy or unavailable. Please try again in a moment.');
        }
        return response.json();
      })(),
      interrupted,
    ]);
    if (signal?.aborted) throw cancelled();
    if (!Array.isArray(payload?.elements) || text(payload.remark)) {
      throw new StoreSearchError('The free store service could not finish this search. Try a smaller radius or try again later.');
    }
    return normalize(payload.elements, location, radius);
  } catch (error) {
    if (signal?.aborted) throw cancelled();
    if (timedOut) throw new StoreSearchError('The free store search took too long. Try a smaller radius or try again later.');
    if (error instanceof StoreSearchError) throw error;
    throw new StoreSearchError('Nearby stores could not be loaded from OpenStreetMap. Check your connection and try again.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    controller.signal.removeEventListener('abort', onAbort);
  }
}
