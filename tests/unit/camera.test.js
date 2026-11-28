// Camera: which messages people see, and when the camera can't be used at all.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Camera = require(path.join(__dirname, '..', '..', 'assets', 'js', 'camera.js'));

const err = (name) => ({ name });

describe('messageFor', () => {
  test('denied permission', () => {
    for (const name of ['NotAllowedError', 'PermissionDeniedError', 'SecurityError']) {
      assert.equal(Camera.messageFor(err(name)), Camera.MESSAGES.denied, name);
    }
    assert.match(Camera.MESSAGES.denied, /^Camera access was blocked\./);
  });

  test('no camera', () => {
    for (const name of ['NotFoundError', 'DevicesNotFoundError', 'OverconstrainedError']) {
      assert.equal(Camera.messageFor(err(name)), Camera.MESSAGES.notFound, name);
    }
  });

  test('camera in use by another app', () => {
    for (const name of ['NotReadableError', 'TrackStartError', 'AbortError']) {
      assert.equal(Camera.messageFor(err(name)), Camera.MESSAGES.inUse, name);
    }
  });

  test('anything else gets a general message', () => {
    for (const e of [err('TypeError'), err(undefined), null, undefined, 'boom']) {
      assert.equal(Camera.messageFor(e), Camera.MESSAGES.other);
    }
  });
});

describe('unavailable', () => {
  test('file:// always needs the online version or a local server', () => {
    assert.equal(Camera.unavailable({ protocol: 'file:', hasGetUserMedia: true }), 'needsServer');
    assert.equal(Camera.MESSAGES.needsServer, 'The camera needs the online version or a local server. It can’t start when the page is opened as a file.');
  });

  test('plain http (not localhost) has no camera API, so it needs a server too', () => {
    assert.equal(Camera.unavailable({ protocol: 'http:', hasGetUserMedia: false }), 'needsServer');
  });

  test('a browser without the camera API', () => {
    assert.equal(Camera.unavailable({ protocol: 'https:', hasGetUserMedia: false }), 'unsupported');
  });

  test('https and localhost with the API are fine', () => {
    assert.equal(Camera.unavailable({ protocol: 'https:', hasGetUserMedia: true }), null);
    assert.equal(Camera.unavailable({ protocol: 'http:', hasGetUserMedia: true }), null);
  });
});

test('camera.js loads without touching the camera', () => {
  assert.equal(Camera.active, false);
  assert.doesNotThrow(() => Camera.stop());
});
