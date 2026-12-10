/* Cache the self-contained app shell; never cache live map or location data. */
'use strict';

const CACHE_PREFIX = 'bottle-compass-';
const CACHE_NAME = `${CACHE_PREFIX}shell-v3-google-bottle`;
const APP_ROOT = new URL('./', self.location.href);
const CORE_ASSETS = [
  './', './index.html', './style.css', './app.mjs', './compass.mjs',
  './orientation.mjs', './camera.mjs', './google-map.mjs', './maps.mjs', './config.mjs',
  './bottle-scene.mjs', './pwa.mjs', './manifest.webmanifest',
  './icon.svg', './privacy.html', './terms.html',
  './icons/icon-192.png', './icons/icon-512.png',
  './icons/icon-maskable-512.png', './icons/apple-touch-icon.png',
  './vendor/three.module.min.js', './vendor/three.core.min.js', './vendor/LICENSE-three.txt',
].map((path) => new URL(path, APP_ROOT).href);
const OPTIONAL_ASSETS = [
  './images/theka-evening.webp', './images/theka-detail.webp',
].map((path) => new URL(path, APP_ROOT).href);
const STATIC_ASSETS = new Set([...CORE_ASSETS, ...OPTIONAL_ASSETS]);
const INDEX_URL = new URL('./index.html', APP_ROOT).href;

function cacheable(response) {
  return response?.ok && !response.redirected && response.type !== 'opaque' && response.type !== 'opaqueredirect';
}

async function installAsset(cache, url) {
  // Bypass the HTTP cache so every new worker installs one complete release.
  const response = await fetch(new Request(url, { cache: 'reload' }));
  if (!cacheable(response)) throw new Error('An app file could not be cached.');
  await cache.put(url, response);
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(CORE_ASSETS.map((url) => installAsset(cache, url)));
    // Decorative images may be absent during a build; the shell still installs.
    await Promise.allSettled(OPTIONAL_ASSETS.map((url) => installAsset(cache, url)));
  })());
  // Updates wait until the page offers the user a refresh action.
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING' || event.data?.type === 'SKIP_WAITING') {
    event.waitUntil(self.skipWaiting());
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function shellResponse(request, url, navigation) {
  const key = `${url.origin}${url.pathname}`;
  const cache = await caches.open(CACHE_NAME);
  const allowed = STATIC_ASSETS.has(key);
  if (allowed) {
    const cached = await cache.match(key);
    if (cached) return cached;
  }
  try {
    const response = await fetch(request);
    if (allowed && cacheable(response)) await cache.put(key, response.clone());
    return response;
  } catch (error) {
    if (navigation) {
      const shell = await cache.match(INDEX_URL);
      if (shell) return shell;
      return new Response('Bottle Compass is offline. Reconnect once to install the app files.', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== APP_ROOT.origin || !url.pathname.startsWith(APP_ROOT.pathname)) return;
  const key = `${url.origin}${url.pathname}`;
  const navigation = request.mode === 'navigate';
  // Other apps, live search responses and external map tiles bypass the worker.
  if (!navigation && !STATIC_ASSETS.has(key)) return;
  event.respondWith(shellResponse(request, url, navigation));
});
