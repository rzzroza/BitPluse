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
test('funding values filtered to pair and requested window while retaining cycle', () => {
  assert.deepEqual(
    F.normalizeFunding(
      [
        { symbol: 'BTC_USDT', fundingRate: '0.001', settleTime: 1000, collectCycle: 8 },
        { symbol: 'ETH_USDT', fundingRate: '0.2', settleTime: 1000 },
      ],
      'BTC_USDT',
      0,
      2000,
    ),
    [{ symbol: 'BTC_USDT', rate: 0.001, time: 1000, cycle: 8 }],
  );
});
test('long and short fills apply cost and funding settlements', () => {
  const candles = [
    { time: 0, open: 100, high: 101, low: 99, close: 100, closeTime: 59 },
    { time: 60, open: 100, high: 111, low: 99, close: 110, closeTime: 119 },
    { time: 120, open: 110, high: 111, low: 99, close: 100, closeTime: 179 },
  ];
  const signals = { enter: [true, false, false], exit: [false, true, false] };
  const common = {
    candles,
    signals,
    capital: 1000,
    leverage: 1,
    fee: 0.001,
    slippage: 0,
    funding: [],
  };
  assert.ok(F.run({ ...common, direction: 'long' }).final > 1000);
  assert.ok(F.run({ ...common, direction: 'short' }).final < 1000);
  const funded = F.run({ ...common, direction: 'long', funding: [{ time: 90, rate: 0.01 }] });
  assert.ok(funded.tradeLog[0].funding < 0);
  assert.ok(funded.tradeLog[0].fees > 0);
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

  const charged = F.run({
    ...common,
    direction: 'auto',
    fee: 0.001,
    slippage: 0.0005,
    funding: [
      { time: 90, rate: 0.001 },
      { time: 150, rate: 0.001 },
    ],
  });
  assert.ok(charged.final >= 0 && charged.final < result.final);
  assert.ok(charged.tradeLog.every((trade) => trade.fees > 0));
  assert.ok(charged.tradeLog[0].funding < 0);
  assert.ok(charged.tradeLog[1].funding > 0);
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
  assert.equal(result.tradeLog.length, 2);
});

test('rejects leverage over cap', () =>
  assert.throws(
    () => F.run({ candles: [], signals: { enter: [], exit: [] }, capital: 10, leverage: 6 }),
    /tidak valid/,
  ));

test('rejects fee, slippage, or MMR above the editable 5 percent cap', () => {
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

test('funding validates rate, timestamp, cycle and duplicate settlements', () => {
  assert.throws(
    () =>
      F.normalizeFunding(
        [{ symbol: 'BTC_USDT', fundingRate: 'NaN', settleTime: 1000, collectCycle: 8 }],
        'BTC_USDT',
        0,
        2000,
      ),
    /funding/i,
  );
  assert.throws(
    () =>
      F.normalizeFunding(
        [{ symbol: 'BTC_USDT', fundingRate: '0.001', settleTime: 1000, collectCycle: 3 }],
        'BTC_USDT',
        0,
        2000,
      ),
    /siklus/i,
  );
  assert.throws(
    () =>
      F.normalizeFunding(
        [
          { symbol: 'BTC_USDT', fundingRate: '0.001', settleTime: 1000, collectCycle: 8 },
          { symbol: 'BTC_USDT', fundingRate: '0.001', settleTime: 1000, collectCycle: 8 },
        ],
        'BTC_USDT',
        0,
        2000,
      ),
    /duplikat/i,
  );
});
test('settlement before entry is excluded; funding at next candle timestamp included only while held', () => {
  const candles = [
    { time: 0, open: 100, high: 101, low: 99, close: 100, closeTime: 59 },
    { time: 60, open: 100, high: 101, low: 99, close: 100, closeTime: 119 },
    { time: 120, open: 100, high: 101, low: 99, close: 100, closeTime: 179 },
  ];
  const signals = { enter: [true, false, false], exit: [false, false, true] };
  const r = F.run({
    candles,
    signals,
    capital: 1000,
    fee: 0,
    slippage: 0,
    leverage: 1,
    funding: [
      { time: 60, rate: 0.01 },
      { time: 120, rate: 0.01 },
      { time: 180, rate: 0.01 },
    ],
  });
  assert.equal(r.tradeLog[0].funding, -10);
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
test('funding is settled through final close and excludes exact entry but includes exact exit', () => {
  const candles = [
    { time: 0, open: 100, high: 101, low: 99, close: 100, closeTime: 59 },
    { time: 60, open: 100, high: 101, low: 99, close: 100, closeTime: 119 },
    { time: 120, open: 100, high: 101, low: 99, close: 100, closeTime: 179 },
  ];
  const common = {
    candles,
    signals: { enter: [true, false, false], exit: [false, false, false] },
    capital: 1000,
    leverage: 1,
    fee: 0,
    slippage: 0,
  };
  const finalFunding = F.run({
    ...common,
    funding: [
      { time: 60, rate: 0.01 },
      { time: 90, rate: 0.01 },
      { time: 150, rate: 0.01 },
    ],
  });
  assert.equal(finalFunding.tradeLog[0].funding, -20);
  assert.equal(finalFunding.final, 980);

  const exitBoundary = F.run({
    ...common,
    signals: { enter: [true, false, false], exit: [false, true, false] },
    funding: [{ time: 120, rate: 0.01 }],
  });
  assert.equal(exitBoundary.tradeLog[0].funding, -10);
  assert.equal(exitBoundary.tradeLog[0].exitTime, 120);
  assert.equal(
    exitBoundary.final,
    1000 + exitBoundary.tradeLog.reduce((sum, t) => sum + t.netPnl, 0),
  );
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
  assert.throws(
    () =>
      F.parseCandles(
        [
          { time: 0, open: 1, high: 1, low: 1, close: 1, closeTime: 59 },
          { time: 60, open: 1, high: 0, low: 1, close: 1, closeTime: 119 },
        ],
        60,
      ),
    /OHLC|alignment/,
  );
});

test('newest-first paging ignores all-time totals and stops once range start plus anchor is covered', async () => {
  const day = 86400000,
    start = 359 * day;
  let calls = 0;
  const make = (d) => ({
    symbol: 'BTC_USDT',
    fundingRate: '0.001',
    settleTime: d * day,
    collectCycle: 24,
  });
  const api = async () => {
    calls++;
    return {
      funding: [365, 364, 363, 362, 361, 360, 359].map(make),
      totalCount: 50000,
      totalPage: 50,
    };
  };
  const rows = await F.fetchFundingPages(api, 'BTC_USDT', start, {
    pageSize: 1000,
    maxPages: 10,
    throttleMs: 0,
  });
  assert.equal(calls, 1);
  assert.equal(rows.length, 7);
  const result = F.validateFundingCoverage(rows, 'BTC_USDT', start, 365 * day);
  assert.equal(result[0].cycle, 24);
});

test('insufficient recent pages reject when the requested interval lacks start or end coverage', async () => {
  const day = 86400000,
    start = 20 * day;
  const rows = await F.fetchFundingPages(
    async () => ({
      funding: [
        { symbol: 'BTC_USDT', fundingRate: '0.001', settleTime: 30 * day, collectCycle: 8 },
        { symbol: 'BTC_USDT', fundingRate: '0.001', settleTime: 29 * day, collectCycle: 8 },
      ],
      totalCount: 90000,
      totalPage: 90,
    }),
    'BTC_USDT',
    start,
    { pageSize: 1000, maxPages: 2, throttleMs: 0 },
  );
  assert.throws(
    () => F.validateFundingCoverage(rows, 'BTC_USDT', start, 31 * day),
    /mencakup kedua sisi/,
  );
});

test('24-hour funding schedule passes, but a missing expected event rejects', () => {
  const day = 86400000,
    start = 3 * day,
    end = 6 * day;
  const mk = (d) => ({
    symbol: 'BTC_USDT',
    fundingRate: '0.001',
    settleTime: d * day,
    collectCycle: 24,
  });
  const rows = [mk(2), mk(3), mk(4), mk(5), mk(6), mk(7)];
  assert.equal(F.validateFundingCoverage(rows, 'BTC_USDT', start, end).length, 4);
  assert.throws(
    () =>
      F.validateFundingCoverage(
        rows.filter((x) => x.settleTime !== 4 * day),
        'BTC_USDT',
        start,
        end,
      ),
    /gap funding/i,
  );
});
