# Quick QR

A simple QR code generator that runs entirely in your browser. Nothing you type is uploaded.

**Live demo:** [https://xitas.github.io/quick-qr/](https://xitas.github.io/quick-qr/)

## Features

- **Live preview** that updates as you type
- **Customization:** foreground and background colors, size from 128 to 1024 px, and error correction level (L, M, Q or H)
- **Styles:** square, rounded, dot or connected modules; square, rounded or circle corner frames with square, rounded, circle or dot centers, and an optional corner color; solid, linear or radial gradient fills; a transparent background; a margin from 0 to 8 modules; and five one-click presets. Every style is checked by the scan check, and options that some scanners can't read show a warning
- **Logo in the middle:** add a PNG, JPG, WebP or SVG by choosing, dropping or pasting it, with an optional pad behind it. Error correction goes up to H while a logo is on, and its size is capped so the code still scans. SVG logos are cleaned of scripts and outside links, and logos are never saved
- **QR types:** text or URL, WiFi, phone, email, contact card (with job title, website, address and note), SMS, location and calendar event
- **Printable WiFi card:** business card, A6 or a full page, one per page or several with cut lines. It always prints black on white, can show the password in an easy-to-read font, and is never saved
- **Capacity meter:** shows how full the code is, its version and its number of modules
- **Export:** download as PNG, JPEG, WebP, SVG or PDF, with a file name made from the content, or copy the image or the SVG code. Choose a print size in cm or inches at 150, 300 or 600 DPI: PNGs carry the resolution, SVGs the physical size, and PDFs (written without libraries, as vector shapes where they can be) get a page of that size with an optional caption
- **Batch mode:** paste or upload a CSV file (comma, semicolon or tab separated), match its columns to a QR type's fields, check every row, then download up to 1,000 codes as a ZIP of PNG and/or SVG files, or print them several to a page with captions and cut lines. The data never leaves your device and is never saved
- **Scan check:** every code is read back after it's drawn, with ✓ when it scans or ⚠ and the likely reason when it doesn't
- **Read mode:** read a QR code from an image (upload, drag and drop or paste) or with the camera. It shows the contents as plain text, with readable fields for links, WiFi, contacts, email, phone, SMS and locations. Links are never opened automatically, and anything that isn't an http or https link, or that uses lookalike characters, gets a warning. **Create a code from this** opens the matching Create tab with the fields filled in
- **Saved codes:** keep codes on purpose, with a name: search, sort, rename, duplicate, delete with Undo, and open them again with their style and logo. They're kept in this browser (IndexedDB), and the library can be exported to a .json file and imported again
- **Share links:** the code and its style travel in the link itself (compressed, after the #), so they never reach a server. WiFi passwords are left out unless you include them. Opening a link shows a preview and asks before replacing your code
- **History:** the last 10 codes are saved in your browser; click one to reload it. WiFi passwords are left out unless you choose to keep them
- **Checks:** inline messages for invalid input, a warning when colors have too little contrast, and a warning (with a one-click fix) when the code is too dense for its size to scan
- **Crisp output:** every module is a whole number of pixels, so codes scan reliably at any size
- **System, light and dark themes** in a calm monochrome style, keyboard navigation and screen-reader labels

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

## Files

```
index.html                 Page markup and script load order
assets/
  css/style.css            Styles and the light and dark themes
  js/
    qr-types.js            Builds each type's QR content and validates input
    qr-parse.js            Reads decoded QR text back into a type and fields
    render.js              Draws the QR code to a canvas and builds the SVG
    jsqr-capture.js        Lets the scan check run the QR reader in a worker
    scan.js                Reads QR codes and checks that drawn codes scan
    contrast.js            Color contrast checks and warnings
    logo.js                Logo file types and SVG logo cleaning
    export.js              Print sizes, PNG resolution, PDF and ZIP writers, file names
    storage.js             Safe browser storage and the history list
    theme.js               System, light and dark theme switching
    camera.js              Starts and stops the camera for Read mode
    card.js                WiFi card sizes, layout and print checks
    print.js               The Print WiFi card dialog and printing
    read.js                The Create / Read / Batch switch and Read mode
    batch.js               Batch mode: CSV reading, column matching, row checks, the ZIP
    batch-view.js          Batch mode's page
    batch-worker.js        Builds Batch mode's files off the main thread
    library.js             Saved codes: format, checks, export and import
    library-db.js          Keeps saved codes in IndexedDB
    saved-view.js          The Saved list and the name dialog
    share.js               Share links: encoding, decoding and checks
    share-view.js          The share dialog and opening shared links
    app.js                 Page UI: form, tabs, preview, actions, history
  vendor/qrcode-generator/ The QR code library and its license
  vendor/jsqr/             The QR code reader and its license
tests/
  unit/                    Node tests: payloads, contrast, history, SVG, scanning
  browser/                 Playwright tests in Chromium and Firefox
  fixtures/                Recorded sample output and saved history
tools/                     Helper scripts (coming soon)
```

## Running tests

You need Node.js 22 or later.

```sh
npm ci                     # install the test tools (the page itself never loads them)
npm test                   # unit and scan tests (quick, about 20 s)
npm run test:slow          # the full scan size sweep, long fuzz runs and the decode benchmark
npx playwright install     # first time only: download Chromium and Firefox
npm run test:browser       # browser tests in Chromium and Firefox, including camera tests with a fake camera
```

The scan tests build real QR codes, draw them the same way the app does, and read them back with two independent readers ([jsQR](https://github.com/cozmo/jsQR) and [ZXing](https://github.com/Sec-ant/zxing-wasm)). Exported PDFs are rendered with [pdf.js](https://github.com/mozilla/pdf.js) and ZIP files opened with [fflate](https://github.com/101arrowz/fflate) before reading them back; both are only used by the tests. Known bugs are recorded as *todo* tests in Node and as *expected failures* in Playwright. They're listed in the output, but they don't fail the run.

To run the browser tests on Linux, as CI does, use the official Playwright Docker image. Its version must match `@playwright/test` in `package.json`:

```sh
docker run --rm --ipc=host -v "$PWD":/work -v /work/node_modules -w /work \
  mcr.microsoft.com/playwright:v1.65.1-noble \
  sh -c "npm ci && npm test && npx playwright test"
```

The extra `-v /work/node_modules` keeps the container's Linux packages separate, so your own `node_modules` folder isn't touched. On Windows PowerShell, use `${PWD}` instead of `"$PWD"`.

GitHub Actions runs all of this on every push and pull request. See [`.github/workflows/test.yml`](.github/workflows/test.yml).

## Privacy

Images and camera frames you read in Read mode are decoded on your device and are never uploaded, recorded or saved. The camera is only turned on when you click **Scan with camera**, and it's turned off as soon as a code is read, when you click Stop, leave Read mode or switch tabs. The camera needs the online version (or a local server); browsers don't allow it when the page is opened as a file.

History is stored in your browser's `localStorage` and never leaves your device. WiFi passwords are not saved in history unless you turn on **Remember WiFi passwords in history** in the WiFi tab. Passwords saved by earlier versions are removed automatically. Use **Clear history** on shared computers.

## Credits

- QR codes are generated with [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase (MIT License), bundled in `assets/vendor/qrcode-generator/`.
- QR codes are read with [jsQR](https://github.com/cozmo/jsQR) by Cosmo Wolfe (Apache License 2.0), bundled in `assets/vendor/jsqr/`. Where the browser has a built-in QR reader (`BarcodeDetector`), that is tried first.

Both libraries are byte-identical copies of their npm releases. The page makes no requests to other sites.

## License

Quick QR is free for personal use and any other non-commercial use. Commercial use needs permission first. To ask about commercial use, [open a GitHub issue](https://github.com/xitas/quick-qr/issues).

The full terms are in [`LICENSE`](LICENSE) (PolyForm Noncommercial License 1.0.0).
