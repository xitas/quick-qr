// Minimal static file server for the browser tests (no dependencies).
// Run as a script, it serves the project root on http://127.0.0.1:4173.
// startServer({ root }) serves another folder on a free port: the update
// test publishes a new version into a copy of the site.
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

function handler(root) {
  return (req, res) => {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(root, rel);
    if (!file.startsWith(root + path.sep)) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(file, (err, body) => {
      if (err) {
        res.writeHead(404).end('Not found');
        return;
      }
      // Like GitHub Pages: browsers may keep files for a few minutes.
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'max-age=600' });
      res.end(body);
    });
  };
}

/** Serve `root` on a free port: { url, close() }. */
function startServer({ root = ROOT, port = 0 } = {}) {
  return new Promise((resolve) => {
    const server = http.createServer(handler(path.resolve(root)));
    server.listen(port, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}/`,
        close: () => new Promise((done) => { server.closeAllConnections(); server.close(() => done()); }),
      });
    });
  });
}

module.exports = { startServer, ROOT };

if (require.main === module) {
  const port = Number(process.env.PORT) || 4173;
  startServer({ port }).then(({ url }) => console.log(`Serving ${ROOT} on ${url}`));
}
