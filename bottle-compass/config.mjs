// Read the existing website configuration instead of publishing another key copy.
// Never Again stays the single source of truth for its browser-restricted key.
export async function readMapsKey(fetchPage = globalThis.fetch) {
  try {
    const response = await fetchPage(new URL('../never-again/index.html', import.meta.url), {
      cache: 'no-store', credentials: 'same-origin',
    });
    if (!response.ok) throw new Error();
    const source = await response.text();
    const key = source.match(/\bkey\s*:\s*["']([^"'\s]+)["']/)?.[1];
    if (!key) throw new Error();
    return key;
  } catch {
    throw new Error('The shared Google Maps configuration could not be loaded.');
  }
}
