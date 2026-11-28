/* ============================================================
   Quick QR — camera.js
   Starts and stops the camera for Read mode. Permission is only asked for
   when the user clicks Scan with camera. The back camera is the default;
   other cameras and the torch are offered where the device has them.
   stop() always stops every track, so the camera light goes off.
   messageFor() is pure and turns a camera error into a plain message.
   Exposes: Camera
   ============================================================ */
var Camera = (() => {
  'use strict';

  const MESSAGES = {
    needsServer: 'The camera needs the online version or a local server. It can’t start when the page is opened as a file.',
    denied: 'Camera access was blocked. Allow the camera for this page in your browser settings, then try again.',
    notFound: 'No camera was found on this device.',
    inUse: 'The camera is being used by another app. Close that app, then try again.',
    unsupported: 'This browser can’t use the camera here. You can still choose or paste an image.',
    other: 'Couldn’t start the camera. Try again, or choose or paste an image instead.',
  };

  // Is the camera available at all on this page? Returns a message key, or null.
  // Browsers only allow the camera on https:// and on localhost.
  function unavailable({ protocol, hasGetUserMedia }) {
    if (protocol === 'file:') return 'needsServer';
    if (!hasGetUserMedia) return protocol === 'http:' ? 'needsServer' : 'unsupported';
    return null;
  }

  // A plain message for an error from getUserMedia (pure).
  function messageFor(error) {
    const name = error && error.name;
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') return MESSAGES.denied;
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return MESSAGES.notFound;
    if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return MESSAGES.inUse;
    return MESSAGES.other;
  }

  let stream = null;

  const videoTrack = () => (stream ? stream.getVideoTracks()[0] || null : null);

  function stop(video) {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    if (video) {
      video.pause();
      video.srcObject = null;
    }
  }

  // Start a camera: the back one by default, or a specific one by deviceId.
  async function start(video, { deviceId = null } = {}) {
    stop(video);
    const video_ = deviceId
      ? { deviceId: { exact: deviceId } }
      : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } };
    stream = await navigator.mediaDevices.getUserMedia({ video: video_, audio: false });
    video.muted = true;
    video.setAttribute('playsinline', '');
    video.srcObject = stream;
    try { await video.play(); } catch { /* the frames still arrive */ }
    return info();
  }

  function info() {
    const track = videoTrack();
    if (!track) return { deviceId: null, torch: false };
    const caps = typeof track.getCapabilities === 'function' ? track.getCapabilities() : {};
    const settings = typeof track.getSettings === 'function' ? track.getSettings() : {};
    return { deviceId: settings.deviceId || null, torch: !!(caps && caps.torch) };
  }

  async function cameras() {
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      return list.filter((d) => d.kind === 'videoinput');
    } catch {
      return [];
    }
  }

  async function setTorch(on) {
    const track = videoTrack();
    if (!track) return false;
    await track.applyConstraints({ advanced: [{ torch: on }] });
    return true;
  }

  return {
    MESSAGES, unavailable, messageFor, start, stop, cameras, setTorch, info,
    get active() { return !!stream && stream.getTracks().some((t) => t.readyState === 'live'); },
  };
})();

// Lets Node tests require() this file; ignored in the browser.
if (typeof module !== 'undefined' && module.exports) module.exports = Camera;
