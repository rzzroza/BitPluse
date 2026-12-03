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
