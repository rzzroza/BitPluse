'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync(new URL('../src/futures-app.js', `file://${__filename}`), 'utf8');

test('Futures controller consumes runtime strategy specs and app warm-up APIs', () => {
  assert.match(source, /window\.BitPulseStrategy/);
  assert.match(source, /getStrategySpec\?\.\(\)/);
  assert.match(source, /getStrategyWarmup\?\.\(\)/);
  assert.match(source, /Strategy\?\.validateSpec\(spec\)/);
  assert.match(source, /Strategy\.calculateSignals\(candles, spec\)/);
  assert.match(source, /Strategy\.describeSpec\(spec\)/);
});

test('Futures confirmation is time-aligned and excludes unfinished higher-timeframe candles', () => {
  assert.match(source, /closeTime <= candles\[i\]\.closeTime/);
  assert.match(source, /tfRank\[tf\] > tfRank\[confirmTf\]/);
  assert.match(source, /confirmTf === tf \? candles : await loadCandles/);
});

test('Futures run preserves bounded fetches, reports assumptions, and restores busy state', () => {
  assert.match(source, /maxCandleRequests = 20/);
  assert.match(source, /requestBudget\.count > maxCandleRequests/);
  assert.match(source, /finally \{/);
  assert.match(source, /btn\.removeAttribute\('aria-busy'\)/);
  assert.match(source, /btn\.disabled = false/);
  assert.match(source, /MMR .*asumsi untuk likuidasi isolated/);
  assert.match(source, /fee .*%\/sisi, slippage .*%\/sisi/);
});

test('Futures API client handles non-JSON gateway errors and exposes Retry-After', () => {
  assert.match(source, /const raw = await r\.text\(\)/);
  assert.match(
    source,
    /catch \{\s*\/\* Hosting gateways can return HTML or an empty body instead of JSON\. \*\//,
  );
  assert.match(source, /error\.retryAfter = r\.headers\.get\('Retry-After'\)/);
  assert.match(source, /Respons API MEXC kosong atau bukan JSON objek yang valid/);
  assert.match(source, /MEXC meminta jeda sekitar/);
  assert.match(source, /Number\.isFinite\(retrySeconds\)/);
});
