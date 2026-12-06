// Stand-ins for the camera tests (camera.spec.js, offline-camera.spec.js).
// recordStreams and fakeCamera run in the page (addInitScript).
'use strict';

// Record every stream the page gets, so the test can check each track is stopped.
function recordStreams() {
  window.__streams = [];
  window.__gumCalls = [];
  const md = navigator.mediaDevices;
  if (!md || !md.getUserMedia) return;
  const original = md.getUserMedia.bind(md);
  md.getUserMedia = async (constraints) => {
    window.__gumCalls.push(JSON.parse(JSON.stringify(constraints)));
    const stream = await (window.__fakeGetUserMedia || original)(constraints);
    window.__streams.push(stream);
    return stream;
  };
}

// A camera that films a QR code (or nothing): a canvas stream. Options can add
// a second camera, a torch, or make getUserMedia fail with an error name.
function fakeCamera({ payload = null, cameras = 1, torch = false, error = null } = {}) {
  window.__torchCalls = [];
  window.__fakeGetUserMedia = async () => {
    if (error) throw new DOMException('fake camera error', error);
    const c = document.createElement('canvas');
    c.width = 640;
    c.height = 480;
    const ctx = c.getContext('2d');
    let code = null;
    const draw = () => {
      ctx.fillStyle = '#dedede';
      ctx.fillRect(0, 0, 640, 480);
      if (payload && !code && window.Render) {
        code = document.createElement('canvas');
        Render.drawToCanvas(code, Render.createQr(payload, 'M'), 320, '#000000', '#ffffff');
      }
      if (code) ctx.drawImage(code, 160, 80);
    };
    draw();
    const stream = c.captureStream(15);
    const timer = setInterval(draw, 60);
    stream.getVideoTracks()[0].addEventListener('ended', () => clearInterval(timer));
    return stream;
  };
  if (cameras > 1) {
    navigator.mediaDevices.enumerateDevices = async () => [
      { kind: 'videoinput', deviceId: 'back-camera', label: 'Back camera', groupId: 'a' },
      { kind: 'videoinput', deviceId: 'front-camera', label: 'Front camera', groupId: 'b' },
    ];
  }
  if (torch) {
    const proto = MediaStreamTrack.prototype;
    const caps = proto.getCapabilities;
    proto.getCapabilities = function () { return { ...(caps ? caps.call(this) : {}), torch: true }; };
    proto.applyConstraints = async function (c) { window.__torchCalls.push(JSON.parse(JSON.stringify(c))); };
  }
}

const allTracksStopped = (page) => page.evaluate(() =>
  window.__streams.length > 0 && window.__streams.every((s) => s.getTracks().every((t) => t.readyState === 'ended')));

module.exports = { recordStreams, fakeCamera, allTracksStopped };
