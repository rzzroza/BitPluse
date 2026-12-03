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
      time: index * 60_000,
      open,
      high: Math.max(open, close) + 0.1,
      low: Math.min(open, close) - 0.1,
      close,
      volume: 100,
      closeTime: (index + 1) * 60_000 - 1,
    };
  });
}

test('konfirmasi hanya memilih candle timeframe tinggi yang sudah selesai pada waktu keputusan', () => {
  const duration = 4 * 60 * 60 * 1000;
  const candles = [{ time: 0 }, { time: duration }, { time: 2 * duration }];
  assert.equal(
    Engine.confirmationIndex(candles, duration, duration - 1),
    -1,
    'candle yang masih berjalan tidak boleh dipakai',
  );
  assert.equal(
    Engine.confirmationIndex(candles, duration, duration),
    0,
    'tepat pada close, candle pertama boleh dipakai',
  );
  assert.equal(
    Engine.confirmationIndex(candles, duration, 2 * duration),
    1,
    'candle berikutnya belum ikut dipakai',
  );
  assert.equal(Engine.isConfirmed(candles, [true, false, true], duration, duration - 1), false);
  assert.equal(Engine.isConfirmed(candles, [true, false, true], duration, duration), true);
  assert.equal(Engine.isConfirmed(candles, [true, false, true], duration, 2 * duration), false);
});

test('backtest entry dan exit pada open candle berikutnya dengan fee/slippage kedua sisi', () => {
  const closes = [10, 9, 8, 9, 10, 11, 9, 8, 7, 7.5];
  const signalCandles = candlesFromCloses(closes, { 5: 10.5, 7: 8.5 });
  const config = { fast: 2, slow: 3 };
  const parameters = { capital: 1_000, fee: 0.1, slippage: 0.2 };
  const result = Engine.runBacktest(
    signalCandles,
    signalCandles,
    0,
    'ema',
    config,
    parameters,
    '1m',
    '1m',
  );
  assert.equal(result.trades, 1);
  const [trade] = result.tradeLog;
  const entryPrice = 10.5 * (1 + parameters.slippage / 100);
  const quantity = parameters.capital / (entryPrice * (1 + parameters.fee / 100));
  const exitPrice = 8.5 * (1 - parameters.slippage / 100);
  const proceeds = quantity * exitPrice * (1 - parameters.fee / 100);
  assert.equal(
    trade.entryTime,
    signalCandles[5].time,
    'entry menggunakan timestamp candle sesudah sinyal close',
  );
  assert.equal(
    trade.exitTime,
    signalCandles[7].time,
    'exit menggunakan timestamp candle sesudah sinyal exit close',
  );
  nearly(trade.entryBasePrice, 10.5, 'harga entry dasar berasal dari open berikutnya');
  nearly(trade.entryPrice, entryPrice);
  nearly(trade.exitBasePrice, 8.5, 'harga exit dasar berasal dari open berikutnya');
  nearly(trade.exitPrice, exitPrice);
  nearly(trade.netPnl, proceeds - parameters.capital);
  nearly(trade.netReturnPct, (proceeds / parameters.capital - 1) * 100);
  assert.equal(trade.exitReason, 'Sinyal keluar');
});

test('benchmark BTC membeli satu kali lalu menahan sampai akhir dengan fee dan slippage dua sisi', () => {
  const btc = candlesFromCloses([100, 150, 200], { 0: 100 });
  const parameters = { capital: 1_000, fee: 0.1, slippage: 0.2 };
  const result = Engine.calculateBuyAndHold(btc, parameters);
  const quantity = 1_000 / (100 * 1.002 * 1.001);
  const final = quantity * 200 * 0.998 * 0.999;
  assert.equal(result.symbol, 'BTC/USDT');
  nearly(result.quantity, quantity);
  nearly(result.final, final);
  nearly(result.returnPct, (final / 1_000 - 1) * 100);
  assert.equal(result.startTime, btc[0].time);
  assert.equal(result.endTime, btc.at(-1).closeTime);
});

test('benchmark tidak tersedia untuk histori invalid dan backtest tidak mengganti BTC dengan pair strategi', () => {
  assert.equal(Engine.calculateBuyAndHold([], { capital: 1_000, fee: 0, slippage: 0 }), null);
  assert.equal(
    Engine.calculateBuyAndHold(candlesFromCloses([100, 110]), {
      capital: 1_000,
      fee: 6,
      slippage: 0,
    }),
    null,
  );
  const signalCandles = candlesFromCloses([100, 101, 102, 103]);
  const result = Engine.runBacktest(
    signalCandles,
    signalCandles,
    0,
    'ema',
    { fast: 1, slow: 2 },
    { capital: 1_000, fee: 0, slippage: 0 },
    '1m',
    '1m',
  );
  assert.equal(result.benchmark, null);
  assert.equal(result.buyHoldPct, null);
});

test('benchmark hanya memakai candle harian UTC lengkap di dalam rentang strategi', () => {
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
  const matched = Engine.selectBenchmarkCandles(daily, day, 3 * day - 1);
  assert.deepEqual(
    matched.map((candle) => candle.time),
    [day, 2 * day],
  );
  assert.deepEqual(Engine.selectBenchmarkCandles(daily, day + 1, 3 * day - 1), [daily[2]]);
});
