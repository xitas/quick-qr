/* ============================================================
   Quick QR — share-view.js
   Sharing: the Share link dialog (copy the link, the phone's share sheet,
   sharing the image), and opening a shared link: a preview, then asking
   before anything replaces the current code. A damaged link changes nothing.
   Values from a link are checked (ShareLink.decode) and only ever go on the
   page as text.
   Depends on: ShareLink, Render, QrTypes, Store
   Exposes: ShareView
   ============================================================ */
var ShareView = (() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  let els = null;
  let hooks = {};
  let current = null;        // the code being shared
  let hashToClear = false;   // a link was opened: drop it from the address once the user edits

  const el = (tag, className, text) => {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  /* ------------------------------------------------------------
   * The Share link dialog.
   * ------------------------------------------------------------ */
  const hasPassword = (code) => code.type === 'wifi' && code.fields.security !== 'nopass' && !!code.fields.password;

  async function updateLink() {
    const include = hasPassword(current) && els.includePassword.checked;
    els.passwordNote.textContent = include
      ? '⚠ Anyone with the link can see the password.'
      : 'The password is left out of the link. People who open it type it themselves.';
    els.passwordNote.dataset.kind = include ? 'warn' : 'info';
    const hash = await ShareLink.encode(current, { includePassword: include });
    els.url.value = ShareLink.baseUrl(location) + hash;
    els.status.textContent = '';
  }

  async function openShare() {
    current = await hooks.getCode();
    if (!current) return;
    // The privacy note, the first time someone shares.
    const seen = Store.get(Store.KEYS.shareNote) === '1';
    els.privacy.hidden = seen;
    if (!seen) Store.set(Store.KEYS.shareNote, '1');
    els.passwordField.hidden = !hasPassword(current);
    els.includePassword.checked = false;
    els.logoNote.hidden = !current.logo;
    els.native.hidden = !(navigator.share);
    els.image.hidden = !(await canShareImage());
    await updateLink();
    els.dialog.showModal();
    els.url.select();
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(els.url.value);
      els.status.textContent = 'Link copied';
    } catch {
      els.url.select();
      els.status.textContent = 'Select the link and copy it.';
    }
  }

  async function shareNative() {
    try {
      await navigator.share({ title: 'QR code', url: els.url.value });
      els.status.textContent = 'Shared';
    } catch (err) {
      // Closing the share sheet isn't an error.
      if (!err || err.name !== 'AbortError') els.status.textContent = 'Couldn’t open the share sheet. Copy the link instead.';
    }
  }

  async function imageFile() {
    const blob = await hooks.getPng();
    return blob ? new File([blob], 'qr-code.png', { type: 'image/png' }) : null;
  }

  async function canShareImage() {
    if (!navigator.canShare || !navigator.share) return false;
    try {
      return navigator.canShare({ files: [new File([new Uint8Array(1)], 'qr-code.png', { type: 'image/png' })] });
    } catch {
      return false;
    }
  }

  async function shareImage() {
    try {
      const file = await imageFile();
      await navigator.share({ files: [file], title: 'QR code' });
      els.status.textContent = 'Shared';
    } catch (err) {
      if (!err || err.name !== 'AbortError') els.status.textContent = 'Couldn’t share the image. Download it instead.';
    }
  }

  /* ------------------------------------------------------------
   * Opening a shared link.
   * ------------------------------------------------------------ */
  function showLinkStatus(text) {
    els.linkStatus.textContent = text;
    els.linkStatus.dataset.kind = 'error';
    els.linkStatus.hidden = !text;
  }

  function clearHash() {
    if (!ShareLink.isShareHash(location.hash)) return;
    try {
      history.replaceState(null, '', location.pathname + location.search);
    } catch { /* some file:// pages don't allow it */ }
  }

  function describe(code) {
    const rows = [['Type', QrTypes.TYPES[code.type].label]];
    const built = QrTypes.TYPES[code.type].build(code.fields);
    const summary = built.status === 'ok' ? built.summary : (code.fields.ssid || '');
    if (summary) rows.push(['Content', summary]);
    if (code.type === 'wifi') rows.push(['Password', code.passwordIncluded ? 'Included in the link' : 'Not included: you’ll type it']);
    return rows;
  }

  function preview(code) {
    const built = QrTypes.TYPES[code.type].build(code.fields);
    const payload = built.status === 'ok' ? built.payload : QrTypes.wifiPayload(code.fields, { includePassword: false });
    Render.drawToCanvas(els.preview, Render.createQr(payload, code.ecl), 360, { ...code.style, fg: code.fg, bg: code.bg });
  }

  async function openFromHash() {
    const hash = location.hash;
    if (!ShareLink.isShareHash(hash)) return;
    const out = await ShareLink.decode(hash);
    if (out.error) {
      showLinkStatus(out.error === 'unsupported'
        ? 'This browser can’t open this link. Try a newer browser. Nothing was changed.'
        : 'This link seems to be incomplete. Nothing was changed.');
      return;
    }
    showLinkStatus('');
    const { code } = out;
    preview(code);
    els.details.replaceChildren(...describe(code).flatMap(([k, v]) => [el('dt', '', k), el('dd', '', v)]));
    els.linkDialog.returnValue = '';
    els.linkDialog.showModal();
    await new Promise((resolve) => els.linkDialog.addEventListener('close', resolve, { once: true }));
    if (els.linkDialog.returnValue !== 'open') return;
    hooks.openCode(code);
    hashToClear = true;
  }

  function init(options) {
    hooks = options;
    els = {
      button: $('#shareLink'),
      dialog: $('#shareDialog'),
      privacy: $('#sharePrivacy'),
      passwordField: $('#sharePasswordField'),
      includePassword: $('#shareIncludePassword'),
      passwordNote: $('#sharePasswordNote'),
      logoNote: $('#shareLogoNote'),
      url: $('#shareUrl'),
      status: $('#shareStatus'),
      copy: $('#shareCopy'),
      native: $('#shareNative'),
      image: $('#shareImage'),
      linkStatus: $('#linkStatus'),
      linkDialog: $('#linkDialog'),
      preview: $('#linkPreview'),
      details: $('#linkDetails'),
    };
    els.button.addEventListener('click', openShare);
    els.includePassword.addEventListener('change', updateLink);
    els.copy.addEventListener('click', copyLink);
    els.native.addEventListener('click', shareNative);
    els.image.addEventListener('click', shareImage);
    // Once the user changes the opened code, the link no longer describes it.
    document.getElementById('qrForm').addEventListener('input', () => {
      if (hashToClear) { hashToClear = false; clearHash(); }
    });
    window.addEventListener('hashchange', openFromHash);
    openFromHash();
  }

  return { init, openFromHash };
})();
