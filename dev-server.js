'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const mexc = require('./api/mexc');
const aiBacktest = require('./api/ai-backtest');
const aiBacktestTrials = require('./api/ai-backtest-trials');
const root = __dirname;
const port = Number(process.env.PORT || 3000);
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};
http
  .createServer((req, res) => {
    if (req.url.startsWith('/api/mexc')) return mexc(req, res);
    if (new URL(req.url, 'http://localhost').pathname === '/api/ai-backtest')
      return aiBacktest(req, res);
    if (new URL(req.url, 'http://localhost').pathname === '/api/ai-backtest-trials')
      return aiBacktestTrials(req, res);
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      return res.end('Method not allowed');
    }
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const relative =
      pathname === '/'
        ? 'index.html'
        : pathname === '/trading'
          ? 'trading.html'
          : pathname === '/ai-backtest'
            ? 'ai-backtest.html'
            : pathname.replace(/^\/+/, '');
    const candidates = [path.resolve(root, relative), path.resolve(root, 'src', relative)];
    if (candidates.some((target) => !target.startsWith(root + path.sep))) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    const target = candidates.find((candidate) => fs.existsSync(candidate)) || candidates[0];
    fs.stat(target, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Not found');
      }
      res.writeHead(200, {
        'Content-Type': types[path.extname(target)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(target).pipe(res);
    });
  })
  .listen(port, '0.0.0.0', () => console.log(`BitPulse preview at http://0.0.0.0:${port}`));
