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

describe('storage keys', () => {
  test('keys are unchanged so existing saved data still loads', () => {
    const { Store } = loadStore();
    assert.deepEqual(plain(Store.KEYS), { theme: 'quickqr-theme', history: 'quickqr-history' });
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
      null, 3, 'str', {},
      entry({ type: 'sms' }),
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
    const { Store } = withSaved([{ junk: true }, a]);
    const b = entry();
    assert.deepEqual(plain(Store.addToHistory(b, null)).map((e) => e.id), [b.id, a.id]);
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
    assert.doesNotThrow(() => Store.clearHistory());
  });

  test('clearHistory removes the saved list', () => {
    const { Store, localStorage } = withSaved([entry()]);
    Store.clearHistory();
    assert.equal(localStorage.getItem(KEY), null);
  });
});

describe('known bugs', () => {
  test('entries whose type is an Object.prototype name are ignored', { todo: 'TYPES[e.type] is truthy for "constructor", "toString" etc., and the app then crashes when the entry is loaded' }, () => {
    const saved = ['constructor', 'toString', 'hasOwnProperty', '__proto__'].map((type) => entry({ type }));
    assert.deepEqual(plain(withSaved(saved).Store.loadHistory()), []);
  });

  test('entries without a text summary or a fields object are ignored', { todo: 'only type and thumb are checked; the list then shows "undefined"' }, () => {
    const saved = [entry({ summary: undefined }), entry({ summary: { a: 1 } }), entry({ fields: 'oops' })];
    assert.deepEqual(plain(withSaved(saved).Store.loadHistory()), []);
  });
});
