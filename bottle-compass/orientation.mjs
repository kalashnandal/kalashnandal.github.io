import { normalizeDegrees } from './compass.mjs';

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const MIN_CAMERA_HORIZONTAL = Math.sin(15 * RAD);
const MIN_MAP_HORIZONTAL = Math.sin(8 * RAD);

function geometry({ alpha, beta, gamma }, screenAngle) {
  const a = alpha * RAD;
  const b = beta * RAD;
  const g = gamma * RAD;
  const s = screenAngle * RAD;
  const ca = Math.cos(a), sa = Math.sin(a);
  const cb = Math.cos(b), sb = Math.sin(b);
  const cg = Math.cos(g), sg = Math.sin(g);
  // Body-to-earth ENU rotation: Rz(alpha) * Rx(beta) * Ry(gamma).
  const x = [ca * cg - sa * sb * sg, sa * cg + ca * sb * sg, -cb * sg];
  const y = [-sa * cb, ca * cb, sb];
  const rear = [-ca * sg - sa * sb * cg, -sa * sg + ca * sb * cg, -cb * cg];
  // A screen rotated counterclockwise by s has its top along (sin s, cos s, 0).
  const up = x.map((value, i) => value * Math.sin(s) + y[i] * Math.cos(s));
  const right = x.map((value, i) => value * Math.cos(s) - y[i] * Math.sin(s));
  const horizontal = Math.hypot(rear[0], rear[1]);
  const heading = (vector, minimum) => Math.hypot(vector[0], vector[1]) < minimum
    ? null : normalizeDegrees(Math.atan2(vector[0], vector[1]) * DEG);
  return {
    heading: heading(up, MIN_MAP_HORIZONTAL),
    naturalHeading: heading(y, MIN_MAP_HORIZONTAL),
    cameraHeading: heading(rear, MIN_CAMERA_HORIZONTAL),
    pitch: Math.atan2(rear[2], horizontal) * DEG,
    // Clockwise tilt of the visible screen, zero when its top is upward.
    roll: horizontal < MIN_CAMERA_HORIZONTAL ? null : Math.atan2(-right[2], up[2]) * DEG,
    flat: -rear[2] >= Math.cos(30 * RAD),
  };
}

/**
 * Phone orientation backed by an absolute north reference, never relative yaw alone.
 * Call start() directly from a user gesture. onChange receives degrees:
 * {heading, cameraHeading, pitch, roll, accuracy}. Heading is the geographic bearing
 * of the current screen's top; cameraHeading is the rear camera's horizontal ray.
 * A heading is null when its ray is nearly vertical. Pitch is camera elevation,
 * and roll is clockwise screen tilt. This is a directional overlay, not SLAM.
 * iOS relative alpha requires one flat reading to calibrate against its compass.
 */
export function createOrientation({
  onChange = () => {},
  onStatus = () => {},
  windowObject = globalThis.window,
  timeoutMs = 8_000,
} = {}) {
  let generation = 0;
  let removers = [];
  let timer = null;
  let clearTimer = globalThis.clearTimeout;
  let lastStatus = null;
  const status = (state, message) => {
    if (lastStatus?.state === state && lastStatus.message === message) return;
    lastStatus = { state, message };
    onStatus(lastStatus);
  };
  const cleanup = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
    for (const remove of removers) remove();
    removers = [];
  };
  const attach = (target, type, listener) => {
    if (!target?.addEventListener) return;
    target.addEventListener(type, listener);
    removers.push(() => target.removeEventListener(type, listener));
  };
  const fail = (message, state = 'unavailable') => {
    generation += 1;
    cleanup();
    status(state, message);
  };
  function stop() {
    generation += 1;
    cleanup();
    status('idle', 'Phone direction is off. Use the north-up map compass.');
  }

  async function start() {
    const current = ++generation;
    cleanup();
    if (!windowObject || windowObject.isSecureContext === false) {
      status('unavailable', 'Phone direction needs HTTPS. Use the north-up map compass.');
      return;
    }
    const OrientationEvent = windowObject.DeviceOrientationEvent;
    if (!OrientationEvent) {
      status('unavailable', 'Orientation sensors are unavailable. Use the north-up map compass.');
      return;
    }
    const documentObject = windowObject.document;
    if (documentObject?.hidden) {
      status('unavailable', 'Return to this page to enable phone direction.');
      return;
    }
    const hidden = () => { if (documentObject?.hidden) stop(); };
    attach(documentObject, 'visibilitychange', hidden);
    attach(windowObject, 'pagehide', stop);
    status('requesting', 'Waiting for phone direction. On iPhone, hold your phone flat once to calibrate.');
    if (typeof OrientationEvent.requestPermission === 'function') {
      try {
        // Must run in the initiating button gesture, before the first await.
        const permission = await OrientationEvent.requestPermission(true);
        if (current !== generation) return;
        if (permission !== 'granted') {
          fail('Orientation permission was denied. Use the north-up map compass.', 'denied');
          return;
        }
      } catch (error) {
        if (current !== generation) return;
        fail(error?.name === 'NotAllowedError'
          ? 'Orientation permission was denied. Enable it from the direction button.'
          : 'Phone direction could not start. Use the north-up map compass.',
        error?.name === 'NotAllowedError' ? 'denied' : 'unavailable');
        return;
      }
    }
    if (current !== generation) return;
    const schedule = windowObject.setTimeout?.bind(windowObject) ?? globalThis.setTimeout;
    clearTimer = windowObject.clearTimeout?.bind(windowObject) ?? globalThis.clearTimeout;
    const screenAngle = () => Number.isFinite(windowObject.screen?.orientation?.angle)
      ? windowObject.screen.orientation.angle
      : Number.isFinite(windowObject.orientation) ? windowObject.orientation : 0;
    let appleOffset = null;
    let lastReading = null;

    const publish = () => {
      if (!lastReading || current !== generation) return;
      const pose = geometry(lastReading, screenAngle());
      const reference = lastReading.reference;
      const value = {
        heading: pose.heading === null ? null : normalizeDegrees(pose.heading + reference),
        cameraHeading: pose.cameraHeading === null ? null : normalizeDegrees(pose.cameraHeading + reference),
        pitch: pose.pitch,
        roll: pose.roll,
        accuracy: lastReading.accuracy,
      };
      let message = value.cameraHeading === null
        ? 'Map compass ready. Raise your phone upright to find the camera direction.'
        : Math.abs(value.pitch) > 35
          ? 'Phone direction ready. Hold the rear camera near the horizon for the overlay.'
          : 'Phone direction ready. The camera beacon shows a geographic bearing, not a walking path.';
      if (value.accuracy !== null && value.accuracy > 30) {
        message = 'Compass accuracy is low. Move away from magnets and recalibrate before following the beacon.';
      }
      status('active', message);
      if (current === generation) onChange(value);
    };

    const changed = (event) => {
      if (current !== generation) return;
      const appleHeading = Number.isFinite(event.webkitCompassHeading) && event.webkitCompassHeading >= 0
        && event.webkitCompassHeading <= 360 ? event.webkitCompassHeading : null;
      const accuracy = Number.isFinite(event.webkitCompassAccuracy) ? event.webkitCompassAccuracy : null;
      if (accuracy !== null && accuracy < 0) {
        fail('Compass accuracy is unavailable. Move away from magnets and try again.');
        return;
      }
      const complete = Number.isFinite(event.alpha) && Number.isFinite(event.beta) && Number.isFinite(event.gamma)
        && Math.abs(event.beta) <= 180 && Math.abs(event.gamma) <= 90;
      if (!complete) {
        if (lastReading || appleHeading !== null) {
          fail('Full phone orientation is unavailable. Use the map compass instead of the camera beacon.');
        }
        return;
      }
      const reading = { alpha: event.alpha, beta: event.beta, gamma: event.gamma, accuracy };
      const absolute = event.absolute === true || event.type === 'deviceorientationabsolute';
      let reference;
      if (absolute) {
        reference = 0;
      } else {
        const pose = geometry(reading, screenAngle());
        if (appleHeading !== null && pose.flat && pose.naturalHeading !== null) {
          // Add this compass-bearing offset to the relative frame's bearings.
          appleOffset = normalizeDegrees(appleHeading - pose.naturalHeading);
        }
        if (appleOffset === null) {
          if (appleHeading !== null) {
            status('requesting', 'Hold your phone flat once to calibrate north, then raise it for the camera beacon.');
          }
          return;
        }
        reference = appleOffset;
      }
      if (timer !== null) clearTimer(timer);
      timer = null;
      lastReading = { ...reading, reference };
      publish();
    };
    attach(windowObject, 'deviceorientation', changed);
    attach(windowObject, 'deviceorientationabsolute', changed);
    attach(windowObject, 'orientationchange', publish);
    attach(windowObject.screen?.orientation, 'change', publish);
    timer = schedule(() => {
      if (current === generation) fail('A reliable north reference did not arrive. Use the map compass, or hold the phone flat and try again.');
    }, timeoutMs);
  }

  return Object.freeze({ start, stop });
}
