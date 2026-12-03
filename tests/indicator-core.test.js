'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Indicators = require('../src/indicator-core.js');

const REQUESTED = [
  'ema',
  'donchian',
  'supertrend',
  'macd',
  'rsi',
  'bollinger',
  'ichimoku',
  'vwap',
  'adx',
  'atr',
  'vpvr',
  'psar',
  'stochastic',
  'obv',
  'keltner',
];
const EXPECTED_WARMUP = {
  ema: 201,
  donchian: 56,
  supertrend: 12,
  macd: 36,
  rsi: 18,
  bollinger: 140,
  ichimoku: 80,
  vwap: 2,
  adx: 28,
  atr: 23,
  vpvr: 101,
  psar: 3,
  stochastic: 21,
  obv: 21,
  keltner: 21,
  sma: 22,
};

function waveCandles(length = 700) {
  const candles = [];
  for (let i = 0; i < length; i += 1) {
    const base =
      i < 130
        ? 120 - i * 0.25
        : i < 270
          ? 87.5 + (i - 130) * 0.45
          : i < 410
            ? 150.5 - (i - 270) * 0.42
            : 91.7 + (i - 410) * 0.55;
    const close = base + Math.sin(i / 3) * 0.12 + Math.sin(i / 9) * 0.25;
    candles.push({
      time: i * 900_000,
      open: close,
      high: close + 0.08,
      low: close - 0.08,
      close,
      volume: 100 + ((i * 37) % 53),
    });
  }
  return candles;
}

function eventIndexes(values) {
  return values.map((value, index) => (value ? index : -1)).filter((index) => index >= 0);
}

test('15 indikator yang diminta serta SMA lama tersedia sebagai definisi Single', () => {
  const ids = Indicators.definitions.map((definition) => definition.id);
  for (const id of REQUESTED) assert.ok(ids.includes(id), `definisi ${id} tersedia`);
  assert.ok(ids.includes('sma'), 'SMA lama tetap tersedia');
  assert.equal(ids.length, REQUESTED.length + 1);
});

test('default parameter, warm-up, dan relasi parameter setiap indikator tervalidasi', () => {
  for (const [id, warmup] of Object.entries(EXPECTED_WARMUP)) {
    const config = Indicators.getDefaultConfig(id);
    assert.equal(Indicators.validateConfig(id, config).valid, true, `default ${id} valid`);
    assert.equal(Indicators.requiredWarmup(id, config), warmup, `warm-up ${id}`);
  }
  assert.equal(Indicators.validateConfig('ema', { fast: 200, slow: 200 }).valid, false);
  assert.equal(
    Indicators.validateConfig('macd', { 'fast-period': 26, 'slow-period': 26, 'signal-period': 9 })
      .valid,
    false,
  );
  assert.equal(
    Indicators.validateConfig('rsi', {
      'rsi-period': 14,
      oversold: 70,
      overbought: 70,
      'pivot-left': 3,
      'pivot-right': 2,
      'divergence-gap': 60,
    }).valid,
    false,
  );
  assert.equal(
    Indicators.validateConfig('ichimoku', {
      'tenkan-period': 9,
      'kijun-period': 26,
      'senkou-period': 20,
      displacement: 26,
    }).valid,
    false,
  );
  assert.equal(
    Indicators.validateConfig('atr', {
      'atr-period': 14,
      'breakout-period': 30,
      'trail-period': 22,
      'atr-multiplier': 2,
    }).valid,
    false,
  );
  assert.equal(
    Indicators.validateConfig('psar', { 'psar-step': 0.2, 'psar-maximum': 0.2 }).valid,
    false,
  );
  assert.equal(
    Indicators.validateConfig('keltner', { 'ema-period': 20, 'atr-period': 10, multiplier: 2.05 })
      .valid,
    false,
    'step desimal juga dihormati',
  );
  assert.equal(Indicators.validateConfig('unknown', {}).valid, false);
});

test('seluruh strategi mengeluarkan sinyal nyata dan status konfirmasi bullish dari OHLCV', () => {
  const candles = waveCandles();
  for (const id of [...REQUESTED, 'sma']) {
    const result = Indicators.calculateSignals(candles, id, Indicators.getDefaultConfig(id));
    assert.equal(result.enter.length, candles.length, `${id} entry sejajar dengan candle`);
    assert.equal(result.exit.length, candles.length, `${id} exit sejajar dengan candle`);
    assert.equal(result.bullish.length, candles.length, `${id} konfirmasi sejajar dengan candle`);
    assert.ok(
      eventIndexes(result.enter).length > 0,
      `${id} memiliki entry pada pola sintetis multi-tren`,
    );
    assert.ok(
      eventIndexes(result.exit).length > 0,
      `${id} memiliki exit pada pola sintetis multi-tren`,
    );
    assert.ok(result.bullish.some(Boolean), `${id} menghasilkan state bullish`);
    assert.equal(result.warmup, EXPECTED_WARMUP[id]);
  }
});

test('Donchian mengecualikan candle pemicu dari kanal dan mendeteksi breakout serta exit close-based', () => {
  const flat = Array.from({ length: 55 }, (_, i) => ({
    time: i * 60_000,
    open: 100,
    high: 100,
    low: 100,
    close: 100,
    volume: 10,
  }));
  flat.push({ time: 55 * 60_000, open: 100, high: 104.5, low: 99.5, close: 104, volume: 10 });
  flat.push({ time: 56 * 60_000, open: 104, high: 104, low: 97, close: 98, volume: 10 });
  const signals = Indicators.calculateSignals(
    flat,
    'donchian',
    Indicators.getDefaultConfig('donchian'),
  );
  assert.equal(
    signals.enter[55],
    true,
    'close menembus high 55 candle terdahulu, bukan high candle sekarang',
  );
  assert.equal(signals.exit[56], true, 'close berada di bawah low minimum 55 candle terdahulu');
});

test('RSI bullish divergence baru muncul setelah pivot low kanan selesai dikonfirmasi', () => {
  const closes = [100, 97, 94, 93, 92, 96, 101, 97, 93, 91, 95, 99, 100, 98, 96];
  const candles = closes.map((close, i) => ({
    time: i * 60_000,
    open: close,
    high: close + 0.1,
    low: close - 0.1,
    close,
    volume: 100,
  }));
  const config = {
    'rsi-period': 3,
    oversold: 1,
    overbought: 99,
    'pivot-left': 1,
    'pivot-right': 1,
    'divergence-gap': 30,
  };
  const signals = Indicators.calculateSignals(candles, 'rsi', config);
  assert.equal(
    signals.enter[9],
    false,
    'pivot lower-low belum boleh menjadi sinyal saat candle pivot close',
  );
  assert.equal(
    signals.enter[10],
    true,
    'sinyal muncul pada candle kanan setelah konfirmasi divergence',
  );
});

test('VWAP tidak membuat crossover palsu pada reset jangkar UTC dan memerlukan waktu/volume valid', () => {
  const candles = [
    { time: 0, open: 10, high: 11, low: 9, close: 10, volume: 1 },
    { time: 12 * 60 * 60 * 1000, open: 8, high: 8.5, low: 7.5, close: 8, volume: 1 },
    { time: 24 * 60 * 60 * 1000, open: 11, high: 11, low: 9, close: 11, volume: 1 },
  ];
  const signals = Indicators.calculateSignals(candles, 'vwap', { 'anchor-days': 1 });
  assert.equal(signals.enter[2], false, 'tidak membandingkan VWAP dari dua anchor berbeda');
  assert.ok(
    Indicators.calculateSignals(
      candles.map(({ volume, ...candle }) => candle),
      'vwap',
    ).enter.every((signal) => !signal),
    'volume hilang menolak sinyal',
  );
  assert.ok(
    Indicators.calculateSignals(
      candles.map(({ time, ...candle }) => candle),
      'vwap',
    ).enter.every((signal) => !signal),
    'timestamp hilang menolak sinyal',
  );
  for (const id of ['vpvr', 'obv']) {
    const invalidVolume = Indicators.calculateSignals(
      candles.map(({ volume, ...candle }) => candle),
      id,
    );
    assert.ok(
      invalidVolume.enter.every((signal) => !signal),
      `${id} tidak mengubah volume hilang menjadi sinyal`,
    );
  }
});

test('semua indikator bebas lookahead: perubahan candle masa depan tidak mengubah prefix sinyal/konfirmasi', () => {
  const original = waveCandles();
  const cutoff = 300;
  const futureChanged = original.map((candle, index) => {
    if (index < cutoff) return { ...candle };
    const close = index % 2 ? candle.close * 1.4 : candle.close * 0.65;
    return {
      time: candle.time,
      open: close,
      high: close + 1,
      low: close - 1,
      close,
      volume: candle.volume * 3,
    };
  });
  for (const id of [...REQUESTED, 'sma']) {
    const config = Indicators.getDefaultConfig(id);
    const before = Indicators.calculateSignals(original, id, config);
    const after = Indicators.calculateSignals(futureChanged, id, config);
    for (const key of ['enter', 'exit', 'bullish']) {
      assert.deepEqual(
        after[key].slice(0, cutoff),
        before[key].slice(0, cutoff),
        `${id}.${key} prefix tidak bergantung pada data masa depan`,
      );
    }
  }
});

test('candle OHLC invalid menghentikan seluruh sinyal tanpa mengarang nilai', () => {
  const candles = waveCandles(40);
  candles[25] = { ...candles[25], high: candles[25].low - 1 };
  for (const id of [...REQUESTED, 'sma']) {
    const result = Indicators.calculateSignals(candles, id, Indicators.getDefaultConfig(id));
    assert.ok(result.enter.every((signal) => !signal));
    assert.ok(result.exit.every((signal) => !signal));
    assert.ok(result.bullish.every((signal) => !signal));
  }
});
