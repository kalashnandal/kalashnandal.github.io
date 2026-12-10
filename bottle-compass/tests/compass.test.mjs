import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeDegrees, shortestRotation, bearingBetween, distanceBetween, createCompass,
} from '../compass.mjs';

class Events {
  listeners = new Map();
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  dispatch(type, values = {}) {
    for (const listener of this.listeners.get(type) ?? []) listener({ type, ...values });
  }
  count() { return [...this.listeners.values()].reduce((sum, listeners) => sum + listeners.size, 0); }
}

function makeWindow(permission) {
  const fake = new Events();
  fake.isSecureContext = true;
  fake.DeviceOrientationEvent = permission ? { requestPermission: permission } : {};
  fake.screen = { orientation: Object.assign(new Events(), { angle: 0 }) };
  fake.timers = new Map();
  let timerId = 0;
  fake.setTimeout = (callback) => { fake.timers.set(++timerId, callback); return timerId; };
  fake.clearTimeout = (id) => { fake.timers.delete(id); };
  fake.expireTimers = () => {
    for (const [id, callback] of [...fake.timers]) { fake.timers.delete(id); callback(); }
  };
  return fake;
}

function setup(fake = makeWindow()) {
  const changes = [];
  const statuses = [];
  const compass = createCompass({ windowObject: fake, onChange: (v) => changes.push(v), onStatus: (v) => statuses.push(v) });
  return { fake, compass, changes, statuses };
}

test('angles wrap and the pointer crosses north by the shortest path', () => {
  assert.equal(normalizeDegrees(-10), 350);
  assert.equal(normalizeDegrees(720), 0);
  assert.equal(shortestRotation(355, 5), 365);
  assert.equal(shortestRotation(5, 355), -5);
  assert.equal(shortestRotation(725, 355), 715);
});

test('bearings cover cardinal directions and the antimeridian', () => {
  const origin = { lat: 0, lng: 0 };
  assert.equal(bearingBetween(origin, { lat: 1, lng: 0 }), 0);
  assert.equal(bearingBetween(origin, { lat: 0, lng: 1 }), 90);
  assert.equal(bearingBetween(origin, { lat: -1, lng: 0 }), 180);
  assert.equal(bearingBetween(origin, { lat: 0, lng: -1 }), 270);
  assert.equal(bearingBetween({ lat: 0, lng: 179 }, { lat: 0, lng: -179 }), 90);
});

test('distances are metres, symmetric, and finite at antipodes', () => {
  const a = { lat: 0, lng: 0 };
  const b = { lat: 0, lng: 1 };
  assert.ok(Math.abs(distanceBetween(a, b) - 111_195.08) < 1);
  assert.equal(distanceBetween(a, b), distanceBetween(b, a));
  assert.equal(distanceBetween(a, a), 0);
  assert.ok(Number.isFinite(distanceBetween(a, { lat: 0, lng: 180 })));
  assert.ok(Math.abs(distanceBetween({ lat: 0, lng: 179 }, { lat: 0, lng: -179 }) - 222_390.16) < 1);
});

test('permission is requested synchronously with an absolute compass request', async () => {
  let called = false;
  const { compass, fake } = setup(makeWindow((absolute) => {
    called = true;
    assert.equal(absolute, true);
    return Promise.resolve('granted');
  }));
  const pending = compass.start();
  assert.equal(called, true);
  assert.equal(fake.count(), 0);
  await pending;
  assert.equal(fake.count(), 3);
  compass.stop();
});

test('relative and missing readings never produce an invented north reference', async () => {
  const { compass, fake, changes, statuses } = setup();
  await compass.start();
  fake.dispatch('deviceorientation', { alpha: 42, absolute: false });
  fake.dispatch('deviceorientationabsolute', { alpha: null, absolute: true });
  assert.deepEqual(changes, []);
  fake.expireTimers();
  assert.equal(statuses.at(-1).state, 'unavailable');
  assert.equal(fake.count(), 0);
  assert.equal(fake.screen.orientation.count(), 0);
});

test('absolute alpha and screen rotation drive the top-of-screen compass', async () => {
  const { compass, fake, changes, statuses } = setup();
  await compass.start();
  fake.dispatch('deviceorientationabsolute', { alpha: 90, absolute: true });
  assert.deepEqual(changes.at(-1), { heading: 270, accuracy: null });
  assert.equal(statuses.at(-1).state, 'active');
  assert.equal(fake.timers.size, 0);
  fake.screen.orientation.angle = 90;
  fake.screen.orientation.dispatch('change');
  assert.equal(changes.at(-1).heading, 0);
  compass.stop();
});

test('Apple north at zero is valid', async () => {
  const { compass, fake, changes } = setup();
  await compass.start();
  fake.dispatch('deviceorientation', { webkitCompassHeading: 0, webkitCompassAccuracy: 8 });
  assert.deepEqual(changes.at(-1), { heading: 0, accuracy: 8 });
  compass.stop();
});

test('invalid Apple accuracy clears an active compass and cleans up until retry', async () => {
  const { compass, fake, changes, statuses } = setup();
  await compass.start();
  fake.dispatch('deviceorientation', { webkitCompassHeading: 45, webkitCompassAccuracy: 8 });
  assert.equal(statuses.at(-1).state, 'active');
  fake.dispatch('deviceorientation', { webkitCompassHeading: 50, webkitCompassAccuracy: -1 });
  assert.equal(statuses.at(-1).state, 'unavailable');
  assert.match(statuses.at(-1).message, /magnets/);
  assert.equal(fake.count(), 0);
  assert.equal(fake.screen.orientation.count(), 0);
  assert.equal(fake.timers.size, 0);
  fake.dispatch('deviceorientation', { webkitCompassHeading: 90, webkitCompassAccuracy: 8 });
  fake.screen.orientation.angle = 90;
  fake.screen.orientation.dispatch('change');
  assert.equal(changes.length, 1);
  await compass.start();
  fake.dispatch('deviceorientation', { webkitCompassHeading: 90, webkitCompassAccuracy: 8 });
  assert.equal(statuses.at(-1).state, 'active');
  assert.equal(changes.length, 2);
  compass.stop();
});

test('legacy screen orientation adjusts an Apple heading', async () => {
  const { compass, fake, changes } = setup();
  delete fake.screen.orientation.angle;
  fake.orientation = -90;
  await compass.start();
  fake.dispatch('deviceorientation', { webkitCompassHeading: 90 });
  assert.equal(changes.at(-1).heading, 0);
  compass.stop();
});

test('denied permission and request failures attach no listeners', async () => {
  for (const permission of [
    () => Promise.resolve('denied'),
    () => Promise.reject(Object.assign(new Error('Denied'), { name: 'NotAllowedError' })),
  ]) {
    const { compass, fake, statuses } = setup(makeWindow(permission));
    await compass.start();
    assert.equal(statuses.at(-1).state, 'denied');
    assert.equal(fake.count(), 0);
    assert.equal(fake.timers.size, 0);
  }
});

test('unsupported browsers and insecure connections report unavailable', async () => {
  for (const mutate of [
    (fake) => { delete fake.DeviceOrientationEvent; },
    (fake) => { fake.isSecureContext = false; },
  ]) {
    const { compass, fake, statuses } = setup();
    mutate(fake);
    await compass.start();
    assert.equal(statuses.at(-1).state, 'unavailable');
    assert.equal(fake.count(), 0);
  }
});

test('stopping during a permission request prevents late listeners', async () => {
  let grant;
  const { compass, fake, statuses } = setup(makeWindow(() => new Promise((resolve) => { grant = resolve; })));
  const pending = compass.start();
  compass.stop();
  grant('granted');
  await pending;
  assert.equal(statuses.at(-1).state, 'idle');
  assert.equal(fake.count(), 0);
  assert.equal(fake.timers.size, 0);
});

test('restart and stop clean all listeners and initial timers', async () => {
  const { compass, fake, changes } = setup();
  await compass.start();
  await compass.start();
  assert.equal(fake.count(), 3);
  assert.equal(fake.screen.orientation.count(), 1);
  assert.equal(fake.timers.size, 1);
  compass.stop();
  assert.equal(fake.count(), 0);
  assert.equal(fake.screen.orientation.count(), 0);
  assert.equal(fake.timers.size, 0);
  fake.dispatch('deviceorientationabsolute', { alpha: 0, absolute: true });
  assert.equal(changes.length, 0);
});
