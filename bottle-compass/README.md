# Bottle Compass — 3D navigation PWA

A mobile-first, full-screen map with a procedural Three.js bottle compass and an optional rear-camera direction overlay. Runs as static HTML/CSS/ES modules at `https://kalashnandal.co.in/bottle-compass/`. No build step, backend, account, paid API or API key is required.

## Run

From the repository root, run `python -m http.server 3000 --bind 0.0.0.0`, then open `/bottle-compass/`. HTTPS is required for phone permissions and installation; localhost counts as secure for development. The pinned Three.js modules and their MIT license are vendored inside the app, so the folder can also be hosted independently.

Explore demo uses three fictional stores, an illustrative map and an example Delhi coordinate. It makes no real store or map-tile requests. Actual 3D renders offline after the first complete visit. A directional SVG bottle keeps the app usable when WebGL is unsupported or lost.

## Free maps and store data

`free-map.mjs` implements Web Mercator, viewport tile loading, pointer/keyboard panning, zoom, recentering and selectable numbered markers. Live tiles come from `tile.openstreetmap.org`; attribution remains visible. Only the visible viewport is loaded. Tiles are never downloaded for offline use or put in the service-worker cache. Browser HTTP caching remains normal. Respect [OSM tile policy](https://operations.osmfoundation.org/policies/tiles/).

`stores.mjs` sends one bounded public Overpass query for `shop=alcohol` within 1/3/5 km. It normalizes node/way/relation centres, validates coordinates, sorts direct distances, deduplicates nearby same-name geometry, and shows up to 20 stores. Cancellation, timeout and busy-server states are handled without automatic retry loops. App searches on request and after moving 300 m with at least 60 seconds since the previous attempt. Missing OSM coverage and unverified opening hours are stated honestly.

The app makes no Google Maps API calls. Walking directions open a normal external Google Maps URL. Earlier `maps.mjs`/`config.mjs` adapters remain as legacy source only and are not imported or cached by this version.

## 3D, sensors and camera

`bottle-scene.mjs` creates the amber bottle, printed label, brass ring, lighting and compass ticks procedurally using MIT-licensed Three.js. It caps pixel ratio and frame rate, supports reduced motion, pauses hidden rendering, disposes GPU resources and falls back on context loss. The bottle neck points to the selected destination relative to the applicable phone heading; a paused or north-up view is labelled.

`orientation.mjs` requests iOS permission directly from a button gesture, accepts absolute Android orientation or an Apple compass north reference, and computes earth-space rays from Rz(alpha)Rx(beta)Ry(gamma). It distinguishes the flat screen-top heading from the upright outward rear-camera heading. iOS relative-alpha startup may require holding the phone flat once to establish north before raising it. Screen rotation, invalid accuracy, permission races and lifecycle cleanup are tested. Relative readings alone never establish geographic north.

`camera.mjs` requests a real rear-preferred video stream without audio. Frames are displayed locally and are not analyzed, recorded, stored or uploaded. Every stream track is stopped on leaving/hiding camera mode. Only a verified rear-facing camera and a near-horizon, level pose can display the geographic beacon; front/unknown camera alignment remains a preview. Angular field-of-view projection is approximate, not visual world tracking or indoor positioning. The overlay never represents a safe walking path. GPS older than two minutes pauses target guidance.

Tipsy mode adds optional ambient effects. It leaves the actual bearing and controls intact and respects reduced-motion preferences.

## Install and update

The manifest provides a stable app ID, standalone launch, PNG icons, maskable icon and Apple touch icon. Android Chromium can show a native install prompt; the Install button also explains manual browser-menu installation. On iPhone, use Safari → Share → Add to Home Screen → Add.

`sw.js` caches versioned static shell files and the two local Three modules. Public service traffic, map tiles, camera data and location/search responses bypass the cache. Updates wait for **Update app** or for all old app windows to close. The 3D release uses `bottle-compass-shell-v2-3d`; bump the version for future changed shell assets. Other website routes and Never Again caches are untouched.

## Validation

- `node --test bottle-compass/tests/*.test.mjs`
- `python bottle-compass/tests/browser_checks.py`

Browser checks require Python Playwright and Chromium. They render actual WebGL with software GL, use Chromium’s camera test feed, simulate GPS/orientation and intercept public-service HTTP. Coverage includes selection, sanitization, map/camera switching, camera track cleanup, pose/front-camera gating, permission denial, stale fixes, request races, install controls, actual service-worker offline reload with Three files, and a WebGL fallback. Layouts are checked down to 320 px.

Physical iOS/Android sensor calibration, phone camera field of view and home-screen installation still need device checks. No automated result is presented as a physical-device test. Public OSM services have no app-specific SLA; deployment must follow their policies and request limits.
