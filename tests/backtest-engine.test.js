'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../src/backtest-engine.js');

const nearly = (actual, expected, label = 'nilai', epsilon = 1e-9) =>
  assert.ok(
    Math.abs(actual - expected) <= epsilon,
    `${label}: ${actual} tidak mendekati ${expected}`,
  );

function candlesFromCloses(closes, openOverrides = {}) {
  return closes.map((close, index) => {
    const open = openOverrides[index] ?? close;
    return {
      time: index * 900_000,
      open,
      high: Math.max(open, close) + 0.1,
      low: Math.min(open, close) - 0.1,
      close,
      volume: 100,
      closeTime: (index + 1) * 900_000 - 1,
    };
  });
}

test('Spot menerima satu timeframe dan biaya kedua sisi, membuka fill di open berikutnya', () => {
  const candles = candlesFromCloses([10, 9, 8, 9, 10, 11, 9, 8, 7, 7.5], { 5: 10.5, 7: 8.5 });
  const parameters = { capital: 1_000, fee: 0.1, slippage: 0.2, direction: 'long' };
  const result = Engine.runBacktest(candles, 0, 'ema', { fast: 2, slow: 3 }, parameters, '15m');
  assert.equal(result.trades, 1);
  const trade = result.tradeLog[0];
  assert.equal(trade.entryTime, candles[5].time);
  assert.equal(trade.exitTime, candles[7].time);
  nearly(trade.entryPrice, 10.5 * 1.002);
  nearly(trade.exitPrice, 8.5 * 0.998);
  assert.equal(trade.exitReason, 'Sinyal keluar');
});

test('Spot Long+Short menghasilkan jurnal arah teoretis dan short-only ditolak', () => {
  const candles = candlesFromCloses([10, 9, 8, 9, 10, 11, 9, 8, 7, 7.5]);
  const args = [candles, 0, 'ema', { fast: 2, slow: 3 }];
  assert.throws(
    () =>
      Engine.runBacktest(
        ...args,
        { capital: 1_000, fee: 0, slippage: 0, direction: 'short' },
        '15m',
      ),
    /Arah posisi Spot tidak valid/,
  );
  const result = Engine.runBacktest(
    ...args,
    { capital: 1_000, fee: 0, slippage: 0, direction: 'both' },
    '15m',
  );
  assert.ok(result.tradeLog.length > 0);
  assert.ok(result.tradeLog.every((trade) => ['long', 'short'].includes(trade.side)));
  assert.ok(result.tradeLog.some((trade) => trade.side === 'short'));
});

test('benchmark BTC membeli sekali dengan biaya kedua sisi', () => {
  const btc = candlesFromCloses([100, 150, 200]);
  const parameters = { capital: 1_000, fee: 0.1, slippage: 0.2 };
  const result = Engine.calculateBuyAndHold(btc, parameters);
  const quantity = 1_000 / (100 * 1.002 * 1.001);
  const final = quantity * 200 * 0.998 * 0.999;
  assert.equal(result.symbol, 'BTC/USDT');
  nearly(result.quantity, quantity);
  nearly(result.final, final);
  nearly(result.returnPct, (final / 1_000 - 1) * 100);
  assert.equal(Engine.calculateBuyAndHold([], parameters), null);
  assert.equal(Engine.calculateBuyAndHold(btc, { ...parameters, fee: 6 }), null);
});

test('benchmark hanya memakai candle harian lengkap dalam rentang strategi', () => {
  const day = 86_400_000;
  const daily = Array.from({ length: 4 }, (_, index) => ({
    time: index * day,
    open: 100,
    high: 110,
    low: 90,
    close: 105,
    volume: 1,
    closeTime: (index + 1) * day - 1,
  }));
  daily[3].closeTime -= 1_000;
  assert.deepEqual(
    Engine.selectBenchmarkCandles(daily, day, 3 * day - 1).map((c) => c.time),
    [day, 2 * day],
  );
});
