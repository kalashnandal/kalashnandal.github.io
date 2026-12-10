# Bottle Compass — 3D navigation PWA

A mobile-first, full-screen map with a procedural Three.js bottle compass and an optional rear-camera direction overlay. Runs as static HTML/CSS/ES modules at `https://kalashnandal.co.in/bottle-compass/`. No build step, backend or account is required. It reuses the Google Maps setup already configured for Never Again.

## Run

From the repository root, run `python -m http.server 3000 --bind 0.0.0.0`, then open `/bottle-compass/`. HTTPS is required for phone permissions and installation; localhost counts as secure for development. The pinned Three.js modules and their MIT license are vendored inside the app, so the folder can also be hosted independently.

Explore demo uses three fictional stores, an illustrative map and an example Delhi coordinate. It makes no real store or map-tile requests. Actual 3D renders offline after the first complete visit. A directional SVG bottle keeps the app usable when WebGL is unsupported or lost.

## Google Maps and Places

`config.mjs` reads the existing browser-restricted key from the sibling Never Again app at `../never-again/index.html`. The same Google Cloud project supplies Maps JavaScript API and Places API (New). Key rotation remains centralized in Never Again. The existing allowed referrer `https://kalashnandal.co.in/*` covers this app. Requests follow the project’s existing billing and quota settings; this app does not change restrictions or create a new key.

`google-map.mjs` loads the Google map on app open and queues the latest marker state until it is ready. The map uses Google’s dark color scheme, supported native attribution, pan/zoom/recenter controls and numbered Advanced Markers. Its viewport reserves space above the floating destination panel so the Google logo and copyright remain unobscured. A clearly labelled original illustration supports loading, offline launch and fictional demo markers; it is never used to plot real search results.

`maps.mjs` uses `Place.searchNearby` for up to 20 `liquor_store` results within the selected radius, ranked by geographic distance. It requests basic name/address/location/business-status fields, excludes permanently closed entries and labels temporary closures. Opening hours and ratings are not requested. The app searches on request and after moving 300 m with at least 60 seconds since the previous attempt. Invalidated results cannot overwrite a newer search, even though a dispatched Google Places request itself cannot be cancelled.

Google Maps attribution is visible beside independent Places content, including camera and drawer views. Returned provider attributions are rendered with safe links. Walking directions include the selected Google place ID.

## 3D, sensors and camera

`bottle-scene.mjs` creates the amber bottle, printed label, brass ring, lighting and compass ticks procedurally using MIT-licensed Three.js. It caps pixel ratio and frame rate, supports reduced motion, pauses hidden rendering, disposes GPU resources and falls back on context loss. The bottle neck points to the selected destination relative to the applicable phone heading; a paused or north-up view is labelled.

`orientation.mjs` requests iOS permission directly from a button gesture, accepts absolute Android orientation or an Apple compass north reference, and computes earth-space rays from Rz(alpha)Rx(beta)Ry(gamma). It distinguishes the flat screen-top heading from the upright outward rear-camera heading. iOS relative-alpha startup may require holding the phone flat once to establish north before raising it. Screen rotation, invalid accuracy, permission races and lifecycle cleanup are tested. Relative readings alone never establish geographic north.

`camera.mjs` requests a real rear-preferred video stream without audio. Frames are displayed locally and are not analyzed, recorded, stored or uploaded. Every stream track is stopped on leaving/hiding camera mode. Only a verified rear-facing camera and a near-horizon, level pose can display the geographic beacon; front/unknown camera alignment remains a preview. Angular field-of-view projection is approximate, not visual world tracking or indoor positioning. The overlay never represents a safe walking path. GPS older than two minutes pauses target guidance.

Tipsy mode adds optional ambient effects. It leaves the actual bearing and controls intact and respects reduced-motion preferences.

## Install and update

The manifest provides a stable app ID, standalone launch, PNG icons, maskable icon and Apple touch icon. Android Chromium can show a native install prompt; the Install button also explains manual browser-menu installation. On iPhone, use Safari → Share → Add to Home Screen → Add.

`sw.js` caches versioned static shell files and the two local Three modules. Google Maps scripts/tiles, camera data and Places responses bypass the cache. The shared key lookup uses no-store and is not cached. Updates wait for **Update app** or for all old app windows to close. The 3D release uses `bottle-compass-shell-v3-google-bottle`; bump the version for future changed shell assets. Other website routes and Never Again caches are untouched.

## Validation

- `node --test bottle-compass/tests/*.test.mjs`
- `python bottle-compass/tests/browser_checks.py`

Browser checks require Python Playwright and Chromium. They render actual WebGL with software GL, use Chromium’s camera test feed, simulate GPS/orientation and mock the Google Maps/Places boundary. Coverage includes selection, sanitization, map/camera switching, camera track cleanup, pose/front-camera gating, permission denial, stale fixes, request races, install controls, actual service-worker offline reload with Three files, and a WebGL fallback. Layouts are checked down to 320 px.

Physical iOS/Android sensor calibration, phone camera field of view and home-screen installation still need device checks. No automated result is presented as a physical-device test. Google API behavior must be checked on the allowed HTTPS domain; local and preview origins need their own allowlisting for live calls.

The app icon and header mark show an amber bottle inside a brass compass ring. All PNG sizes, the SVG favicon and the Apple touch icon share that design; icon URLs carry a version to refresh browser caches.
