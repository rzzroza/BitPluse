'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const source = fs.readFileSync(new URL('../src/futures-app.js', `file://${__filename}`), 'utf8');

test('Futures memakai runtime strategy yang sama dengan Spot', () => {
  assert.match(source, /window\.BitPulseStrategy/);
  assert.match(source, /getStrategySpec\?\.\(\)/);
  assert.match(source, /getStrategyWarmup\?\.\(\)/);
  assert.match(source, /Strategy\.calculateSignals\(candles, spec\)/);
});

test('Futures hanya memakai timeframe sinyal terpilih dan tidak memuat funding', () => {
  assert.match(
    source,
    /const duration = \{ '15m': 900000, '1h': 3600000, '4h': 14400000, '1d': 86400000 \}/,
  );
  assert.match(source, /const rawSignal = Strategy\.calculateSignals\(candles, spec\)/);
  assert.doesNotMatch(source, /confirmTf|confirmationIndex|confirmationStates|funding/i);
});

test('periode Futures menampilkan batas candle dan paginasi maksimum', () => {
  assert.match(source, /maxCandleRequests = 20/);
  assert.match(source, /pageSize = 1998/);
  assert.match(source, /function periodFits/);
  assert.match(source, /option\.disabled = !ranges\.includes\(option\.value\) \|\| !periodFits/);
  assert.match(source, /f-period-note/);
  assert.match(source, /refresh: updateRangeOptions/);
});

test('Futures melaporkan asumsi, menolak gap, dan pulihkan tombol setelah gagal', () => {
  assert.match(source, /Coverage candle tidak lengkap/);
  assert.match(source, /finally \{/);
  assert.match(source, /btn\.removeAttribute\('aria-busy'\)/);
  assert.match(source, /btn\.disabled = false/);
  assert.match(source, /MMR .*asumsi untuk likuidasi isolated/);
  assert.match(source, /fee .*%\/sisi, slippage .*%\/sisi/);
  assert.doesNotMatch(source, /Data funding tidak dipakai|funding settlement/i);
});
