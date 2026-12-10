import * as THREE from './vendor/three.module.min.js';

const RAD = Math.PI / 180;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** A procedural 3D direction instrument; no downloaded model or texture assets. */
export function createBottleScene({ canvas, fallback, onStatus = () => {}, windowObject = window }) {
  const documentObject = canvas.ownerDocument;
  const reducedQuery = windowObject.matchMedia?.('(prefers-reduced-motion: reduce)');
  const nav = { bearing: 32, heading: null, pitch: 0, roll: 0, active: false, mode: 'map', tipsy: false };
  let destroyed = false;
  let lost = false;
  let frameId = null;
  let renderer;
  let resizeObserver;
  let previousFrame = 0;
  let currentYaw = -32 * RAD;
  let currentNorthYaw = 0;
  const owned = new Set();
  const own = (resource) => { owned.add(resource); return resource; };
  const reduced = () => nav.reducedMotion ?? reducedQuery?.matches ?? false;
  const relativeBearing = () => (Number.isFinite(nav.bearing) ? nav.bearing : 0) - (Number.isFinite(nav.heading) ? nav.heading : 0);

  function updateFallback() {
    if (!fallback) return;
    const symbol = fallback.querySelector('[data-bottle-symbol]');
    if (symbol) symbol.style.transform = `rotate(${relativeBearing()}deg)`;
    fallback.setAttribute('aria-label', nav.active
      ? `Bottle compass, ${Math.round(((relativeBearing() % 360) + 360) % 360)} degrees clockwise from the top of the screen.`
      : 'Bottle compass preview. Select a store to point the way.');
  }

  function showFallback(message) {
    canvas.hidden = true;
    if (fallback) {
      if (!fallback.querySelector('[data-bottle-symbol]')) {
        fallback.innerHTML = `<svg viewBox="0 0 320 320" width="100%" height="100%" aria-hidden="true"><defs><linearGradient id="bottle-fallback-glass" x1="0" x2="1"><stop stop-color="#65270f"/><stop offset=".38" stop-color="#d29640"/><stop offset=".64" stop-color="#6c2b13"/><stop offset="1" stop-color="#e5ad5c"/></linearGradient></defs><circle cx="160" cy="160" r="126" fill="#251d24" fill-opacity=".8" stroke="#b78c53"/><circle cx="160" cy="160" r="113" fill="none" stroke="#b78c53" stroke-opacity=".4" stroke-dasharray="1 9"/><g data-bottle-symbol style="transform-origin:160px 160px"><path d="M145 58h30v63l21 24v90q0 20-20 20h-32q-20 0-20-20v-90l21-24Z" fill="url(#bottle-fallback-glass)" stroke="#e8bd76" stroke-width="1.5"/><rect x="143" y="50" width="34" height="18" rx="4" fill="#c99a50"/><rect x="125" y="158" width="70" height="62" rx="2" fill="#f5ead0"/><text x="160" y="180" text-anchor="middle" font-family="Georgia,serif" font-size="11" fill="#382722">BOTTLE</text><text x="160" y="195" text-anchor="middle" font-family="Arial,sans-serif" font-size="7" fill="#7c4f2b" letter-spacing="2">COMPASS</text><path d="m160 32-8 12h16Z" fill="#e8b466"/></g><text x="160" y="23" text-anchor="middle" fill="#f4d8a1" font-family="Arial,sans-serif" font-size="10">N</text></svg>`;
      }
      fallback.hidden = false;
      updateFallback();
    }
    onStatus({ state: 'fallback', message });
  }

  try {
    renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' });
  } catch {
    showFallback('3D is unavailable on this device. The bottle direction still works.');
    return {
      setNavigation(value = {}) { Object.assign(nav, value); updateFallback(); },
      destroy() { destroyed = true; fallback?.replaceChildren(); },
    };
  }

  canvas.hidden = false;
  if (fallback) fallback.hidden = true;
  renderer.setPixelRatio(Math.min(windowObject.devicePixelRatio || 1, 1.5));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(39, 1, 0.1, 60);
  camera.position.set(0, 5.8, 6.8);
  camera.lookAt(0, 0.12, 0);
  const instrument = new THREE.Group();
  scene.add(instrument);

  scene.add(new THREE.HemisphereLight(0xfff3db, 0x282037, 2.1));
  const key = new THREE.DirectionalLight(0xffe1ad, 3.0);
  key.position.set(-3, 7, 4);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xe4edff, 1.8);
  fill.position.set(4, 3, -2);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffb95d, 2.3);
  rim.position.set(-1, 2, -5);
  scene.add(rim);

  const brass = own(new THREE.MeshStandardMaterial({ color: 0xc4a168, metalness: 0.65, roughness: 0.29 }));
  const warmBrass = own(new THREE.MeshStandardMaterial({ color: 0xe3bf7a, metalness: 0.45, roughness: 0.25 }));
  const engraved = own(new THREE.MeshStandardMaterial({ color: 0x7e5c37, metalness: 0.4, roughness: 0.43 }));
  const amberGlass = own(new THREE.MeshPhysicalMaterial({
    color: 0x60300f, roughness: 0.12, metalness: 0.02,
    clearcoat: 1, clearcoatRoughness: 0.1, transparent: true, opacity: 0.83,
    emissive: 0x221000, emissiveIntensity: 0.1,
  }));
  const liquidMaterial = own(new THREE.MeshStandardMaterial({
    color: 0x783b0d, roughness: 0.2, metalness: 0.1, transparent: true, opacity: 0.7,
    emissive: 0x331600, emissiveIntensity: 0.1,
  }));

  const mesh = (geometry, material, parent = instrument) => {
    const object = new THREE.Mesh(own(geometry), material);
    parent.add(object);
    return object;
  };
  const ring = new THREE.Group();
  instrument.add(ring);
  for (const [radius, tube, y, material] of [[2.16, 0.035, -0.24, brass], [1.99, 0.013, -0.22, warmBrass], [2.26, 0.009, -0.24, engraved]]) {
    const circle = mesh(new THREE.TorusGeometry(radius, tube, 8, 100), material, ring);
    circle.rotation.x = Math.PI / 2;
    circle.position.y = y;
  }
  const plate = mesh(new THREE.CircleGeometry(2.13, 80), own(new THREE.MeshBasicMaterial({ color: 0x241b23, transparent: true, opacity: 0.66, depthWrite: false })), ring);
  plate.rotation.x = -Math.PI / 2;
  plate.position.y = -0.27;

  const tickSmall = own(new THREE.BoxGeometry(0.012, 0.012, 0.065));
  const tickLarge = own(new THREE.BoxGeometry(0.025, 0.018, 0.15));
  for (let tick = 0; tick < 72; tick += 1) {
    const angle = tick * Math.PI / 36;
    const major = tick % 9 === 0;
    const object = new THREE.Mesh(major ? tickLarge : tickSmall, major ? warmBrass : brass);
    object.position.set(Math.sin(angle) * 2.075, -0.21, -Math.cos(angle) * 2.075);
    object.rotation.y = -angle;
    ring.add(object);
  }

  function textSprite(text, color, scale = 0.28) {
    const image = documentObject.createElement('canvas');
    image.width = 128; image.height = 128;
    const paint = image.getContext('2d');
    paint.font = '500 68px Georgia, serif';
    paint.textAlign = 'center'; paint.textBaseline = 'middle'; paint.fillStyle = color;
    paint.fillText(text, 64, 68);
    const texture = own(new THREE.CanvasTexture(image));
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = own(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, opacity: 0.9 }));
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(scale, scale, 1);
    ring.add(sprite);
    return sprite;
  }
  [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(([label, degrees]) => {
    const sprite = textSprite(label, label === 'N' ? '#f1c781' : '#c3a16c', label === 'N' ? 0.32 : 0.27);
    sprite.position.set(Math.sin(degrees * RAD) * 2.43, -0.06, -Math.cos(degrees * RAD) * 2.43);
  });

  const bottleHeading = new THREE.Group();
  instrument.add(bottleHeading);
  const bottle = new THREE.Group();
  bottle.rotation.x = -Math.PI / 2;
  bottle.position.set(0, 0.31, 0.05);
  bottleHeading.add(bottle);
  const profile = [
    [0, -1.72], [0.35, -1.72], [0.48, -1.67], [0.54, -1.55],
    [0.55, -1.37], [0.55, 0.56], [0.53, 0.75], [0.46, 0.91],
    [0.33, 1.08], [0.24, 1.24], [0.235, 1.79], [0.25, 1.83],
    [0.25, 1.92], [0, 1.92],
  ].map(([radius, height]) => new THREE.Vector2(radius, height));
  mesh(new THREE.LatheGeometry(profile, 56), amberGlass, bottle);
  const liquidProfile = [[0, -1.62], [0.38, -1.62], [0.49, -1.5], [0.49, 0.53], [0.43, 0.76], [0, 0.76]].map(([r, y]) => new THREE.Vector2(r, y));
  mesh(new THREE.LatheGeometry(liquidProfile, 40), liquidMaterial, bottle);
  const baseBand = mesh(new THREE.TorusGeometry(0.49, 0.025, 8, 48), warmBrass, bottle);
  baseBand.rotation.x = Math.PI / 2; baseBand.position.y = -1.61;
  const cap = mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.27, 40), brass, bottle);
  cap.position.y = 1.95;
  for (let ridge = 0; ridge < 5; ridge += 1) {
    const groove = mesh(new THREE.TorusGeometry(0.271, 0.008, 4, 40), warmBrass, bottle);
    groove.rotation.x = Math.PI / 2; groove.position.y = 1.85 + ridge * 0.046;
  }

  const labelCanvas = documentObject.createElement('canvas');
  labelCanvas.width = 1024; labelCanvas.height = 640;
  const print = labelCanvas.getContext('2d');
  print.fillStyle = '#f3e5c7'; print.fillRect(0, 0, 1024, 640);
  for (const center of [256, 768]) {
    print.strokeStyle = '#b18a46'; print.lineWidth = 3;
    print.strokeRect(center - 226, 25, 452, 590);
    print.strokeRect(center - 215, 36, 430, 568);
    print.textAlign = 'center'; print.fillStyle = '#472e23';
    print.font = '16px Arial'; print.fillText('FOLLOW GOOD SPIRITS', center, 99);
    print.font = '66px Georgia'; print.fillText('BOTTLE', center, 214);
    print.font = '34px Georgia'; print.fillText('COMPASS', center, 273);
    print.strokeStyle = '#a77d3f'; print.lineWidth = 2;
    print.beginPath(); print.moveTo(center - 140, 310); print.lineTo(center + 140, 310); print.stroke();
    print.font = '19px Arial'; print.fillStyle = '#86633a'; print.fillText('LOCAL DISCOVERIES', center, 358);
    print.beginPath();
    print.moveTo(center, 398); print.lineTo(center + 16, 429); print.lineTo(center, 461); print.lineTo(center - 16, 429); print.closePath();
    print.fillStyle = '#a9672b'; print.fill();
    print.font = '16px Arial'; print.fillStyle = '#86633a'; print.fillText('EST. 2026 · FIND YOUR LOCAL', center, 539);
  }
  const labelTexture = own(new THREE.CanvasTexture(labelCanvas));
  labelTexture.colorSpace = THREE.SRGBColorSpace;
  labelTexture.wrapS = THREE.RepeatWrapping;
  labelTexture.offset.x = 0.25;
  labelTexture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const labelMaterial = own(new THREE.MeshBasicMaterial({ map: labelTexture, toneMapped: false }));
  const label = mesh(new THREE.CylinderGeometry(0.555, 0.555, 1.39, 56, 1, true), labelMaterial, bottle);
  label.position.y = -0.3;
  for (const y of [-1.0, 0.4]) {
    const edging = mesh(new THREE.TorusGeometry(0.557, 0.009, 5, 48), warmBrass, bottle);
    edging.rotation.x = Math.PI / 2; edging.position.y = y;
  }

  const direction = mesh(new THREE.ConeGeometry(0.13, 0.28, 3), own(new THREE.MeshBasicMaterial({ color: 0xf4c476 })), bottleHeading);
  direction.position.set(0, -0.05, -2.33);
  direction.rotation.x = -Math.PI / 2;

  const shadowCanvas = documentObject.createElement('canvas');
  shadowCanvas.width = 128; shadowCanvas.height = 128;
  const shade = shadowCanvas.getContext('2d');
  const gradient = shade.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(8,4,9,.58)'); gradient.addColorStop(1, 'rgba(8,4,9,0)');
  shade.fillStyle = gradient; shade.fillRect(0, 0, 128, 128);
  const shadowTexture = own(new THREE.CanvasTexture(shadowCanvas));
  const shadow = mesh(new THREE.PlaneGeometry(2.2, 4.7), own(new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false })), bottleHeading);
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = -0.19;

  const bubbleGeometry = own(new THREE.SphereGeometry(0.035, 8, 6));
  const bubbleMaterial = own(new THREE.MeshBasicMaterial({ color: 0xd1a25f, transparent: true, opacity: 0.48 }));
  const bubbles = Array.from({ length: 7 }, (_, index) => {
    const bubble = new THREE.Mesh(bubbleGeometry, bubbleMaterial);
    bubble.visible = false;
    bubble.userData.phase = index / 7;
    instrument.add(bubble);
    return bubble;
  });

  function draw(time = 0) {
    if (destroyed || lost || documentObject.hidden) return;
    const delta = previousFrame ? Math.min((time - previousFrame) / 1000, 0.08) : 1 / 60;
    previousFrame = time;
    const smoothing = reduced() ? 1 : 1 - Math.exp(-delta * 10);
    const target = -relativeBearing() * RAD;
    const north = (Number.isFinite(nav.heading) ? nav.heading : 0) * RAD;
    currentYaw += wrap(target - currentYaw) * smoothing;
    currentNorthYaw += wrap(north - currentNorthYaw) * smoothing;
    bottleHeading.rotation.y = currentYaw;
    ring.rotation.y = currentNorthYaw;
    const seconds = time / 1000;
    bottle.position.y = 0.31 + (reduced() ? 0 : Math.sin(seconds * 1.3) * 0.035);
    // Very small instrument tilt; the destination yaw is never drunkenly distorted.
    instrument.rotation.z = clamp(Number(nav.roll) || 0, -35, 35) * RAD * 0.035;
    instrument.rotation.x = clamp(Number(nav.pitch) || 0, -60, 60) * RAD * 0.025;
    direction.visible = nav.active;
    bubbles.forEach((bubble, index) => {
      bubble.visible = nav.tipsy;
      const progress = reduced() ? bubble.userData.phase : (seconds * 0.11 + bubble.userData.phase) % 1;
      const angle = index * 2.4;
      bubble.position.set(Math.cos(angle) * (1.4 + progress * 0.5), -0.1 + progress * 1.1, Math.sin(angle) * 1.7);
      bubble.scale.setScalar(0.7 + progress * 0.9);
    });
    renderer.render(scene, camera);
  }

  function stopLoop() {
    if (frameId !== null) windowObject.cancelAnimationFrame(frameId);
    frameId = null; previousFrame = 0;
  }
  function loop(time) {
    frameId = null;
    if (previousFrame && time - previousFrame < 32 && !reduced()) {
      frameId = windowObject.requestAnimationFrame(loop);
      return;
    }
    draw(time);
    if (!destroyed && !lost && !documentObject.hidden && !reduced()) frameId = windowObject.requestAnimationFrame(loop);
  }
  function startLoop() {
    if (destroyed || lost || documentObject.hidden) return;
    if (reduced()) draw(windowObject.performance?.now() ?? 0);
    else if (frameId === null) frameId = windowObject.requestAnimationFrame(loop);
  }
  function resize() {
    if (destroyed || lost) return;
    const bounds = canvas.getBoundingClientRect();
    const width = Math.max(1, Math.round(bounds.width || canvas.parentElement?.clientWidth || 320));
    const height = Math.max(1, Math.round(bounds.height || canvas.parentElement?.clientHeight || 320));
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    draw(windowObject.performance?.now() ?? 0);
  }
  function visibilityChanged() { if (documentObject.hidden) stopLoop(); else { resize(); startLoop(); } }
  function motionChanged() { stopLoop(); startLoop(); }
  function contextLost(event) {
    event.preventDefault(); lost = true; stopLoop();
    showFallback('3D paused. Your device’s compass direction is still available.');
  }
  function contextRestored() {
    if (destroyed) return;
    lost = false; canvas.hidden = false; if (fallback) fallback.hidden = true;
    resize(); startLoop(); onStatus({ state: 'ready', message: '3D bottle compass ready.' });
  }
  canvas.addEventListener('webglcontextlost', contextLost);
  canvas.addEventListener('webglcontextrestored', contextRestored);
  documentObject.addEventListener('visibilitychange', visibilityChanged);
  windowObject.addEventListener('resize', resize);
  reducedQuery?.addEventListener?.('change', motionChanged);
  const Observer = windowObject.ResizeObserver;
  if (Observer) { resizeObserver = new Observer(resize); resizeObserver.observe(canvas); }
  resize(); startLoop();
  onStatus({ state: 'ready', message: '3D bottle compass ready.' });

  return {
    setNavigation(value = {}) {
      if (destroyed) return;
      Object.assign(nav, value);
      if (!Number.isFinite(nav.bearing)) nav.bearing = 0;
      updateFallback();
      if (reduced()) draw(windowObject.performance?.now() ?? 0);
      else startLoop();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true; stopLoop(); resizeObserver?.disconnect();
      canvas.removeEventListener('webglcontextlost', contextLost);
      canvas.removeEventListener('webglcontextrestored', contextRestored);
      documentObject.removeEventListener('visibilitychange', visibilityChanged);
      windowObject.removeEventListener('resize', resize);
      reducedQuery?.removeEventListener?.('change', motionChanged);
      for (const resource of owned) resource.dispose?.();
      renderer.dispose(); scene.clear();
    },
  };
}
