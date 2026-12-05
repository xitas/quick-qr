'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { loadStore, fakeLocalStorage } = require('../helpers/app.js');

const KEY = 'quickqr-history';
const THUMB = 'data:image/png;base64,iVBORw0KGgo=';
// Store runs in its own context, so compare plain JSON copies of what it returns.
const plain = (v) => JSON.parse(JSON.stringify(v));

let seq = 0;
function entry(over = {}) {
  seq++;
  return {
    id: 'id' + seq,
    key: JSON.stringify(['text', 'payload ' + seq, '#000000', '#ffffff', 512, 'M']),
    type: 'text',
    fields: { content: 'payload ' + seq },
    fg: '#000000', bg: '#ffffff', size: 512, ecl: 'M',
    summary: 'payload ' + seq,
    thumb: THUMB,
    ...over,
  };
}

function withSaved(value) {
  const ls = fakeLocalStorage();
  if (value !== undefined) ls.setItem(KEY, typeof value === 'string' ? value : JSON.stringify(value));
  return loadStore(ls);
}

// Records what it was asked to draw, and returns a recognisable thumbnail.
function thumbRecorder() {
  const calls = [];
  const thumbFor = (payload, code) => {
    calls.push({ payload, fg: code.fg, bg: code.bg, ecl: code.ecl });
    return 'data:image/png;base64,' + Buffer.from(payload).toString('base64');
  };
  return { calls, thumbFor };
}

const wifiCode = (over = {}) => ({
  type: 'wifi',
  payload: 'WIFI:T:WPA;S:Home;P:hunter2pass;;',
  summary: 'Home',
  fields: { ssid: 'Home', security: 'WPA', password: 'hunter2pass', hidden: false },
  fg: '#112233', bg: '#ffeedd', size: 512, ecl: 'Q',
  ...over,
});

describe('storage keys', () => {
  test('keys are unchanged so existing saved data still loads', () => {
    const { Store } = loadStore();
    assert.deepEqual(plain(Store.KEYS), {
      theme: 'quickqr-theme',
      history: 'quickqr-history',
      rememberWifi: 'quickqr-remember-wifi-passwords',
      mode: 'quickqr-mode',
      shareNote: 'quickqr-share-note-seen',
    });
    assert.equal(Store.HISTORY_LIMIT, 10);
  });
});

describe('loadHistory', () => {
  test('returns an empty list when nothing is saved', () => {
    assert.deepEqual(plain(withSaved().Store.loadHistory()), []);
  });

  test('returns saved entries in order', () => {
    const list = [entry(), entry()];
    assert.deepEqual(plain(withSaved(list).Store.loadHistory()), list);
  });

  test('ignores damaged JSON and non-list values', () => {
    for (const raw of ['{not json', '"text"', '42', 'null', '{"a":1}']) {
      assert.deepEqual(plain(withSaved(raw).Store.loadHistory()), [], raw);
    }
  });

  test('drops entries with an unknown type or a missing or non-PNG thumbnail', () => {
    const good = entry();
    const saved = [
      null, 3, 'str', {}, [],
      entry({ type: 'fax' }),
      entry({ type: undefined }),
      entry({ thumb: undefined }),
      entry({ thumb: 42 }),
      entry({ thumb: 'data:image/svg+xml;base64,PHN2Zz4=' }),
      entry({ thumb: 'javascript:alert(1)' }),
      entry({ thumb: 'https://example.com/x.png' }),
      good,
    ];
    assert.deepEqual(plain(withSaved(saved).Store.loadHistory()), [good]);
  });

  // Fixed bug: TYPES[e.type] was truthy for Object.prototype names.
  test('rejects types that are Object.prototype names', () => {
    const saved = ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf'].map((type) => entry({ type }));
    assert.deepEqual(plain(withSaved(saved).Store.loadHistory()), []);
  });

  // Fixed bug: only type and thumb were checked, so the list showed "undefined".
  test('rejects entries with a missing or wrong-typed summary, fields, colors or settings', () => {
    const bad = [
      entry({ summary: undefined }), entry({ summary: { a: 1 } }), entry({ summary: 5 }),
      entry({ fields: undefined }), entry({ fields: 'oops' }), entry({ fields: null }), entry({ fields: ['a'] }),
      entry({ fg: undefined }), entry({ fg: 'red' }), entry({ fg: '#12345' }), entry({ bg: 'url(x)' }), entry({ bg: 7 }),
      entry({ size: '512' }), entry({ size: NaN }), entry({ ecl: 'X' }), entry({ ecl: undefined }),
      entry({ id: 1 }), entry({ key: null }),
    ];
    const good = entry();
    assert.deepEqual(plain(withSaved([...bad, good]).Store.loadHistory()), [good]);
  });

  test('isValidEntry accepts entries saved by the original version', () => {
    const { Store } = loadStore();
    const old = require('../fixtures/old-version-history.json');
    assert.equal(old.length, 2);
    for (const e of old) assert.equal(Store.isValidEntry(e), true, e.summary);
  });
});

describe('addToHistory', () => {
  test('puts the new entry first and saves it', () => {
    const a = entry();
    const b = entry();
    const { Store, localStorage } = withSaved([a]);
    const out = Store.addToHistory(b, null);
    assert.deepEqual(plain(out), [b, a]);
    assert.deepEqual(JSON.parse(localStorage.getItem(KEY)), [b, a]);
  });

  test('removes an older entry with the same key (exact duplicate)', () => {
    const a = entry();
    const b = entry();
    const again = entry({ key: a.key });
    const { Store } = withSaved([b, a]);
    assert.deepEqual(plain(Store.addToHistory(again, null)).map((e) => e.id), [again.id, b.id]);
  });

  test('replaces the draft entry being edited', () => {
    const a = entry();
    const draft = entry();
    const refined = entry();
    const { Store } = withSaved([draft, a]);
    assert.deepEqual(plain(Store.addToHistory(refined, draft.id)).map((e) => e.id), [refined.id, a.id]);
  });

  test('keeps only the 10 newest entries', () => {
    const saved = Array.from({ length: 10 }, () => entry());
    const { Store, localStorage } = withSaved(saved);
    const fresh = entry();
    const out = plain(Store.addToHistory(fresh, null));
    assert.equal(out.length, 10);
    assert.equal(out[0].id, fresh.id);
    assert.equal(out[9].id, saved[8].id);
    assert.equal(JSON.parse(localStorage.getItem(KEY)).length, 10);
  });

  test('drops damaged saved entries while adding', () => {
    const a = entry();
    const { Store } = withSaved([{ junk: true }, entry({ type: 'constructor' }), a]);
    const b = entry();
    assert.deepEqual(plain(Store.addToHistory(b, null)).map((e) => e.id), [b.id, a.id]);
  });
});

describe('makeEntry and WiFi passwords (fixed bug: passwords were saved in plain text)', () => {
  test('by default the password is left out of the fields, the key and the thumbnail', () => {
    const { Store } = loadStore();
    const { calls, thumbFor } = thumbRecorder();
    const e = plain(Store.makeEntry(wifiCode(), { thumbFor }));
    assert.equal(JSON.stringify(e).includes('hunter2pass'), false);
    assert.deepEqual(e.fields, { ssid: 'Home', security: 'WPA', hidden: false });
    assert.equal(e.passwordOmitted, true);
    assert.equal(e.key, JSON.stringify(['wifi', 'WIFI:T:WPA;S:Home;;', '#112233', '#ffeedd', 512, 'Q']));
    // The thumbnail is drawn from the payload without the password, in the code's colors.
    assert.deepEqual(calls, [{ payload: 'WIFI:T:WPA;S:Home;;', fg: '#112233', bg: '#ffeedd', ecl: 'Q' }]);
    assert.equal(Store.isValidEntry(e), true);
  });

  test('the password is kept when the user turned the option on', () => {
    const { Store } = loadStore();
    const { calls, thumbFor } = thumbRecorder();
    const e = plain(Store.makeEntry(wifiCode(), { rememberWifiPasswords: true, thumbFor }));
    assert.equal(e.fields.password, 'hunter2pass');
    assert.equal(e.passwordOmitted, undefined);
    assert.equal(calls[0].payload, 'WIFI:T:WPA;S:Home;P:hunter2pass;;');
  });

  test('open networks have nothing to leave out', () => {
    const { Store } = loadStore();
    const { thumbFor } = thumbRecorder();
    const e = plain(Store.makeEntry(wifiCode({
      payload: 'WIFI:T:nopass;S:Cafe;;', fields: { ssid: 'Cafe', security: 'nopass', password: '', hidden: false },
    }), { thumbFor }));
    assert.equal(e.passwordOmitted, undefined);
    assert.equal(e.key, JSON.stringify(['wifi', 'WIFI:T:nopass;S:Cafe;;', '#112233', '#ffeedd', 512, 'Q']));
  });

  test('other types keep the same key format as before, so duplicates still match', () => {
    const { Store } = loadStore();
    const { thumbFor } = thumbRecorder();
    const e = Store.makeEntry({
      type: 'phone', payload: 'tel:+15550002222', summary: '+1 555 000 2222', fields: { phone: '+1 555 000 2222' },
      fg: '#000000', bg: '#ffffff', size: 512, ecl: 'M',
    }, { thumbFor });
    const old = require('../fixtures/old-version-history.json')[0];
    assert.equal(e.key, old.key);
  });

  test('the remember option is off by default and saved under its own key', () => {
    const { Store, localStorage } = loadStore();
    assert.equal(Store.rememberWifiPasswords(), false);
    Store.setRememberWifiPasswords(true);
    assert.equal(localStorage.getItem('quickqr-remember-wifi-passwords'), '1');
    assert.equal(Store.rememberWifiPasswords(), true);
    Store.setRememberWifiPasswords(false);
    assert.equal(localStorage.getItem('quickqr-remember-wifi-passwords'), null);
  });
});

describe('removeSavedWifiPasswords', () => {
  // The shape the original version saved: password in fields, key and thumbnail.
  const oldWifi = () => entry({
    id: 'wifi-old',
    type: 'wifi',
    key: JSON.stringify(['wifi', 'WIFI:T:WPA;S:Home;P:hunter2pass;;', '#000000', '#ffffff', 512, 'M']),
    fields: { ssid: 'Home', security: 'WPA', password: 'hunter2pass', hidden: false },
    summary: 'Home',
  });

  test('removes passwords from fields, key and thumbnail, keeping the entry in place', () => {
    const other = entry();
    const { Store, localStorage } = withSaved([other, oldWifi()]);
    const { calls, thumbFor } = thumbRecorder();
    assert.equal(Store.removeSavedWifiPasswords(thumbFor), 1);
    const raw = localStorage.getItem(KEY);
    assert.equal(raw.includes('hunter2pass'), false);
    const list = JSON.parse(raw);
    assert.deepEqual(list.map((e) => e.id), [other.id, 'wifi-old']);
    assert.deepEqual(list[0], other);
    assert.deepEqual(list[1].fields, { ssid: 'Home', security: 'WPA', hidden: false });
    assert.equal(list[1].passwordOmitted, true);
    assert.equal(list[1].summary, 'Home');
    assert.deepEqual(calls.map((c) => c.payload), ['WIFI:T:WPA;S:Home;;']);
  });

  test('does nothing (and saves nothing) when no passwords are saved', () => {
    const list = [entry(), entry({ type: 'wifi', fields: { ssid: 'X', security: 'nopass', password: '', hidden: false } })];
    const { Store, localStorage } = withSaved(list);
    const before = localStorage.getItem(KEY);
    assert.equal(Store.removeSavedWifiPasswords(thumbRecorder().thumbFor), 0);
    assert.equal(localStorage.getItem(KEY), before);
  });

  test('a second run finds nothing left to remove', () => {
    const { Store } = withSaved([oldWifi()]);
    const { thumbFor } = thumbRecorder();
    assert.equal(Store.removeSavedWifiPasswords(thumbFor), 1);
    assert.equal(Store.removeSavedWifiPasswords(thumbFor), 0);
  });

  test('an entry whose thumbnail cannot be redrawn is dropped, not kept with its password', () => {
    const { Store, localStorage } = withSaved([oldWifi()]);
    assert.equal(Store.removeSavedWifiPasswords(() => { throw new Error('too long'); }), 1);
    assert.deepEqual(JSON.parse(localStorage.getItem(KEY)), []);
  });
});

describe('blocked storage', () => {
  test('nothing throws when localStorage is unavailable', () => {
    const { Store } = loadStore(fakeLocalStorage({ throwing: true }));
    assert.equal(Store.get(KEY), null);
    assert.equal(Store.set(KEY, 'x'), false);
    assert.doesNotThrow(() => Store.remove(KEY));
    assert.deepEqual(plain(Store.loadHistory()), []);
    const e = entry();
    assert.deepEqual(plain(Store.addToHistory(e, null)), [e]);
    assert.equal(Store.rememberWifiPasswords(), false);
    assert.equal(Store.removeSavedWifiPasswords(thumbRecorder().thumbFor), 0);
    assert.doesNotThrow(() => Store.clearHistory());
  });

  test('clearHistory removes the saved list', () => {
    const { Store, localStorage } = withSaved([entry()]);
    Store.clearHistory();
    assert.equal(localStorage.getItem(KEY), null);
  });
});

describe('style settings in history', () => {
  const code = (style) => ({
    type: 'phone', payload: 'tel:+15550002222', summary: '+1 555 000 2222', fields: { phone: '+1 555 000 2222' },
    fg: '#000000', bg: '#ffffff', size: 512, ecl: 'M', style,
  });

  test('a default-style entry is saved exactly as before styles existed', () => {
    const { Store } = loadStore();
    const { thumbFor } = thumbRecorder();
    for (const style of [undefined, {}]) {
      const e = plain(Store.makeEntry(code(style), { thumbFor, id: 'x' }));
      assert.equal(e.style, undefined);
      assert.equal(e.key, require('../fixtures/old-version-history.json')[0].key);
    }
  });

  test('other settings are saved with the entry, are part of its key, and reach the thumbnail', () => {
    const { Store } = loadStore();
    const seen = [];
    const thumbFor = (payload, c) => { seen.push(c.style); return THUMB; };
    const e = plain(Store.makeEntry(code({ quiet: 2 }), { thumbFor, id: 'x' }));
    assert.deepEqual(e.style, { quiet: 2 });
    assert.equal(e.key, JSON.stringify(['phone', 'tel:+15550002222', '#000000', '#ffffff', 512, 'M', { quiet: 2 }]));
    assert.deepEqual(plain(seen), [{ quiet: 2 }]);
    // The same code in another style is a separate entry, not a duplicate.
    const plainEntry = plain(Store.makeEntry(code({}), { thumbFor, id: 'y' }));
    assert.notEqual(plainEntry.key, e.key);
  });

  test('entries with a style that isn’t an object are skipped; older entries without one load', () => {
    const good = entry();
    const styled = entry({ style: { quiet: 1 } });
    const { Store } = withSaved([good, styled, entry({ style: 'quiet' }), entry({ style: [1] }), entry({ style: null })]);
    assert.deepEqual(plain(Store.loadHistory()).map((e) => e.id), [good.id, styled.id]);
  });

  test('removing WiFi passwords keeps the entry’s style', () => {
    const ls = fakeLocalStorage();
    ls.setItem(KEY, JSON.stringify([{
      id: 'w', key: 'k', type: 'wifi', summary: 'Home',
      fields: { ssid: 'Home', security: 'WPA', password: 'hunter2pass', hidden: false },
      fg: '#000000', bg: '#ffffff', size: 512, ecl: 'M', thumb: THUMB, style: { quiet: 6 },
    }]));
    const { Store } = loadStore(ls);
    const { thumbFor } = thumbRecorder();
    assert.equal(Store.removeSavedWifiPasswords(thumbFor), 1);
    const [e] = plain(Store.loadHistory());
    assert.deepEqual(e.style, { quiet: 6 });
    assert.equal(e.fields.password, undefined);
  });
});
