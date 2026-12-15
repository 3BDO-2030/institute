'use strict';
/* Minimal static server for a copy of the build. cache-control: no-store so
   nothing can be hidden by the browser's own HTTP cache: if a file looks stale
   in a test, it is the service worker's cache that served it. */
const http = require('http');
const fs = require('fs');
const path = require('path');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8'
};

function startServer(root) {
  return new Promise(function (resolve) {
    const server = http.createServer(function (req, res) {
      let p;
      try { p = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname); }
      catch (e) { res.writeHead(400).end('bad url'); return; }
      if (p === '/' || p === '') p = '/index.html';
      const file = path.normalize(path.join(root, p));
      if (!file.startsWith(root)) { res.writeHead(403).end('forbidden'); return; }
      fs.readFile(file, function (err, buf) {
        if (err) {
          res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' }).end('not found: ' + p);
          return;
        }
        res.writeHead(200, {
          'content-type': MIME[path.extname(file)] || 'application/octet-stream',
          'cache-control': 'no-store'
        });
        res.end(buf);
      });
    });
    server.listen(0, '127.0.0.1', function () {
      resolve({
        root: root,
        url: 'http://127.0.0.1:' + server.address().port,
        close: function () { return new Promise(function (r) { server.close(r); }); }
      });
    });
  });
}

module.exports = { startServer };
