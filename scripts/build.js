'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'dist');
const pages = ['index.html', 'trading.html', 'ai-backtest.html'];
const metadata = ['manus-routes.json'];

function referencedAssets(htmlFile) {
  const html = fs.readFileSync(path.join(root, htmlFile), 'utf8');
  const refs = [];
  const patterns = [
    /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi,
    /<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi,
  ];

  for (const pattern of patterns) {
    for (const match of html.matchAll(pattern)) {
      const value = match[1];
      if (value.startsWith('/')) {
        if (/^\/(?:[^?#]+\.(?:css|js|svg|png|jpe?g|webp|woff2?)(?:[?#].*)?)$/i.test(value)) {
          refs.push(value.split(/[?#]/, 1)[0].replace(/^\//, ''));
        }
        continue;
      }
      if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(value)) {
        continue;
      }
      if (!path.extname(value)) continue;
      refs.push(value.split(/[?#]/, 1)[0]);
    }
  }
  return refs;
}

function copyFile(relativePath) {
  const candidates = [path.resolve(root, relativePath), path.resolve(root, 'src', relativePath)];
  const source = candidates.find(
    (candidate) => candidate.startsWith(`${root}${path.sep}`) && fs.existsSync(candidate),
  );
  if (!source)
    throw new Error(`Referenced build asset is missing or escapes project root: ${relativePath}`);
  if (!fs.statSync(source).isFile())
    throw new Error(`Referenced build asset is missing: ${relativePath}`);
  const destination = path.join(output, relativePath);
  if (!destination.startsWith(`${output}${path.sep}`))
    throw new Error(`Build asset destination escapes dist/: ${relativePath}`);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.copyFileSync(source, destination);
}

function main() {
  fs.rmSync(output, { recursive: true, force: true });
  fs.mkdirSync(output, { recursive: true });
  const assets = new Set([...pages, ...metadata]);
  for (const page of pages) {
    if (!fs.existsSync(path.join(root, page))) throw new Error(`Required page is missing: ${page}`);
    for (const asset of referencedAssets(page)) assets.add(asset);
  }
  for (const asset of assets) copyFile(asset);
  console.log(`Built ${assets.size} static files into dist/ (${pages.join(', ')}).`);
}

main();
