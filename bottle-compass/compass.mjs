const EARTH_RADIUS_METRES = 6_371_008.8;
const radians = (degrees) => (degrees * Math.PI) / 180;

/** Degrees clockwise from north, wrapped into [0, 360). */
export function normalizeDegrees(degrees) {
  return ((degrees % 360) + 360) % 360;
}

/** The nearest equivalent target angle, suitable for a continuous CSS rotation. */
export function shortestRotation(currentUnwrapped, targetNormalized) {
  const delta = normalizeDegrees(targetNormalized - normalizeDegrees(currentUnwrapped) + 180) - 180;
  return currentUnwrapped + delta;
}

/** Initial great-circle bearing between {lat, lng} positions, in degrees. */
export function bearingBetween(from, to) {
  const latitude1 = radians(from.lat);
  const latitude2 = radians(to.lat);
  const longitudeDelta = radians(to.lng - from.lng);
  const east = Math.sin(longitudeDelta) * Math.cos(latitude2);
  const north = Math.cos(latitude1) * Math.sin(latitude2)
    - Math.sin(latitude1) * Math.cos(latitude2) * Math.cos(longitudeDelta);
  return normalizeDegrees((Math.atan2(east, north) * 180) / Math.PI);
}

/** Straight-line great-circle distance between {lat, lng} positions, in metres. */
export function distanceBetween(from, to) {
  const latitudeDelta = radians(to.lat - from.lat);
  const longitudeDelta = radians(to.lng - from.lng);
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(from.lat)) * Math.cos(radians(to.lat))
      * Math.sin(longitudeDelta / 2) ** 2;
  return 2 * EARTH_RADIUS_METRES * Math.asin(Math.sqrt(Math.min(1, Math.max(0, haversine))));
}

/**
 * Flat-phone compass. Call start() directly from a user gesture for iOS.
 * Relative orientation readings never substitute for an actual north reference.
 * onChange receives {heading, accuracy}; accuracy is degrees, or null if unknown.
 */
export function createCompass({
  onChange = () => {},
  onStatus = () => {},
  windowObject = globalThis.window,
  timeoutMs = 8_000,
} = {}) {
  let generation = 0;
  let detach = null;
  let lastStatus = null;
  const setStatus = (state, message) => {
    if (lastStatus?.state === state && lastStatus.message === message) return;
    lastStatus = { state, message };
    onStatus(lastStatus);
  };
  const cleanup = () => {
    detach?.();
    detach = null;
  };
  const screenAngle = () => {
    const modern = windowObject?.screen?.orientation?.angle;
    if (Number.isFinite(modern)) return modern;
    return Number.isFinite(windowObject?.orientation) ? windowObject.orientation : 0;
  };

  async function start() {
    const currentGeneration = ++generation;
    cleanup();
    if (!windowObject || windowObject.isSecureContext === false) {
      setStatus('unavailable', 'Compass needs a secure HTTPS connection. Use the north-up bearing or Maps.');
      return;
    }
    const OrientationEvent = windowObject.DeviceOrientationEvent;
    if (!OrientationEvent) {
      setStatus('unavailable', 'This browser has no compass sensor. Use the north-up bearing or Maps.');
      return;
    }
    setStatus('requesting', 'Waiting for your compass. Hold your phone flat.');
    if (typeof OrientationEvent.requestPermission === 'function') {
      try {
        // This call precedes every await, preserving the button's user activation.
        const permission = await OrientationEvent.requestPermission(true);
        if (currentGeneration !== generation) return;
        if (permission !== 'granted') {
          setStatus('denied', 'Compass permission was denied. You can still use the north-up bearing or Maps.');
          return;
        }
      } catch (error) {
        if (currentGeneration !== generation) return;
        const denied = error?.name === 'NotAllowedError';
        setStatus(denied ? 'denied' : 'unavailable', denied
          ? 'Compass permission was denied. Try enabling it from the compass button.'
          : 'Compass access is unavailable. Use the north-up bearing or Maps.');
        return;
      }
    }
    if (currentGeneration !== generation) return;

    const schedule = windowObject.setTimeout?.bind(windowObject) ?? globalThis.setTimeout;
    const cancel = windowObject.clearTimeout?.bind(windowObject) ?? globalThis.clearTimeout;
    let initialTimer = null;
    let lastReading = null;
    const publish = () => {
      if (!lastReading || currentGeneration !== generation) return;
      const { deviceHeading, accuracy } = lastReading;
      setStatus('active', accuracy !== null && accuracy > 30
        ? 'Compass accuracy is low. Move your phone in a figure eight, then hold it flat.'
        : 'Compass ready. Hold your phone flat.');
      onChange({ heading: normalizeDegrees(deviceHeading + screenAngle()), accuracy });
    };
    const orientationChanged = (event) => {
      if (currentGeneration !== generation) return;
      let deviceHeading;
      let accuracy = null;
      if (Number.isFinite(event.webkitCompassHeading) && event.webkitCompassHeading >= 0) {
        if (Number.isFinite(event.webkitCompassAccuracy)) {
          if (event.webkitCompassAccuracy < 0) {
            lastReading = null;
            cleanup();
            setStatus('unavailable', 'Compass accuracy is unavailable. Move away from magnets and try again.');
            return;
          }
          accuracy = event.webkitCompassAccuracy;
        }
        deviceHeading = event.webkitCompassHeading;
      } else if ((event.absolute === true || event.type === 'deviceorientationabsolute')
        && Number.isFinite(event.alpha)) {
        deviceHeading = 360 - event.alpha;
      } else {
        return;
      }
      if (initialTimer !== null) cancel(initialTimer);
      initialTimer = null;
      lastReading = { deviceHeading, accuracy };
      publish();
    };

    windowObject.addEventListener('deviceorientation', orientationChanged);
    windowObject.addEventListener('deviceorientationabsolute', orientationChanged);
    windowObject.addEventListener('orientationchange', publish);
    const screenOrientation = windowObject.screen?.orientation;
    screenOrientation?.addEventListener?.('change', publish);
    detach = () => {
      if (initialTimer !== null) cancel(initialTimer);
      windowObject.removeEventListener('deviceorientation', orientationChanged);
      windowObject.removeEventListener('deviceorientationabsolute', orientationChanged);
      windowObject.removeEventListener('orientationchange', publish);
      screenOrientation?.removeEventListener?.('change', publish);
    };
    initialTimer = schedule(() => {
      if (currentGeneration !== generation) return;
      cleanup();
      setStatus('unavailable', 'No compass signal arrived. Use the north-up bearing or Maps, or try again.');
    }, timeoutMs);
  }

  function stop() {
    generation += 1;
    cleanup();
    setStatus('idle', 'Compass off. North stays at the top.');
  }

  return Object.freeze({ start, stop });
}
