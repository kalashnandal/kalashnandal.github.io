/**
 * Open a real camera preview. This controller owns only the supplied video element.
 * Call start() from an explicit user gesture; stop() releases every acquired track.
 */
export function createCamera({
  video,
  onStatus = () => {},
  mediaDevices = globalThis.navigator?.mediaDevices,
  windowObject = globalThis.window,
} = {}) {
  let generation = 0;
  let stream = null;
  let active = false;
  let facingMode = 'unknown';
  let detachLifecycle = null;
  let detachTracks = null;
  let lastStatus = null;
  const stoppedTracks = new WeakSet();

  const setStatus = (state, message, detail = {}) => {
    if (lastStatus?.state === state && lastStatus.message === message && lastStatus.facingMode === detail.facingMode) return;
    lastStatus = { state, message, ...detail };
    onStatus(lastStatus);
  };
  const stopTracks = (candidate) => {
    for (const track of candidate?.getTracks?.() ?? []) {
      if (stoppedTracks.has(track)) continue;
      stoppedTracks.add(track);
      try { track.stop(); } catch { /* Release all other tracks even if one fails. */ }
    }
  };
  const cleanup = () => {
    active = false;
    facingMode = 'unknown';
    detachLifecycle?.();
    detachLifecycle = null;
    detachTracks?.();
    detachTracks = null;
    const previous = stream;
    stream = null;
    if (previous && video?.srcObject === previous) {
      try { video.pause?.(); } catch { /* Track release still takes priority. */ }
      video.srcObject = null;
    }
    stopTracks(previous);
  };
  const fail = (error, playback = false) => {
    const denied = ['NotAllowedError', 'PermissionDeniedError', 'SecurityError'].includes(error?.name);
    let message;
    if (denied) message = 'Camera permission was denied. Allow camera access in your browser, then try again.';
    else if (error?.name === 'NotFoundError' || error?.name === 'DevicesNotFoundError') message = 'No camera is available on this device. You can still use the map and compass.';
    else if (error?.name === 'NotReadableError' || error?.name === 'TrackStartError') message = 'The camera is busy or could not be opened. Close other camera apps and try again.';
    else if (playback) message = 'The camera preview could not play. Try again, or use the map and compass.';
    else message = 'The camera could not start. Check your device camera settings and try again.';
    setStatus(denied ? 'denied' : 'unavailable', message);
  };

  async function start() {
    const currentGeneration = ++generation;
    cleanup();
    if (windowObject?.isSecureContext === false) {
      setStatus('unavailable', 'Camera access needs a secure HTTPS connection. You can still use the map.');
      return;
    }
    if (!video || typeof video.play !== 'function' || typeof mediaDevices?.getUserMedia !== 'function') {
      setStatus('unavailable', 'This browser has no available camera preview. You can still use the map and compass.');
      return;
    }
    const documentObject = windowObject?.document;
    if (documentObject?.hidden) {
      setStatus('unavailable', 'Return to this app before enabling the camera.');
      return;
    }
    setStatus('requesting', 'Waiting for camera access. Allow the camera to see the live preview.');
    const onVisibility = () => { if (documentObject?.hidden) stop(); };
    const onPageHide = () => stop();
    documentObject?.addEventListener?.('visibilitychange', onVisibility);
    windowObject?.addEventListener?.('pagehide', onPageHide);
    detachLifecycle = () => {
      documentObject?.removeEventListener?.('visibilitychange', onVisibility);
      windowObject?.removeEventListener?.('pagehide', onPageHide);
    };

    let candidate;
    let playback = false;
    try {
      // Invoke immediately: no asynchronous work precedes the permission request.
      candidate = await mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      if (currentGeneration !== generation) {
        stopTracks(candidate);
        return;
      }
      stream = candidate;
      // The preferred constraint can fall back to a front camera. Never infer
      // rear-camera alignment from the request, camera label, or stream itself.
      try {
        const reported = candidate.getVideoTracks?.()[0]?.getSettings?.().facingMode;
        facingMode = ['environment', 'user'].includes(reported) ? reported : 'unknown';
      } catch {
        facingMode = 'unknown';
      }
      const onEnded = () => {
        if (currentGeneration !== generation) return;
        generation += 1;
        cleanup();
        setStatus('unavailable', 'The camera stopped. Enable it again, or use the map and compass.');
      };
      const tracks = candidate.getTracks();
      for (const track of tracks) track.addEventListener?.('ended', onEnded);
      detachTracks = () => {
        for (const track of tracks) track.removeEventListener?.('ended', onEnded);
      };
      video.muted = true;
      video.playsInline = true;
      video.setAttribute?.('playsinline', '');
      video.srcObject = candidate;
      playback = true;
      await video.play();
      if (currentGeneration !== generation) {
        stopTracks(candidate);
        return;
      }
      active = true;
      setStatus('active', 'Live camera preview. The directional beacon uses your phone compass, not visual tracking.', { facingMode });
    } catch (error) {
      if (currentGeneration !== generation) {
        stopTracks(candidate);
        return;
      }
      cleanup();
      stopTracks(candidate);
      fail(error, playback);
    }
  }

  function stop() {
    generation += 1;
    cleanup();
    setStatus('idle', 'Camera off. You can still use the map and compass.');
  }

  return Object.freeze({ start, stop, get active() { return active; }, get facingMode() { return facingMode; } });
}

/**
 * Compass-based horizontal projection, not a tracked point in the camera image.
 * offset is clamped to [-1, 1]; offscreen targets stay on the correct edge even
 * when behind the camera. Invalid inputs return an invisible, neutral result.
 */
export function projectBeacon({ bearing, heading, horizontalFov = 60 } = {}) {
  if (!Number.isFinite(bearing) || !Number.isFinite(heading)
    || !Number.isFinite(horizontalFov) || horizontalFov <= 0 || horizontalFov >= 180) {
    return { visible: false, offset: 0, direction: null, delta: null };
  }
  const normalize = (degrees) => ((degrees % 360) + 360) % 360;
  const delta = normalize(bearing - heading + 180) - 180;
  const visible = Math.abs(delta) <= horizontalFov / 2;
  const offset = visible
    ? Math.max(-1, Math.min(1, Math.tan(delta * Math.PI / 180) / Math.tan(horizontalFov * Math.PI / 360)))
    : Math.sign(delta);
  return { visible, offset, direction: delta < 0 ? 'left' : delta > 0 ? 'right' : null, delta };
}
