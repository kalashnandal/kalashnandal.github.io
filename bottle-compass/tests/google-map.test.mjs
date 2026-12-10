import test from 'node:test';
import assert from 'node:assert/strict';
import { createStoreMap } from '../google-map.mjs';

class Element extends EventTarget {
  constructor(tag, doc) {
    super(); this.tagName = tag; this.ownerDocument = doc; this.style = {}; this.dataset = {};
    this.children = []; this.attributes = new Map(); this.hidden = false; this.classes = new Set();
    this.classList = {
      add: (...names) => names.forEach((name) => this.classes.add(name)),
      remove: (...names) => names.forEach((name) => this.classes.delete(name)),
      contains: (name) => this.classes.has(name),
      toggle: (name, enabled) => { if (enabled ?? !this.classes.has(name)) this.classes.add(name); else this.classes.delete(name); },
    };
  }
  set className(value) { this.classes = new Set(value.split(/\s+/).filter(Boolean)); }
  get className() { return [...this.classes].join(' '); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  append(...nodes) { nodes.forEach((node) => { node.remove?.(); node.parent = this; this.children.push(node); }); }
  replaceChildren(...nodes) { this.children.forEach((node) => { node.parent = null; }); this.children = []; this.append(...nodes); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((node) => node !== this); this.parent = null; }
  getBoundingClientRect() { return this.rect || { top: 0, left: 0, right: 390, bottom: 844, width: 390, height: 844 }; }
  get clientHeight() { return this.getBoundingClientRect().height; }
  get clientWidth() { return this.getBoundingClientRect().width; }
}

function fixture({ online = true, loadMaps: customLoad } = {}) {
  const win = new EventTarget();
  win.navigator = { onLine: online };
  const frames = new Map(); let frameId = 0;
  win.requestAnimationFrame = (callback) => { frames.set(++frameId, callback); return frameId; };
  win.cancelAnimationFrame = (id) => frames.delete(id);
  win.flushFrames = () => { for (const [id, callback] of frames) { frames.delete(id); callback(); } };
  const observers = [];
  win.ResizeObserver = class {
    constructor(callback) { this.callback = callback; this.targets = []; this.disconnected = false; observers.push(this); }
    observe(target) { this.targets.push(target); }
    disconnect() { this.disconnected = true; }
  };
  const doc = { defaultView: win, createElement: (tag) => new Element(tag, doc) };
  const container = new Element('div', doc);
  const panel = new Element('section', doc);
  panel.rect = { top: 560, bottom: 820, left: 18, right: 372, width: 354, height: 260 };
  doc.querySelector = (selector) => selector === '.bottom-cluster' ? panel : null;
  let resolveLoad, rejectLoad, loadCount = 0;
  const loading = new Promise((resolve, reject) => { resolveLoad = resolve; rejectLoad = reject; });
  const statuses = [], creations = [], renders = [];
  const calls = { recenter: 0, zoomIn: 0, zoomOut: 0, resize: 0, destroy: 0 };
  const selections = [];
  const adapter = { render: (...args) => renders.push(args) };
  for (const name of Object.keys(calls)) adapter[name] = () => { calls[name]++; };
  const map = createStoreMap(container, {
    loadMaps: () => { loadCount++; return customLoad ? customLoad() : loading; },
    makeGoogleMap: (canvas, options) => {
      assert.equal(canvas.hidden, false, 'Google initializes in a visible canvas');
      creations.push({ canvas, options }); return adapter;
    },
    onStatus: (status) => statuses.push(status), onSelect: (id) => selections.push(id),
  });
  const find = (className, node = container) => {
    const matches = node.classList.contains(className) ? [node] : [];
    return matches.concat(node.children.flatMap((child) => find(className, child)));
  };
  return { map, win, container, panel, statuses, creations, renders, calls, selections, observers, find,
    resolveLoad, rejectLoad, get loadCount() { return loadCount; } };
}

const DEMO = { lat: 28.6304, lng: 77.2177, demo: true };
const STORES = [
  { id: 'one', name: 'First Store', lat: 28.6321, lng: 77.2191 },
  { id: 'two', name: 'Second Store', lat: 28.6279, lng: 77.215 },
];

test('starts Google immediately and replays only the latest render when loading finishes', async () => {
  const f = fixture();
  assert.equal(f.loadCount, 1);
  assert.equal(f.statuses[0].state, 'loading');
  f.map.render(DEMO, STORES, 'one');
  f.map.render(DEMO, [STORES[1]], 'two', false);
  assert.equal(f.renders.length, 0);
  assert.equal(f.find('bc-map-marker').length, 1);
  f.resolveLoad(); await f.map.ready;
  assert.equal(f.creations.length, 1);
  assert.deepEqual(f.renders, [[DEMO, [STORES[1]], 'two', false]]);
  assert.equal(f.container.classList.contains('bc-google-map-ready'), true);
  assert.equal(f.statuses.at(-1).state, 'ready');
  assert.equal(f.find('bc-google-map-fallback')[0].hidden, true);
});

test('fallback markers are explicitly fictional, selectable, and styled without another stylesheet', () => {
  const f = fixture();
  f.map.render(DEMO, STORES, 'two');
  const buttons = f.find('bc-map-marker');
  assert.equal(buttons.length, 2);
  assert.equal(buttons[1].getAttribute('aria-pressed'), 'true');
  assert.match(buttons[0].getAttribute('aria-label'), /fictional demo/);
  assert.equal(buttons[0].style.position, 'absolute');
  assert.equal(buttons[0].style.pointerEvents, 'auto');
  assert.equal(buttons[0].style.width, '37px');
  assert.equal(buttons[1].style.width, '44px');
  buttons[1].dispatchEvent(new Event('click'));
  assert.deepEqual(f.selections, ['two']);
  assert.match(f.find('bc-map-notice')[0].textContent, /FICTIONAL/);
  assert.match(f.find('bc-map-backdrop')[0].innerHTML, /width="100%" height="100%"/);
  f.map.destroy();
});

test('real GPS stores are never plotted on the illustrative fallback', async () => {
  const f = fixture();
  f.map.render({ lat: 28.63, lng: 77.21 }, STORES, 'one');
  assert.equal(f.find('bc-map-marker').length, 0);
  assert.equal(f.find('bc-map-user').length, 0);
  f.rejectLoad(new Error('Private upstream request URL with key=DO_NOT_DISPLAY'));
  assert.equal(await f.map.ready, null);
  assert.equal(f.statuses.at(-1).state, 'error');
  assert.doesNotMatch(f.statuses.at(-1).message, /DO_NOT_DISPLAY|Private/);
  assert.equal(f.find('bc-map-marker').length, 0);
  assert.match(f.find('bc-map-notice')[0].textContent, /REAL MAP UNAVAILABLE/);
  assert.equal(f.find('bc-google-map-canvas')[0].hidden, true);
});

test('an explicit retry recovers from a failed initial load without an automatic retry loop', async () => {
  let attempts = 0;
  const f = fixture({ loadMaps: () => ++attempts === 1
    ? Promise.reject(new Error('Initial connection failed')) : Promise.resolve() });
  const initialReady = f.map.ready;
  assert.equal(await initialReady, null);
  assert.equal(await f.map.ready, null);
  assert.equal(f.statuses.at(-1).state, 'error');
  await Promise.resolve();
  assert.equal(f.loadCount, 1);
  f.map.render(DEMO, STORES, 'two');
  const retried = f.map.retry();
  assert.notEqual(retried, initialReady);
  const native = await retried;
  assert.ok(native);
  assert.equal(await f.map.ready, native);
  assert.equal(f.loadCount, 2);
  assert.equal(f.creations.length, 1);
  assert.equal(f.renders.at(-1)[2], 'two');
  assert.equal(f.statuses.at(-1).state, 'ready');
  await f.map.retry();
  assert.equal(f.loadCount, 2, 'ready maps do not reload the Google script');
});

test('offline startup keeps the demo usable and loads Google once when connectivity returns', async () => {
  const f = fixture({ online: false });
  assert.equal(f.loadCount, 0);
  assert.equal(f.statuses.at(-1).state, 'offline');
  f.map.render(DEMO, STORES, 'one');
  assert.equal(f.find('bc-map-marker').length, 2);
  f.win.navigator.onLine = true; f.win.dispatchEvent(new Event('online'));
  assert.equal(f.loadCount, 1);
  f.resolveLoad(); await f.map.ready;
  assert.equal(f.creations.length, 1);
  assert.equal(f.statuses.at(-1).state, 'ready');
});

test('reserves a native Google attribution viewport above the measured navigation panel', async () => {
  const f = fixture();
  assert.equal(f.find('bc-google-map-canvas')[0].style.bottom, '294px');
  assert.equal(f.observers[0].targets.length, 2);
  f.resolveLoad(); await f.map.ready;
  f.panel.rect = { ...f.panel.rect, top: 620, height: 200 };
  f.win.dispatchEvent(new Event('resize')); f.win.flushFrames();
  assert.equal(f.find('bc-google-map-canvas')[0].style.bottom, '234px');
  assert.equal(f.calls.resize, 1);
  assert.equal(f.renders.at(-1)[3], true);
});

test('forwards map controls only while Google is ready and online', async () => {
  const f = fixture();
  f.map.recenter(); f.map.zoomIn(); f.map.zoomOut();
  assert.equal(f.calls.recenter + f.calls.zoomIn + f.calls.zoomOut, 0);
  f.resolveLoad(); await f.map.ready;
  f.map.recenter(); f.map.zoomIn(); f.map.zoomOut();
  assert.equal(f.calls.recenter, 1); assert.equal(f.calls.zoomIn, 1); assert.equal(f.calls.zoomOut, 1);
  f.win.navigator.onLine = false; f.win.dispatchEvent(new Event('offline'));
  assert.equal(f.container.classList.contains('bc-google-map-ready'), false);
  f.map.zoomIn(); assert.equal(f.calls.zoomIn, 1);
  f.win.navigator.onLine = true; f.win.dispatchEvent(new Event('online'));
  await f.map.ready;
  assert.equal(f.loadCount, 1); assert.equal(f.calls.resize, 1);
  assert.equal(f.container.classList.contains('bc-google-map-ready'), true);
});

test('late authorization failure removes the native map and exposes an honest fallback', async () => {
  const f = fixture();
  f.map.render({ lat: 28.63, lng: 77.21 }, STORES, 'one');
  f.resolveLoad(); await f.map.ready;
  f.win.dispatchEvent(new CustomEvent('bottle-maps-error', { detail: { message: 'Google Maps could not authorize this website.' } }));
  assert.equal(f.calls.destroy, 1);
  assert.equal(f.statuses.at(-1).state, 'error');
  assert.equal(f.find('bc-map-marker').length, 0);
  assert.equal(f.container.classList.contains('bc-google-map-ready'), false);
});

test('destroying during loading prevents late map creation and detaches observers and events', async () => {
  const f = fixture();
  const ready = f.map.ready;
  f.map.destroy();
  f.resolveLoad(); await ready;
  assert.equal(f.creations.length, 0);
  assert.equal(f.container.children.length, 0);
  assert.equal(f.observers[0].disconnected, true);
  const statusCount = f.statuses.length;
  f.win.navigator.onLine = false; f.win.dispatchEvent(new Event('offline'));
  f.win.dispatchEvent(new Event('resize')); f.win.flushFrames();
  f.map.render(DEMO, STORES, 'one'); f.map.zoomIn();
  assert.equal(f.statuses.length, statusCount);
  assert.equal(f.container.children.length, 0);
});
