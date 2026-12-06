'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../src/futures-core.js');

test('parses MEXC futures array candles in seconds and validates gaps and volume', () => {
  const x = F.parseCandles(
    [
      [0, '10', '12', '9', '11', '100'],
      [60, '11', '13', '10', '12', '120'],
    ],
    60000,
  );
  assert.equal(x[1].time, 60000);
  assert.equal(x[0].close, 11);
  assert.throws(
    () =>
      F.parseCandles(
        [
          [0, 10, 12, 9, 11, 1],
          [120, 11, 13, 10, 12, 1],
        ],
        60000,
      ),
    /Gap/,
  );
  assert.throws(
    () =>
      F.parseCandles([{ time: 0, open: 10, high: 12, low: 9, close: 11, closeTime: 59999 }], 60000),
    /OHLCV/,
  );
});

test('long and short fills apply fees and slippage', () => {
  const candles = [
    { time: 0, open: 100, high: 101, low: 99, close: 100, closeTime: 59 },
    { time: 60, open: 100, high: 111, low: 99, close: 110, closeTime: 119 },
    { time: 120, open: 110, high: 111, low: 99, close: 100, closeTime: 179 },
  ];
  const signals = { enter: [true, false, false], exit: [false, true, false] };
  const common = { candles, signals, capital: 1000, leverage: 1, fee: 0.001, slippage: 0 };
  assert.ok(F.run({ ...common, direction: 'long' }).final > 1000);
  assert.ok(F.run({ ...common, direction: 'short' }).final < 1000);
  const charged = F.run({ ...common, direction: 'long' });
  assert.ok(charged.tradeLog[0].fees > 0);
});

test('auto reverses long and short at next opens using one compounded capital pool', () => {
  const candles = [
    { time: 0, open: 100, high: 101, low: 99, close: 100, closeTime: 59 },
    { time: 60, open: 100, high: 106, low: 99, close: 105, closeTime: 119 },
    { time: 120, open: 110, high: 111, low: 99, close: 100, closeTime: 179 },
    { time: 180, open: 100, high: 116, low: 99, close: 115, closeTime: 239 },
    { time: 240, open: 115, high: 116, low: 109, close: 110, closeTime: 299 },
  ];
  const signals = {
    enter: [true, false, true, false, false],
    exit: [false, true, false, false, false],
  };
  const common = { candles, signals, capital: 1000, leverage: 1, fee: 0, slippage: 0 };
  const result = F.run({ ...common, direction: 'auto' });
  assert.deepEqual(
    result.tradeLog.map((trade) => trade.side),
    ['long', 'short', 'long'],
  );
  assert.equal(result.final, 1320);
  assert.equal(
    result.tradeLog.reduce((sum, trade) => sum + trade.netPnl, 0),
    320,
  );
  const charged = F.run({ ...common, direction: 'auto', fee: 0.001, slippage: 0.0005 });
  assert.ok(charged.final >= 0 && charged.final < result.final);
  assert.ok(charged.tradeLog.every((trade) => trade.fees > 0));
});

test('auto opens long first on flat-signal conflict and reverses only on the opposite signal', () => {
  const candles = [0, 60, 120, 180].map((time) => ({
    time,
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    closeTime: time + 59,
  }));
  const result = F.run({
    candles,
    signals: { enter: [true, true, false, false], exit: [true, true, false, false] },
    capital: 1000,
    leverage: 1,
    fee: 0,
    slippage: 0,
    direction: 'auto',
  });
  assert.deepEqual(
    result.tradeLog.map((trade) => trade.side),
    ['long', 'short'],
  );
  assert.equal(result.final, 1000);
});

test('rejects leverage over cap and fee, slippage, or MMR above 5 percent', () => {
  assert.throws(
    () => F.run({ candles: [], signals: { enter: [], exit: [] }, capital: 10, leverage: 6 }),
    /tidak valid/,
  );
  const candles = [
    { time: 0, open: 100, high: 101, low: 99, close: 100, closeTime: 59 },
    { time: 60, open: 100, high: 101, low: 99, close: 100, closeTime: 119 },
  ];
  const common = {
    candles,
    signals: { enter: [false, false], exit: [false, false] },
    capital: 100,
  };
  assert.throws(() => F.run({ ...common, fee: 0.051 }), /0–5/);
  assert.throws(() => F.run({ ...common, slippage: 0.051 }), /0–5/);
  assert.throws(() => F.run({ ...common, maintenanceMargin: 0.051 }), /0–5/);
});

test('liquidation wipes isolated margin and trade PnL reconciles final capital', () => {
  const candles = [
    { time: 0, open: 100, high: 101, low: 99, close: 100, closeTime: 59 },
    { time: 60, open: 100, high: 101, low: 99, close: 100, closeTime: 119 },
    { time: 120, open: 100, high: 101, low: 40, close: 45, closeTime: 179 },
  ];
  const result = F.run({
    candles,
    signals: { enter: [true, false, false], exit: [false, false, false] },
    capital: 1000,
    leverage: 2,
    fee: 0,
    slippage: 0,
    maintenanceMargin: 0.005,
  });
  assert.equal(result.final, 0);
  assert.equal(result.tradeLog[0].exitReason, 'Likuidasi perkiraan (isolated, MMR asumsi)');
  assert.equal(result.tradeLog[0].netPnl, -1000);
  assert.equal(result.final, 1000 + result.tradeLog.reduce((sum, t) => sum + t.netPnl, 0));
  assert.match(result.model, /estimasi/);
});

test('rejects mismatched signal arrays and invalid candle data', () => {
  const c = [
    { time: 0, open: 1, high: 1, low: 1, close: 1, closeTime: 59 },
    { time: 60, open: 1, high: 0, low: 1, close: 1, closeTime: 119 },
  ];
  assert.throws(
    () => F.run({ candles: c, signals: { enter: [true], exit: [false] }, capital: 1 }),
    /tidak valid/,
  );
  assert.throws(() => F.parseCandles(c, 60), /OHLC|alignment/);
});
