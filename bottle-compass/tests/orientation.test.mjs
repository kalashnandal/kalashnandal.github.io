import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrientation } from '../orientation.mjs';

class Events {
  listeners = new Map();
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }
  removeEventListener(type, listener) { this.listeners.get(type)?.delete(listener); }
  dispatch(type, detail = {}) {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener({ type, ...detail });
  }
  count() { return [...this.listeners.values()].reduce((count, set) => count + set.size, 0); }
}
function setup(permission) {
  const fake = new Events();
  fake.isSecureContext = true;
  fake.DeviceOrientationEvent = permission ? { requestPermission: permission } : {};
  fake.screen = { orientation: Object.assign(new Events(), { angle: 0 }) };
  fake.document = Object.assign(new Events(), { hidden: false });
  fake.timers = new Map();
  let nextTimer = 0;
  fake.setTimeout = (callback) => { fake.timers.set(++nextTimer, callback); return nextTimer; };
  fake.clearTimeout = (id) => fake.timers.delete(id);
  fake.expire = () => { for (const callback of [...fake.timers.values()]) callback(); };
  const changes = [], statuses = [];
  const controller = createOrientation({ windowObject: fake, onChange: (v) => changes.push(v), onStatus: (v) => statuses.push(v) });
  const absolute = (values) => fake.dispatch('deviceorientationabsolute', { absolute: true, alpha: 0, beta: 90, gamma: 0, ...values });
  return { fake, changes, statuses, controller, absolute };
}
function near(actual, expected, tolerance = 1e-8) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `Expected ${expected}, got ${actual}`);
}

test('rear camera points to all four cardinal directions in upright portrait poses', async () => {
  const { controller, absolute, changes } = setup();
  await controller.start();
  for (const [alpha, bearing] of [[0, 0], [270, 90], [180, 180], [90, 270]]) {
    absolute({ alpha });
    near(changes.at(-1).cameraHeading, bearing);
    near(changes.at(-1).pitch, 0);
    near(changes.at(-1).roll, 0);
    assert.equal(changes.at(-1).heading, null, 'upright screen top is vertical');
  }
  controller.stop();
});

test('flat pose gives a map compass and no invented camera azimuth', async () => {
  const { controller, absolute, changes, statuses } = setup();
  await controller.start();
  absolute({ alpha: 270, beta: 0 });
  near(changes.at(-1).heading, 90);
  assert.equal(changes.at(-1).cameraHeading, null);
  assert.equal(changes.at(-1).roll, null);
  near(changes.at(-1).pitch, -90);
  assert.match(statuses.at(-1).message, /Raise your phone/);
  controller.stop();
});

test('camera ray is tilt compensated instead of treating alpha as heading', async () => {
  const { controller, absolute, changes } = setup();
  await controller.start();
  absolute({ alpha: 0, beta: 45, gamma: 0 });
  near(changes.at(-1).cameraHeading, 0);
  near(changes.at(-1).pitch, -45);
  absolute({ alpha: 90, beta: 0, gamma: -90 });
  near(changes.at(-1).cameraHeading, 0, 1e-7);
  near(changes.at(-1).roll, -90, 1e-7);
  controller.stop();
});

test('screen rotation changes the visible top and roll, never the rear camera ray', async () => {
  const { controller, absolute, fake, changes } = setup();
  await controller.start();
  absolute({ alpha: 0, beta: 0 });
  fake.screen.orientation.angle = 90;
  fake.screen.orientation.dispatch('change');
  near(changes.at(-1).heading, 90);
  absolute({ alpha: 90, beta: 0, gamma: -90 });
  near(changes.at(-1).cameraHeading, 0, 1e-7);
  near(changes.at(-1).roll, 0, 1e-7);
  assert.equal(changes.at(-1).heading, null);
  controller.stop();
});

test('legacy screen angle is honored', async () => {
  const { controller, absolute, fake, changes } = setup();
  delete fake.screen.orientation.angle;
  fake.orientation = -90;
  await controller.start();
  absolute({ alpha: 270, beta: 0 });
  near(changes.at(-1).heading, 0);
  controller.stop();
});

test('relative alpha alone cannot invent north and times out cleanly', async () => {
  const { controller, fake, changes, statuses } = setup();
  await controller.start();
  fake.dispatch('deviceorientation', { absolute: false, alpha: 30, beta: 90, gamma: 0 });
  assert.equal(changes.length, 0);
  fake.expire();
  assert.equal(statuses.at(-1).state, 'unavailable');
  assert.equal(fake.count() + fake.document.count() + fake.screen.orientation.count(), 0);
});

test('iOS north reference calibrates while flat, then supports the upright rear camera', async () => {
  const { controller, fake, changes } = setup();
  await controller.start();
  fake.dispatch('deviceorientation', { absolute: false, alpha: 40, beta: 0, gamma: 0, webkitCompassHeading: 90, webkitCompassAccuracy: 8 });
  near(changes.at(-1).heading, 90);
  assert.equal(changes.at(-1).cameraHeading, null);
  fake.dispatch('deviceorientation', { absolute: false, alpha: 40, beta: 90, gamma: 0, webkitCompassHeading: 90, webkitCompassAccuracy: 8 });
  near(changes.at(-1).cameraHeading, 90);
  assert.equal(changes.at(-1).accuracy, 8);
  controller.stop();
});

test('iOS upright startup requires calibration and invalid orientation never produces a beacon', async () => {
  const { controller, fake, changes, statuses } = setup();
  await controller.start();
  fake.dispatch('deviceorientation', { absolute: false, alpha: 40, beta: 90, gamma: 0, webkitCompassHeading: 90 });
  assert.equal(changes.length, 0);
  assert.match(statuses.at(-1).message, /flat once/);
  fake.dispatch('deviceorientation', { absolute: false, alpha: null, beta: null, gamma: null, webkitCompassHeading: 90 });
  assert.equal(changes.length, 0);
  assert.equal(statuses.at(-1).state, 'unavailable');
  assert.equal(fake.count(), 0);
});

test('bad Apple accuracy invalidates an active reference and stops all listeners', async () => {
  const { controller, absolute, fake, changes, statuses } = setup();
  await controller.start();
  absolute({ webkitCompassAccuracy: 8 });
  absolute({ webkitCompassAccuracy: -1 });
  assert.equal(statuses.at(-1).state, 'unavailable');
  assert.match(statuses.at(-1).message, /magnets/);
  absolute({ alpha: 90 });
  assert.equal(changes.length, 1);
  assert.equal(fake.count() + fake.document.count() + fake.screen.orientation.count(), 0);
});

test('iOS permission is invoked synchronously and stopping cancels its late resolution', async () => {
  let invoked = false, grant;
  const { controller, fake, statuses } = setup((absolute) => {
    invoked = true;
    assert.equal(absolute, true);
    return new Promise((resolve) => { grant = resolve; });
  });
  const pending = controller.start();
  assert.equal(invoked, true);
  controller.stop();
  grant('granted');
  await pending;
  assert.equal(statuses.at(-1).state, 'idle');
  assert.equal(fake.count() + fake.document.count(), 0);
});

test('permission denial and errors clean lifecycle listeners', async () => {
  for (const permission of [
    () => Promise.resolve('denied'),
    () => Promise.reject(Object.assign(new Error(), { name: 'NotAllowedError' })),
  ]) {
    const { controller, fake, statuses } = setup(permission);
    await controller.start();
    assert.equal(statuses.at(-1).state, 'denied');
    assert.equal(fake.count() + fake.document.count(), 0);
  }
});

test('hidden page and pagehide stop sensors and discard the session calibration', async () => {
  const { controller, absolute, fake, changes, statuses } = setup();
  await controller.start();
  absolute({});
  fake.document.hidden = true;
  fake.document.dispatch('visibilitychange');
  assert.equal(statuses.at(-1).state, 'idle');
  assert.equal(fake.count() + fake.document.count() + fake.screen.orientation.count(), 0);
  assert.equal(fake.timers.size, 0);
  absolute({ alpha: 90 });
  assert.equal(changes.length, 1);
  fake.document.hidden = false;
  await controller.start();
  fake.dispatch('pagehide');
  assert.equal(statuses.at(-1).state, 'idle');
  assert.equal(fake.count() + fake.document.count(), 0);
});
