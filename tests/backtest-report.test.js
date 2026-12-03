'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Report = require('../src/backtest-report.js');

const nearly = (actual, expected, epsilon = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} tidak mendekati ${expected}`);

test('entry dan exit menerapkan slippage serta fee per sisi dan merekam forced close', () => {
  const opened = Report.openPosition({
    time: 1_000,
    price: 100,
    capital: 1_000,
    feeRate: 0.01,
    slippageRate: 0.005,
  });
  nearly(opened.entryPrice, 100.5);
  nearly(opened.quantity, 1_000 / (100.5 * 1.01));
  const closed = Report.closePosition(opened, {
    time: 901_000,
    price: 110,
    feeRate: 0.01,
    slippageRate: 0.005,
    reason: 'Likuidasi akhir periode',
  });
  nearly(closed.trade.exitPrice, 109.45);
  nearly(closed.proceeds, opened.quantity * 109.45 * 0.99);
  nearly(closed.trade.netPnl, closed.proceeds - 1_000);
  nearly(closed.trade.netReturnPct, (closed.proceeds / 1_000 - 1) * 100);
  assert.equal(closed.trade.exitReason, 'Likuidasi akhir periode');
  assert.equal(closed.trade.durationMs, 900_000);
});

test('ledger berurutan menghasilkan profit factor, expectancy, rata-rata, ekstrem, dan streak rugi', () => {
  const makeTrade = (netPnl, netReturnPct = netPnl / 100, durationMs = 60_000) => ({
    netPnl,
    netReturnPct,
    durationMs,
  });
  const trades = [
    makeTrade(40, 4),
    makeTrade(-10, -1),
    makeTrade(-5, -0.5),
    makeTrade(0, 0),
    makeTrade(-1, -0.1),
  ];
  const stats = Report.summarizeTrades(trades);
  assert.deepEqual([stats.total, stats.wins, stats.losses, stats.breakeven], [5, 1, 3, 1]);
  nearly(stats.winRate, 20);
  nearly(stats.profitFactor, 2.5);
  nearly(stats.netPnl, 24);
  nearly(stats.averagePnl, 4.8);
  nearly(stats.averageWin, 40);
  nearly(stats.averageLoss, -16 / 3);
  assert.equal(stats.largestWin, 40);
  assert.equal(stats.largestLoss, -10);
  nearly(stats.averageReturnPct, 0.48);
  assert.equal(stats.maxConsecutiveLosses, 2);
  assert.equal(stats.currentLossStreak, 1);
});

test('P&L dan persen harian dihitung dari perubahan equity penutupan UTC, termasuk mark-to-market', () => {
  const equity = [
    { time: Date.UTC(2026, 0, 1, 0), value: 1_000 },
    { time: Date.UTC(2026, 0, 1, 23, 45), value: 1_020 },
    { time: Date.UTC(2026, 0, 2, 0), value: 1_020 },
    { time: Date.UTC(2026, 0, 2, 23, 45), value: 1_000 },
    { time: Date.UTC(2026, 0, 3, 23, 45), value: 1_010 },
  ];
  const days = Report.dailyPerformance(equity);
  assert.deepEqual(
    days.map((day) => day.date),
    ['2026-01-01', '2026-01-02', '2026-01-03'],
  );
  nearly(days[0].pnl, 20);
  nearly(days[0].percent, 2);
  nearly(days[1].pnl, -20);
  nearly(days[1].percent, (-20 / 1_020) * 100);
  nearly(days[2].pnl, 10);
  nearly(days[2].percent, 1);
  assert.equal(days[0].observations, 2);
});

test('run tanpa transaksi memiliki statistik kosong yang tidak menyesatkan', () => {
  const stats = Report.summarizeTrades([]);
  assert.equal(stats.total, 0);
  assert.equal(stats.winRate, null);
  assert.equal(stats.profitFactor, null);
  assert.equal(stats.averagePnl, null);
  assert.equal(stats.maxConsecutiveLosses, 0);
});

test('forced close memakai closeTime sebelum midnight sehingga trade dan equity jatuh pada hari UTC yang sama', () => {
  const start = Date.UTC(2026, 0, 1, 23, 45);
  const closeTime = Date.UTC(2026, 0, 1, 23, 59, 59, 999);
  const opened = Report.openPosition({
    time: start,
    price: 100,
    capital: 1_000,
    feeRate: 0,
    slippageRate: 0,
  });
  const closed = Report.closePosition(opened, {
    time: closeTime,
    price: 102,
    feeRate: 0,
    slippageRate: 0,
    reason: 'Likuidasi akhir periode',
  });
  const days = Report.dailyPerformance([
    { time: start, value: 1_000 },
    { time: closed.trade.exitTime, value: closed.proceeds },
  ]);
  assert.equal(new Date(closed.trade.exitTime).toISOString().slice(0, 10), days[0].date);
  nearly(days[0].pnl, closed.trade.netPnl);
  assert.equal(days.length, 1);
});
