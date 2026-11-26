# Quick QR

A simple QR code generator that runs entirely in your browser. Nothing you type is uploaded.

**Live demo:** [https://xitas.github.io/quick-qr/](https://xitas.github.io/quick-qr/)

## Features

- **QR types:** text or URL, WiFi, phone number, email and contact card (vCard)
- **Live preview** that updates as you type
- **Customization:** foreground and background colors, size from 128 to 1024 px, and error correction level (L, M, Q or H)
- **Export:** download as PNG or SVG, or copy the image to the clipboard
- **History:** the last 10 codes are saved in your browser; click one to reload it
- **Checks:** inline messages for invalid input, and a warning when colors have too little contrast to scan
- **Light and dark mode**, keyboard navigation and screen-reader labels

## Run locally

Use the [live demo](https://xitas.github.io/quick-qr/), or open `index.html` in a browser. There is no build step.

If **Copy image** is blocked when the page is opened as a local file, serve the folder instead:

```sh
npx serve .
# or
python -m http.server
```

## Deploy

- **GitHub Pages:** push the repo, open **Settings → Pages**, and deploy from your branch with the root folder `/`.
- **Netlify:** drag the folder onto [app.netlify.com/drop](https://app.netlify.com/drop), or import the repo with no build command and `/` as the publish directory.

## Offline use

The QR library ([qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator)) loads from cdnjs. To use the app offline, download [`qrcode.min.js`](https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js) into `assets/js/` and point the first `<script>` tag in `index.html` to `assets/js/qrcode.min.js`.

## Files

```
index.html            Page markup and script load order
assets/
  css/style.css       Styles and the light and dark themes
  js/
    qr-types.js       Builds each type's QR content and validates input
    render.js         Draws the QR code to a canvas and builds the SVG
    contrast.js       Color contrast checks and warnings
    storage.js        Safe browser storage and the history list
    theme.js          Light and dark theme switching
    app.js            Page UI: form, tabs, preview, actions, history
tests/                Tests (coming soon)
tools/                Helper scripts (coming soon)
```

## Privacy

History is stored in your browser's `localStorage` and never leaves your device. It includes WiFi passwords in plain text, so use **Clear history** on shared computers.

## License

Quick QR is free for personal use and any other non-commercial use. Commercial use needs permission first. To ask about commercial use, [open a GitHub issue](https://github.com/xitas/quick-qr/issues).

The full terms are in [`LICENSE`](LICENSE) (PolyForm Noncommercial License 1.0.0).
