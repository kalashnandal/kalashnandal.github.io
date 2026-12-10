# Bottle Compass

A mobile-first nearby liquor-store finder, built alongside Never Again. Static HTML, CSS and ES modules; no build step or backend. Intended route: `https://kalashnandal.co.in/bottle-compass/`.

## Run

From the repository root:

```sh
python -m http.server 3000 --bind 0.0.0.0
```

Open `/bottle-compass/`. **Explore the demo** works without an API key, location permission or Google requests. Its map and three stores are explicitly fictional.

## Google Maps

`config.mjs` reads the key from the existing sibling `../never-again/index.html` page at runtime, without executing that page or publishing another copy of its browser-restricted key. Keep both apps on the same website; future key rotations in Never Again carry through automatically. The page lookup uses `no-store` and the service worker does not cache it. Maps JavaScript API and Places API (New), with billing enabled, are required. The existing allowed referrer `https://kalashnandal.co.in/*` covers this sibling app. The key’s restrictions have not been changed. To test live results on localhost or a Cloud preview, serve the existing Never Again page too and add the precise testing origin to the key’s website restrictions in Google Cloud. Keep the live-domain restrictions and API restrictions in place.

Nearby Search requests at most 20 `liquor_store` results within the chosen radius, ranked by distance, and requests identity/location/business-status fields. Permanently closed or invalid-coordinate results are excluded. Temporary closures are labelled. Opening hours and ratings are not requested. No claim that a store is open is made. Calls are billable under Google’s current pricing; the app searches on request and after moving more than 300 m with at least 60 seconds since the previous search. GPS updates otherwise recalculate distance locally.

The map uses `DEMO_MAP_ID` for Advanced Markers. Replace it in `maps.mjs` with a production JavaScript Map ID when preparing a production deployment. Attribution is visible on the map and beside independent Places content.

## Compass and permissions

Location and sensor access require HTTPS (localhost also counts). Both start from explicit buttons. On iOS, the compass button requests Device Orientation permission. On Android, only absolute orientation events identify north; relative orientation is ignored. Unsupported/denied/no-signal devices retain a clearly labelled north-up geographic bearing and Google Maps directions.

Hold the phone flat. Sensor readings account for screen rotation, with smooth angle wrapping at north. Apple compass accuracy warnings are shown when available. Geographic distances are straight-line distances. The arrow points directly toward a store; Google Maps supplies the walking route. Location older than two minutes pauses compass guidance until a fresh fix arrives. Watching and listeners are removed when leaving the page.

The app keeps no location history, analytics, or server database. Only live map/place requests send the current search area to Google. See `privacy.html` and `terms.html`.

## Install from the website

Serve the app over HTTPS at `/bottle-compass/`. The web manifest provides a stable app ID, standalone launch, 192/512 px icons, a maskable Android icon and an Apple touch icon. Tap **Install app**: supported Chromium browsers show the native install prompt when ready; otherwise the app explains the browser-menu steps. On iPhone, open in Safari, use **Share → Add to Home Screen**, and keep **Open as Web App** enabled when shown. No app store package is needed.

`sw.js` caches only this app’s static shell, icons and two optional generated WebP illustrations. After the first successful visit, the app launches and the demo works offline. Live Maps and Places traffic bypasses the cache; nearby search needs internet. Updates wait until the user taps **Update app** or closes all app windows. Bump `CACHE_NAME` in `sw.js` whenever releasing changed shell assets so each worker keeps a coherent version. Caches from Never Again and other website routes are untouched.

The two Indian theka illustrations in `images/` were generated for the app and optimized to WebP (about 365 KB combined). They appear in the welcome map panel with an explicit AI illustration label and are replaced by the live map or demo map.

## Verify

```sh
node --test bottle-compass/tests/*.test.mjs
python bottle-compass/tests/browser_checks.py
```

Browser checks require the Python `playwright` package and Chromium (system `/usr/bin/chromium` is used when available). These tests simulate Google responses, location, and compass events; they do not spend Maps quota. A physical iOS and Android check on the allowed HTTPS domain is still needed to verify actual hardware and browser permission behavior.

Browser coverage includes offline reload via the actual service worker, manifest/icons, native install prompting and manual iPhone/Android guidance. Physical home-screen installation and hardware sensor checks on the allowed HTTPS domain remain part of release validation.
