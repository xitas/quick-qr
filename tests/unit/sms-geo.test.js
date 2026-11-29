// SMS and Location: building, validation, reading back and scanning.
'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { QrTypes, QrParse, Render } = require('../helpers/app.js');
const { fakeCanvas, decodeBoth } = require('../helpers/pixels.js');

const sms = (phone, message = '') => QrTypes.TYPES.sms.build({ phone, message });
const geo = (lat, lng, name = '') => QrTypes.TYPES.geo.build({ lat, lng, name });

describe('SMS', () => {
  test('SMSTO:number:message, with the number normalised like the Phone type', () => {
    assert.equal(sms('+1 (555) 123-4567', 'Hello').payload, 'SMSTO:+15551234567:Hello');
    assert.equal(sms('555.123.4567').payload, 'SMSTO:5551234567:');
    assert.equal(sms(' +44 20 7946 0958 ', '  trimmed  ').payload, 'SMSTO:+442079460958:trimmed');
    assert.equal(sms('+15551234567', 'x').summary, '+15551234567');
  });

  test('the message keeps colons, line breaks and emoji as they are', () => {
    assert.equal(sms('+15551234567', 'At 7:30?\nSee you 😀').payload, 'SMSTO:+15551234567:At 7:30?\nSee you 😀');
  });

  test('the number uses exactly the Phone type’s validation', () => {
    for (const bad of ['call me', '12', '1'.repeat(16), '12+34']) {
      const res = sms(bad, 'hi');
      const phone = QrTypes.TYPES.phone.build({ phone: bad });
      assert.equal(res.status, 'invalid', bad);
      assert.equal(res.field, 'phone');
      assert.equal(res.message, phone.message, bad);
    }
    assert.equal(sms('', 'hi').status, 'empty');
    assert.equal(sms('', 'hi').message, 'Enter the phone number the message should go to.');
  });
});

describe('Location', () => {
  test('geo:lat,lng, with "." or "," as the decimal mark', () => {
    assert.equal(geo('51.5007', '-0.1246').payload, 'geo:51.5007,-0.1246');
    assert.equal(geo('51,5007', '-0,1246').payload, 'geo:51.5007,-0.1246');
    assert.equal(geo('+12', '-.5').payload, 'geo:12,-0.5');
    assert.equal(geo('0', '0').payload, 'geo:0,0');
  });

  test('a pasted "lat, lng" pair in either box fills both', () => {
    for (const pair of ['51.5007, -0.1246', '51.5007 -0.1246', '51,5007; -0,1246', '51.5007,-0.1246', ' 51.5007 ,  -0.1246 ']) {
      assert.equal(geo(pair, '').payload, 'geo:51.5007,-0.1246', pair);
      assert.equal(geo('', pair).payload, 'geo:51.5007,-0.1246', pair);
    }
    // A single number with a decimal comma isn't a pair.
    assert.equal(QrTypes.splitCoordinatePair('51,5007'), null);
  });

  test('range checks: −90 to 90 and −180 to 180, inclusive', () => {
    assert.equal(geo('90', '180').status, 'ok');
    assert.equal(geo('-90', '-180').status, 'ok');
    assert.equal(geo('90.0001', '0').message, 'Latitude must be between −90 and 90.');
    assert.equal(geo('-91', '0').field, 'lat');
    assert.equal(geo('0', '180.5').message, 'Longitude must be between −180 and 180.');
    assert.equal(geo('0', '-181').field, 'lng');
  });

  test('numbers only, with messages on the right field', () => {
    assert.equal(geo('north', '0').message, 'Latitude must be a number, like 51.5007.');
    assert.equal(geo('1', '2e3').message, 'Longitude must be a number, like -0.1246.');
    assert.equal(geo('1.2.3', '0').field, 'lat');
    assert.equal(geo('', '0').status, 'empty');
    assert.equal(geo('1', '').field, 'lng');
  });

  test('the name goes in ?q=lat,lng(Name), fully encoded', () => {
    assert.equal(geo('51.5007', '-0.1246', 'Big Ben (London)').payload,
      'geo:51.5007,-0.1246?q=51.5007,-0.1246(Big%20Ben%20%28London%29)');
    assert.equal(geo('1', '2', "Café & Bar's #1 😀").payload,
      'geo:1,2?q=1,2(Caf%C3%A9%20%26%20Bar%27s%20%231%20%F0%9F%98%80)');
    assert.equal(geo('1', '2', 'Spot').summary, 'Spot');
    assert.equal(geo('1', '2').summary, '1, 2');
  });
});

describe('read back with QrParse', () => {
  test('SMSTO: and sms: links both open the SMS tab', () => {
    for (const [raw, phone, message] of [
      ['SMSTO:+15551234567:Hello: there', '+15551234567', 'Hello: there'],
      ['smsto:+15551234567:', '+15551234567', ''],
      ['sms:+15551234567?body=Hi%20there', '+15551234567', 'Hi there'],
      ['sms:+15551234567;?&body=iOS%20style', '+15551234567', 'iOS style'],
      ['SMS:+15551234567', '+15551234567', ''],
    ]) {
      const p = QrParse.parse(raw);
      assert.equal(p.type, 'sms', raw);
      assert.deepEqual({ ...p.fields }, { phone, message }, raw);
    }
  });

  test('geo: opens the Location tab with the name from ?q=', () => {
    for (const [raw, fields] of [
      ['geo:51.5007,-0.1246?q=51.5007,-0.1246(Big%20Ben%20%28London%29)', { lat: '51.5007', lng: '-0.1246', name: 'Big Ben (London)' }],
      ['geo:51.5,-0.12?q=Big+Ben', { lat: '51.5', lng: '-0.12', name: 'Big Ben' }],
      ['geo:1,2?q=1,2', { lat: '1', lng: '2', name: '' }],
      ['geo:1,2,30;u=5', { lat: '1', lng: '2', name: '' }],
    ]) {
      const p = QrParse.parse(raw);
      assert.equal(p.type, 'geo', raw);
      assert.deepEqual({ ...p.fields }, fields, raw);
    }
  });

  test('an SMS number that the Phone rules reject falls back to text', () => {
    assert.equal(QrParse.parse('SMSTO:12:too short').type, 'text');
  });
});

describe('scanning', () => {
  for (const [name, payload] of [
    ['SMS', sms('+1 555 123 4567', 'Running late: 10 min 😀').payload],
    ['Location', geo('-33.8568', '151.2153', 'Sydney Opera House (Bennelong Point)').payload],
  ]) {
    test(`${name} codes scan with both readers`, async () => {
      for (const ecl of ['L', 'H']) {
        const canvas = fakeCanvas();
        Render.drawToCanvas(canvas, Render.createQr(payload, ecl), 512, '#000000', '#ffffff');
        const d = await decodeBoth({ data: canvas.data, width: 512, height: 512 });
        assert.deepEqual(d, { jsqr: payload, zxing: payload });
      }
    });
  }
});
