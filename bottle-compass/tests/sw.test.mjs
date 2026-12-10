import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
const ROOT = 'https://example.com/bottle-compass/';
const absolute = (path) => new URL(path, ROOT).href;
const keyOf = (value) => typeof value === 'string' ? value : value.url;

function worker() {
  const handlers = new Map();
  const stores = new Map();
  const requests = [];
  const failures = new Set();
  const statuses = new Map();
  const deleted = [];
  let offline = false;
  let claims = 0;
  let skips = 0;
  const caches = {
    async open(name) {
      if (!stores.has(name)) {
        const entries = new Map();
        stores.set(name, {
          entries,
          async put(key, response) { entries.set(keyOf(key), response.clone()); },
          async match(key) { return entries.get(keyOf(key))?.clone(); },
        });
      }
      return stores.get(name);
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { deleted.push(name); return stores.delete(name); },
  };
  const self = {
    location: { href: absolute('sw.js') },
    clients: { async claim() { claims++; } },
    async skipWaiting() { skips++; },
    addEventListener(name, handler) { handlers.set(name, handler); },
  };
  vm.runInNewContext(source, {
    self, caches, URL, Request, Response,
    async fetch(request) {
      const url = keyOf(request);
      requests.push({ url, cache: request.cache });
      if (offline || failures.has(url)) throw new TypeError('Offline');
      return new Response(`asset:${url}`, {
        status: statuses.get(url) || 200,
        headers: { 'Content-Type': url.endsWith('.html') || url.endsWith('/') ? 'text/html' : 'application/octet-stream' },
      });
    },
  });
  return {
    stores, requests, failures, statuses, deleted, caches,
    get claims() { return claims; },
    get skips() { return skips; },
    setOffline(value) { offline = value; },
    async event(name, data = {}) {
      const promises = [];
      handlers.get(name)({ ...data, waitUntil(promise) { promises.push(promise); } });
      await Promise.all(promises);
    },
    async fetch(path, { method = 'GET', mode = 'cors' } = {}) {
      let response;
      handlers.get('fetch')({
        request: { url: absolute(path), method, mode },
        respondWith(promise) { response = promise; },
      });
      return response === undefined ? undefined : await response;
    },
    async shellCache() {
      const name = (await caches.keys()).find((value) => value.startsWith('bottle-compass-shell-'));
      return name ? caches.open(name) : undefined;
    },
  };
}

test('installs the full local shell while absent optional images do not block installation', async () => {
  const sw = worker();
  sw.statuses.set(absolute('images/theka-evening.webp'), 404);
  sw.failures.add(absolute('images/theka-detail.webp'));
  await sw.event('install');
  const cache = await sw.shellCache();
  for (const file of [
    './', 'index.html', 'style.css', 'free-map.css', 'app.mjs', 'compass.mjs', 'pwa.mjs',
    'orientation.mjs', 'camera.mjs', 'free-map.mjs', 'stores.mjs', 'bottle-scene.mjs',
    'manifest.webmanifest', 'icon.svg', 'privacy.html', 'terms.html',
    'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
    'vendor/three.module.min.js', 'vendor/three.core.min.js', 'vendor/LICENSE-three.txt',
  ]) assert.ok(await cache.match(absolute(file)), `${file} is cached`);
  assert.equal(await cache.match(absolute('images/theka-evening.webp')), undefined);
  assert.equal(await cache.match(absolute('images/theka-detail.webp')), undefined);
  assert.ok(sw.requests.every((request) => request.url.startsWith(ROOT) && request.cache === 'reload'));
  assert.equal(sw.skips, 0, 'install leaves an update waiting');
});

test('rejects installation when a required shell file returns an HTTP error', async () => {
  const sw = worker();
  sw.statuses.set(absolute('app.mjs'), 503);
  await assert.rejects(sw.event('install'), /could not be cached/);
  const cache = await sw.shellCache();
  assert.equal(await cache.match(absolute('app.mjs')), undefined);
});

test('activation removes only outdated Bottle Compass caches and claims clients', async () => {
  const sw = worker();
  await sw.event('install');
  const current = (await sw.caches.keys())[0];
  await sw.caches.open('bottle-compass-shell-v0');
  await sw.caches.open('never-again-shell-v1');
  await sw.caches.open('another-app-v1');
  await sw.event('activate');
  assert.deepEqual(sw.deleted, ['bottle-compass-shell-v0']);
  assert.deepEqual(await sw.caches.keys(), [current, 'never-again-shell-v1', 'another-app-v1']);
  assert.equal(sw.claims, 1);
});

test('only an explicit update message asks the worker to skip waiting', async () => {
  const sw = worker();
  await sw.event('message', { data: { type: 'UNRELATED' } });
  assert.equal(sw.skips, 0);
  await sw.event('message', { data: { type: 'SKIP_WAITING' } });
  assert.equal(sw.skips, 1);
  await sw.event('message', { data: 'SKIP_WAITING' });
  assert.equal(sw.skips, 2);
});

test('serves cached app files and navigations offline without fetching a mixed release', async () => {
  const sw = worker();
  await sw.event('install');
  sw.setOffline(true);
  const before = sw.requests.length;
  const page = await sw.fetch('?from=installed', { mode: 'navigate' });
  assert.equal(await page.text(), `asset:${ROOT}`);
  const script = await sw.fetch('app.mjs?v=ignored-query');
  assert.equal(await script.text(), `asset:${absolute('app.mjs')}`);
  const privacy = await sw.fetch('privacy.html', { mode: 'navigate' });
  assert.equal(await privacy.text(), `asset:${absolute('privacy.html')}`);
  assert.equal(sw.requests.length, before);
});

test('leaves Google, API, unrelated routes, and non-GET requests to the network', async () => {
  const sw = worker();
  for (const path of [
    'https://maps.googleapis.com/maps/api/js?key=example',
    'https://places.googleapis.com/v1/places:searchNearby',
    '/never-again/app.js', '/bottle-compass-other/app.mjs',
    'api/stores', 'some-unlisted-file.json',
  ]) assert.equal(await sw.fetch(path), undefined);
  assert.equal(await sw.fetch('app.mjs', { method: 'POST' }), undefined);
  assert.equal(await sw.fetch('/never-again/', { mode: 'navigate' }), undefined);
  assert.equal(sw.requests.length, 0);
  assert.equal(sw.stores.size, 0);
});

test('falls back to the shell only for offline navigation within the app scope', async () => {
  const sw = worker();
  await sw.event('install');
  sw.setOffline(true);
  const response = await sw.fetch('some-route', { mode: 'navigate' });
  assert.equal(await response.text(), `asset:${absolute('index.html')}`);
  const cache = await sw.shellCache();
  assert.equal(await cache.match(absolute('some-route')), undefined);
  assert.equal(await sw.fetch('/another-app/', { mode: 'navigate' }), undefined);
});

test('caches successful allowlisted misses and never caches HTTP error responses', async () => {
  const sw = worker();
  // With no installation cache, optional images exercise the cache-miss path.
  sw.statuses.set(absolute('images/theka-evening.webp'), 404);
  const failed = await sw.fetch('images/theka-evening.webp');
  assert.equal(failed.status, 404);
  const cache = await sw.shellCache();
  assert.equal(await cache.match(absolute('images/theka-evening.webp')), undefined);
  const success = await sw.fetch('images/theka-detail.webp');
  assert.equal(success.status, 200);
  assert.ok(await cache.match(absolute('images/theka-detail.webp')));
  sw.setOffline(true);
  assert.equal((await sw.fetch('images/theka-detail.webp')).status, 200);
});

test('returns a useful offline response if the app shell was never installed', async () => {
  const sw = worker();
  sw.setOffline(true);
  const response = await sw.fetch('./', { mode: 'navigate' });
  assert.equal(response.status, 503);
  assert.match(await response.text(), /Reconnect once/);
});
