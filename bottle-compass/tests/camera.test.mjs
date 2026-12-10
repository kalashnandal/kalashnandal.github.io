import test from 'node:test';
import assert from 'node:assert/strict';
import { createCamera, projectBeacon } from '../camera.mjs';

class Events {
  listeners = new Map();
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  dispatch(type) { for (const fn of [...(this.listeners.get(type) ?? [])]) fn({ type }); }
  count() { return [...this.listeners.values()].reduce((sum, values) => sum + values.size, 0); }
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function makeStream(count = 2, facingMode) {
  const tracks = Array.from({ length: count }, () => Object.assign(new Events(), {
    stops: 0,
    stop() { this.stops += 1; },
  }));
  if (tracks[0]) tracks[0].getSettings = () => ({ facingMode });
  return { getTracks: () => tracks, getVideoTracks: () => tracks.slice(0, 1), tracks };
}

function setup(getUserMedia = async () => makeStream(), play = async () => {}) {
  const windowObject = Object.assign(new Events(), {
    isSecureContext: true,
    document: Object.assign(new Events(), { hidden: false }),
  });
  const video = {
    srcObject: null, muted: false, playsInline: false, pauses: 0,
    play, pause() { this.pauses += 1; },
  };
  const statuses = [];
  const camera = createCamera({ video, windowObject, mediaDevices: { getUserMedia }, onStatus: (value) => statuses.push(value) });
  return { camera, video, windowObject, statuses };
}

test('requests a real rear-preferred camera without audio and plays inline muted video', async () => {
  const stream = makeStream();
  let requested;
  const { camera, video, statuses } = setup((constraints) => {
    requested = constraints;
    return Promise.resolve(stream);
  });
  const pending = camera.start();
  assert.deepEqual(requested, { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  assert.equal(statuses.at(-1).state, 'requesting');
  await pending;
  assert.equal(camera.active, true);
  assert.equal(video.srcObject, stream);
  assert.equal(video.muted, true);
  assert.equal(video.playsInline, true);
  assert.equal(statuses.at(-1).state, 'active');
  camera.stop();
  assert.equal(camera.active, false);
  assert.equal(video.srcObject, null);
  assert.ok(stream.tracks.every((track) => track.stops === 1));
});

test('permission denial leaves no stream or lifecycle listeners', async () => {
  const { camera, video, statuses, windowObject } = setup(async () => {
    throw Object.assign(new Error('No'), { name: 'NotAllowedError' });
  });
  await camera.start();
  assert.equal(statuses.at(-1).state, 'denied');
  assert.equal(camera.active, false);
  assert.equal(video.srcObject, null);
  assert.equal(windowObject.count(), 0);
  assert.equal(windowObject.document.count(), 0);
});

test('reports actual rear or front camera settings rather than the ideal constraint', async () => {
  for (const facingMode of ['environment', 'user']) {
    const { camera, statuses } = setup(async () => makeStream(1, facingMode));
    await camera.start();
    assert.equal(camera.facingMode, facingMode);
    assert.equal(statuses.at(-1).facingMode, facingMode);
    camera.stop();
    assert.equal(camera.facingMode, 'unknown');
  }
});

test('missing, unsupported, or failed facing-mode settings stay explicitly unknown', async () => {
  for (const settings of [() => ({}), () => ({ facingMode: 'left' }), () => { throw new Error('No settings'); }]) {
    const stream = makeStream(1);
    stream.tracks[0].getSettings = settings;
    const { camera, statuses } = setup(async () => stream);
    await camera.start();
    assert.equal(camera.active, true, 'the feed remains usable without a directional overlay');
    assert.equal(camera.facingMode, 'unknown');
    assert.equal(statuses.at(-1).facingMode, 'unknown');
    camera.stop();
  }
});

test('stop while permission is pending releases the late acquired stream', async () => {
  const permission = deferred();
  const stream = makeStream();
  const { camera, video, statuses } = setup(() => permission.promise);
  const pending = camera.start();
  camera.stop();
  permission.resolve(stream);
  await pending;
  assert.equal(camera.active, false);
  assert.equal(video.srcObject, null);
  assert.ok(stream.tracks.every((track) => track.stops === 1));
  assert.equal(statuses.at(-1).state, 'idle');
});

test('a second start owns the video when an older request arrives later', async () => {
  const first = deferred();
  const second = deferred();
  let calls = 0;
  const oldStream = makeStream();
  const newStream = makeStream();
  const { camera, video } = setup(() => (++calls === 1 ? first.promise : second.promise));
  const oldPending = camera.start();
  const newPending = camera.start();
  second.resolve(newStream);
  await newPending;
  first.resolve(oldStream);
  await oldPending;
  assert.equal(camera.active, true);
  assert.equal(video.srcObject, newStream);
  assert.ok(oldStream.tracks.every((track) => track.stops === 1));
  assert.ok(newStream.tracks.every((track) => track.stops === 0));
  camera.stop();
});

test('a stopped or superseded playback promise cannot reactivate the camera', async () => {
  const playback = deferred();
  const stream = makeStream();
  const { camera, video, statuses } = setup(async () => stream, () => playback.promise);
  const pending = camera.start();
  await Promise.resolve();
  assert.equal(video.srcObject, stream);
  camera.stop();
  playback.resolve();
  await pending;
  assert.equal(camera.active, false);
  assert.equal(statuses.at(-1).state, 'idle');
  assert.ok(stream.tracks.every((track) => track.stops === 1));
});

test('playback failures release all acquired tracks', async () => {
  const stream = makeStream();
  const { camera, video, statuses } = setup(async () => stream, async () => { throw new Error('Playback failed'); });
  await camera.start();
  assert.equal(camera.active, false);
  assert.equal(video.srcObject, null);
  assert.equal(statuses.at(-1).state, 'unavailable');
  assert.ok(stream.tracks.every((track) => track.stops === 1));
});

test('hidden pages and pagehide release the camera and listeners', async () => {
  for (const hide of [
    (windowObject) => { windowObject.document.hidden = true; windowObject.document.dispatch('visibilitychange'); },
    (windowObject) => windowObject.dispatch('pagehide'),
  ]) {
    const stream = makeStream();
    const { camera, windowObject, video } = setup(async () => stream);
    await camera.start();
    hide(windowObject);
    assert.equal(camera.active, false);
    assert.equal(video.srcObject, null);
    assert.ok(stream.tracks.every((track) => track.stops === 1));
    assert.equal(windowObject.count(), 0);
    assert.equal(windowObject.document.count(), 0);
    assert.ok(stream.tracks.every((track) => track.count() === 0));
  }
});

test('a device-ended track clears camera state and releases remaining tracks', async () => {
  const stream = makeStream();
  const { camera, statuses } = setup(async () => stream);
  await camera.start();
  stream.tracks[0].dispatch('ended');
  assert.equal(camera.active, false);
  assert.equal(statuses.at(-1).state, 'unavailable');
  assert.ok(stream.tracks.every((track) => track.stops === 1));
});

test('unsupported and insecure contexts fail without a permission request', async () => {
  let calls = 0;
  const { camera, windowObject, statuses } = setup(async () => { calls += 1; return makeStream(); });
  windowObject.isSecureContext = false;
  await camera.start();
  assert.equal(calls, 0);
  assert.equal(statuses.at(-1).state, 'unavailable');
  const unsupported = [];
  await createCamera({ video: {}, mediaDevices: {}, onStatus: (value) => unsupported.push(value) }).start();
  assert.equal(unsupported.at(-1).state, 'unavailable');
});

test('projection uses angular field of view and a perspective offset', () => {
  assert.deepEqual(projectBeacon({ bearing: 0, heading: 0 }), { visible: true, offset: 0, direction: null, delta: 0 });
  const inside = projectBeacon({ bearing: 15, heading: 0 });
  assert.equal(inside.visible, true);
  assert.ok(Math.abs(inside.offset - Math.tan(Math.PI / 12) / Math.tan(Math.PI / 6)) < 1e-10);
  assert.equal(inside.direction, 'right');
  assert.equal(projectBeacon({ bearing: 30, heading: 0 }).offset, 1);
  assert.equal(projectBeacon({ bearing: 330, heading: 0 }).offset, -1);
  const wrapped = projectBeacon({ bearing: 355, heading: 5 });
  assert.equal(wrapped.delta, -10);
  assert.equal(wrapped.direction, 'left');
});

test('targets behind the camera cannot wrap into a visible beacon', () => {
  for (const bearing of [31, 90, 170]) {
    const projected = projectBeacon({ bearing, heading: 0 });
    assert.equal(projected.visible, false);
    assert.equal(projected.offset, 1);
    assert.equal(projected.direction, 'right');
  }
  const behindLeft = projectBeacon({ bearing: 190, heading: 0 });
  assert.equal(behindLeft.visible, false);
  assert.equal(behindLeft.offset, -1);
  assert.equal(behindLeft.direction, 'left');
});

test('missing headings and invalid fields of view hide the beacon', () => {
  for (const input of [{ bearing: 0, heading: null }, { bearing: NaN, heading: 0 }, { bearing: 0, heading: 0, horizontalFov: 180 }]) {
    assert.deepEqual(projectBeacon(input), { visible: false, offset: 0, direction: null, delta: null });
  }
});
