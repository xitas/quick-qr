<h1>
  <img src="assets/icons/icon-192.png" width="48" height="48" alt="" align="top">
  Quick QR
</h1>

A QR code generator and reader that runs entirely in your browser: nothing you type is uploaded.

**[Try it live →](https://xitas.github.io/quick-qr/)**

[![Tests](https://github.com/xitas/quick-qr/actions/workflows/test.yml/badge.svg)](https://github.com/xitas/quick-qr/actions/workflows/test.yml)
[![License: PolyForm Noncommercial 1.0.0](https://img.shields.io/badge/license-PolyForm%20Noncommercial%201.0.0-555555)](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/hero-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="media/hero-light.png">
  <img src="media/hero-light.png" alt="Quick QR in Create mode: a link typed in, the Dots style, a logo in the middle, and the scan check saying the code scans correctly.">
</picture>

<p align="center">
  <img src="media/demo.gif" width="800" alt="A short demo: typing a link, picking a style preset, adding a logo, the scan check showing ✓ Scans correctly, then downloading the PNG.">
</p>

## Features

**Types**
- Text or link, WiFi, phone, email, contact card, SMS, location and calendar event, each with its own form and inline checks.
- A capacity meter shows how full the code is, its version and its number of modules.

**Styling**
- Foreground and background colors, size from 128 to 1024 px, and error correction L, M, Q or H.
- Square, rounded, dot or connected modules; square, rounded or circle corner frames with square, rounded, circle or dot centers, and an optional corner color.
- Solid, linear or radial gradient fills, a transparent background, and a margin from 0 to 8 modules.
- Five one-click presets.
- A logo in the middle: a PNG, JPG, WebP or SVG, chosen, dropped or pasted, with an optional pad behind it. Its size is capped so the code still scans, SVG logos are cleaned of scripts and outside links, and logos are never saved.
- Warnings for colors with too little contrast and for codes too dense for their size (with a one-click fix).

**Scan check**
- Every code is read back from the pixels after it's drawn, and shows **✓ Scans correctly**, or ⚠ with the likely reason. It's advice only, and never blocks a download.
- Every module is a whole number of pixels, so codes stay crisp and scan at any size.

**Read mode and camera**
- Read a QR code from an image (upload, drag and drop or paste) or with the camera.
- Shows the contents as plain text, with readable fields for links, WiFi, contacts, email, phone, SMS and locations.
- Links are never opened automatically. Anything that isn't an http or https link, or that uses lookalike characters, gets a warning.
- **Create a code from this** opens the matching Create tab with the fields filled in.

**Export and print**
- Download PNG, JPEG, WebP, SVG or PDF, with a file name made from the content, or copy the image or the SVG code.
- Choose a print size in cm or inches at 150, 300 or 600 DPI: PNGs carry the resolution, SVGs the physical size, and PDFs get a page of that size with an optional caption.
- A printable WiFi card: business card, A6 or a full page, one per page or several with cut lines, always black on white.

**Batch**
- Paste or upload a CSV file (comma, semicolon or tab separated), match its columns to a type's fields, and check every row.
- Download up to 1,000 codes as a ZIP of PNG and SVG files, or print them several to a page with captions and cut lines.

**Saved codes and sharing**
- Save codes with a name, then search, sort, rename, duplicate, delete with Undo, and open them again with their style and logo. Export the library to a `.json` file and import it again.
- Recent: the last 10 codes, one click to reopen.
- Share links carry the code and its style in the link itself, so they never reach a server. Opening one shows a preview and asks before replacing your code.

**Offline and install**
- Works offline after your first visit, and installs as an app with shortcuts and files it opens. See [Install and offline use](#install-and-offline-use).

**Themes**
- System, light and dark, in a calm monochrome style. Works with the keyboard alone, with screen readers and with reduced motion.

## QR types

| Type | What the code holds |
|---|---|
| Text / URL | The text or link as typed |
| WiFi | The network name, security (WPA/WPA2/WPA3, WEP or none), password and whether it's hidden, as a `WIFI:` code phones join directly |
| Phone | A `tel:` number |
| Email | A `mailto:` address with an optional subject and message |
| Contact | A vCard 3.0: name, phone, email, company, job title, website, address and note |
| SMS | An `SMSTO:` number with an optional message |
| Location | A `geo:` point (latitude and longitude) with an optional place name |
| Event | A calendar event (`VEVENT`): title, start and end, all day or not, location and description |

## Keyboard shortcuts

Everything works with the keyboard alone. There are no single-key shortcuts that could clash with screen readers.

| Keys | Where | What it does |
|---|---|---|
| <kbd>Tab</kbd> / <kbd>Shift</kbd>+<kbd>Tab</kbd> | Everywhere | Move between controls |
| <kbd>←</kbd> <kbd>→</kbd>, <kbd>Home</kbd>, <kbd>End</kbd> | The type tabs (Text, WiFi, …) | Switch type |
| <kbd>←</kbd> <kbd>→</kbd> (or <kbd>↑</kbd> <kbd>↓</kbd>) | Create / Read / Batch, the theme switch, and option groups | Choose an option |
| <kbd>Enter</kbd> or <kbd>Space</kbd> | Buttons and presets | Press |
| <kbd>Ctrl</kbd>+<kbd>V</kbd> (<kbd>⌘</kbd>+<kbd>V</kbd> on a Mac) | Create mode, outside a text field | Paste an image as the logo |
| <kbd>Ctrl</kbd>+<kbd>V</kbd> (<kbd>⌘</kbd>+<kbd>V</kbd> on a Mac) | Read mode | Read a pasted image |
| <kbd>Esc</kbd> | Dialogs and the help tip | Close |

## Privacy

- **Everything runs in your browser.** The page makes no requests to other sites, and nothing you type, upload, scan or read is sent anywhere.
- **Images and camera frames** you read are decoded on your device and never uploaded, recorded or saved. The camera only turns on when you click **Scan with camera**, and turns off as soon as a code is read, when you click Stop, leave Read mode or switch tabs.
- **WiFi passwords** aren't saved or shared unless you choose to: Recent leaves them out unless you turn on **Remember WiFi passwords in history**, saved codes and the reload after an update never keep them, and share links leave them out unless you tick **Include password**.
- **Share links** hold the code's type, its content and its style, compressed after the `#`. That part of an address never reaches a server, but anyone with the link can read it, and links can stay in chat history. Logos are never included.
- **Saved codes and Recent** stay in this browser (IndexedDB and `localStorage`). Use **Clear history** on shared computers.
- **Batch data**, WiFi passwords included, is never saved.

## Browser support

Quick QR works in current versions of Chrome, Edge, Firefox and Safari, on computers and phones.

- **The camera** needs https (the live version) or a local server, such as `npx serve .`. Browsers don't allow it when the page is opened as a file, so there it isn't even asked for. The torch button shows only where the camera supports it (mostly Chrome on Android).
- **Reading codes** uses the browser's built-in reader (`BarcodeDetector`) where there is one, as in Chrome on Android and macOS, and the bundled reader everywhere else.
- **Installing** works in Chrome and Edge (computers and Android) with **Install app**, and on iPhone and iPad with Share → Add to Home Screen. Firefox doesn't install web apps. Opening files with the app works in Chrome and Edge on a computer.
- **Offline use** needs https or `localhost`. Opened from disk, everything else still works.
- **Firefox:** no Install app, and making a WebP file can take a few seconds. The share sheet (Share… and Share image) isn't there on a computer.
- **Safari:** can’t make WebP files (download PNG instead).

## Install and offline use

Quick QR can be installed as an app, and works offline after your first visit.

- **Install:** in Chrome or Edge, on a computer or on Android, click **Install app** at the top of the page. It only shows when the browser can install the app, and not once it's installed. On iPhone and iPad, tap **Share**, then **Add to Home Screen**.
- **Shortcuts:** right-click the installed app's icon (or press and hold it on Android) for **Scan a QR code**, which opens Read mode with the camera, and **New WiFi code**.
- **Open files with it:** once it's installed in Chrome or Edge on a computer, choose Quick QR in your system's **Open with** menu. An image (PNG, JPG, WebP or GIF) opens in Read mode, a `.csv` file in Batch mode, and a library `.json` file exported from Saved goes to Import. Each file is checked exactly like an upload.
- **Offline:** a service worker keeps the app's own files: the page, its styles and scripts, the bundled QR library and reader with their licenses, the icons and the manifest. After one visit, everything works without a connection: every type, styles, logos, the scan check, Read mode with images and the camera, Batch, every export, the WiFi card, Saved, Recent and share links.
- **Your data stays yours:** the service worker never keeps your codes, logos, the images you read, CSV files or share links. Saved codes and Recent stay in your browser's IndexedDB and localStorage, as before.
- **Updates:** when a new version is published, a message says **A new version is available.** Click **Reload** to switch, or **Not now** to keep working and get it next time. The page never reloads by itself. Your current code and its style come back after the reload, except a WiFi password, which is never kept: the page asks you to type it again.
- **Remove the app:** in the app window, open its menu (**⋯** in the title bar) and choose **Uninstall**, or go to `chrome://apps` or `edge://apps`. On Android, press and hold the icon and choose **Uninstall**. On iPhone and iPad, press and hold it and choose **Remove App**.
- **Clear the offline copy:** on the site, open the site settings (the icon left of the address) and choose **Delete data** or **Clear site data**, or in DevTools go to **Application → Storage → Clear site data**. This also removes your saved codes, history and settings, so export your saved codes first.

The service worker only runs over https (GitHub Pages) or on `localhost`. Opened straight from disk, the page works as before, without offline use or installing.

Sharing an image to the app from Android's share sheet isn't supported: the service worker would have to receive your image and hold it until the page opens, and it never handles your data.

## Development

There is no build step: open `index.html` in a browser, or serve the folder (needed for the camera, offline use and installing):

```sh
npx serve .
# or
python -m http.server
```

To publish on GitHub Pages, open **Settings → Pages** and deploy from your branch with the root folder `/`.

### Tests

You need Node.js 22 or later. The test tools are development dependencies; the page itself never loads them.

```sh
npm ci                     # install the test tools
npx playwright install     # first time only: download Chromium and Firefox
```

| Script | What it does |
|---|---|
| `npm test` | Unit and scan tests in Node (quick, about 20 s) |
| `npm run test:slow` | The full scan size sweep and style matrices, long fuzz runs, and the decode benchmark |
| `npm run test:browser` | Browser tests in Chromium and Firefox, from `file://` and over a local server, including camera tests with a fake camera |
| `npm run bench` | Only the decode benchmark |
| `npm run build-sw` | Writes the service worker's file list and hashes into `sw.js` |
| `npm run icons` | Makes every icon in `assets/icons/` and the `<head>` icon links |
| `npm run og-image` | Makes `og-image.png`, the link preview picture |
| `npm run readme-media` | Takes the README's screenshots and demo GIF in `media/` |

**After changing any of the app's files, run `npm run build-sw`**, so visitors get the new version. A unit test fails until the service worker's file list is current.

On Windows, the commands above work as they are in PowerShell or Git Bash. To run the browser tests on Linux, as CI does, use the official Playwright Docker image. Its version must match `@playwright/test` in `package.json`:

```sh
docker run --rm --ipc=host -v "$PWD":/work -v /work/node_modules -w /work \
  mcr.microsoft.com/playwright:v1.65.1-noble \
  sh -c "npm ci && npm test && npx playwright test --workers=4"
```

The extra `-v /work/node_modules` keeps the container's Linux packages separate, so your own `node_modules` folder isn't touched. On Windows PowerShell, use `${PWD}` instead of `"$PWD"`, and put the command on one line. Run it on a separate copy of the repo if a Windows run is going at the same time, since both write to `test-results/`.

The scan tests build real QR codes, draw them the same way the app does, and read them back with two independent readers ([jsQR](https://github.com/cozmo/jsQR) and [ZXing](https://github.com/Sec-ant/zxing-wasm)). Exported PDFs are rendered with [pdf.js](https://github.com/mozilla/pdf.js) and ZIP files opened with [fflate](https://github.com/101arrowz/fflate) before reading them back. Known bugs are recorded as *todo* tests in Node and as *expected failures* in Playwright; they're listed in the output but don't fail the run.

GitHub Actions runs the unit, slow, browser and camera tests on every push and pull request. See [`.github/workflows/test.yml`](.github/workflows/test.yml).

## Credits

- QR codes are generated with [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase (MIT License), bundled in `assets/vendor/qrcode-generator/` with its license.
- QR codes are read with [jsQR](https://github.com/cozmo/jsQR) by Cosmo Wolfe (Apache License 2.0), bundled in `assets/vendor/jsqr/` with its license. Where the browser has a built-in QR reader (`BarcodeDetector`), that is tried first.

Both libraries are byte-identical copies of their npm releases.

## Project structure

```
index.html                 Page markup and script load order
manifest.webmanifest       The app manifest: names, icons, shortcuts, file types
sw.js                      The service worker: keeps the app's files for offline use
og-image.png               The link preview picture (not kept offline)
robots.txt, sitemap.xml    For search engines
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
    card.js                WiFi card sizes, layout and print checks
    print.js               The Print WiFi card dialog and printing
    camera.js              Starts and stops the camera for Read mode
    read.js                The Create / Read / Batch switch and Read mode
    batch.js               Batch mode: CSV reading, column matching, row checks, the ZIP
    batch-view.js          Batch mode's page
    batch-worker.js        Builds Batch mode's files off the main thread
    library.js             Saved codes: format, checks, export and import
    library-db.js          Keeps saved codes in IndexedDB
    saved-view.js          The Saved list and the name dialog
    share.js               Share links: encoding, decoding and checks
    share-view.js          The share dialog and opening shared links
    pwa.js                 Offline and installed app: shortcuts, opened files, keeping a code across updates
    pwa-view.js            The service worker, the update message, Install app and opened files
    app.js                 Page UI: form, tabs, preview, actions, history
  icons/                   The app's icons
  vendor/qrcode-generator/ The QR code library and its license
  vendor/jsqr/             The QR code reader and its license
media/                     The README's screenshots and demo (not kept offline)
tests/
  unit/                    Node tests: payloads, parsing, rendering, scanning, exports
  slow/                    Full scan sweeps and long fuzz runs
  browser/                 Playwright tests in Chromium and Firefox
  bench/                   The decode benchmark
  helpers/, fixtures/      Shared test code, recorded output and samples
tools/
  build-sw.js              The service worker's file list and hashes
  make-icons.js            Every icon file and the <head> links
  make-og-image.js         The link preview picture, drawn with the app's own code
  make-readme-media.js     The README's screenshots and demo GIF
  gif.js                   A small GIF writer for the demo
```

## Contributing

Bug reports and ideas are welcome: please [open an issue](https://github.com/xitas/quick-qr/issues). For a pull request:

- Keep to plain HTML, CSS and JavaScript, with no build step and no requests to other sites. The page must still work when opened from disk.
- Keep the interface monochrome and accessible (keyboard, screen readers, light and dark themes, WCAG AA contrast).
- Add tests with the change, and run `npm test` and `npm run test:browser`. Anything that changes how codes are drawn must still pass the scan tests.
- Run `npm run build-sw` after changing app files.

By contributing, you agree that your contribution is licensed under the same terms as the project.

## License

Quick QR is free for personal use and any other non-commercial use, under the [PolyForm Noncommercial License 1.0.0](LICENSE). For commercial use, please [open an issue](https://github.com/xitas/quick-qr/issues).
