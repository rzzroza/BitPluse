'use strict';

(function attachBacktestReport(root, factory) {
  const report = factory();
  if (typeof module === 'object' && module.exports) module.exports = report;
  if (root) root.BitPulseBacktestReport = report;
})(typeof globalThis === 'undefined' ? this : globalThis, function createBacktestReport() {
  function dailyPerformance(equity) {
    const days = new Map();
    for (const point of equity || []) {
      if (!point || !Number.isFinite(point.time) || !Number.isFinite(point.value)) continue;
      const date = new Date(point.time).toISOString().slice(0, 10);
      const day = days.get(date);
      if (day) {
        day.endEquity = point.value;
        day.observations += 1;
      } else {
        days.set(date, { date, startEquity: point.value, endEquity: point.value, observations: 1 });
      }
    }
    let previousClose = null;
    return [...days.values()].map((day) => {
      const baseline = previousClose == null ? day.startEquity : previousClose;
      const pnl = day.endEquity - baseline;
      const percent = baseline > 0 ? (pnl / baseline) * 100 : null;
      previousClose = day.endEquity;
      return Object.freeze({ ...day, baseline, pnl, percent });
    });
  }

  function openPosition({ time, price, capital, feeRate, slippageRate }) {
    const entryPrice = price * (1 + slippageRate);
    return Object.freeze({
      entryTime: time,
      entryPrice,
      entryBasePrice: price,
      entryCapital: capital,
      quantity: capital / (entryPrice * (1 + feeRate)),
    });
  }

  function closePosition(position, { time, price, feeRate, slippageRate, reason }) {
    const exitPrice = price * (1 - slippageRate);
    const proceeds = position.quantity * exitPrice * (1 - feeRate);
    return Object.freeze({
      proceeds,
      trade: Object.freeze({
        ...position,
        exitTime: time,
        exitPrice,
        exitBasePrice: price,
        netPnl: proceeds - position.entryCapital,
        netReturnPct: (proceeds / position.entryCapital - 1) * 100,
        grossPnl: position.quantity * (price - position.entryBasePrice),
        durationMs: time - position.entryTime,
        exitReason: reason,
      }),
    });
  }

  function summarizeTrades(trades) {
    const list = Array.isArray(trades) ? trades : [];
    const winners = list.filter((trade) => trade.netPnl > 0);
    const losers = list.filter((trade) => trade.netPnl < 0);
    const breakeven = list.length - winners.length - losers.length;
    const grossProfit = winners.reduce((sum, trade) => sum + trade.netPnl, 0);
    const grossLoss = -losers.reduce((sum, trade) => sum + trade.netPnl, 0);
    let maxConsecutiveLosses = 0;
    let currentLossStreak = 0;
    for (const trade of list) {
      if (trade.netPnl < 0) {
        currentLossStreak += 1;
        maxConsecutiveLosses = Math.max(maxConsecutiveLosses, currentLossStreak);
      } else {
        currentLossStreak = 0;
      }
    }
    const netPnl = list.reduce((sum, trade) => sum + trade.netPnl, 0);
    const average = (items) =>
      items.length ? items.reduce((sum, item) => sum + item.netPnl, 0) / items.length : null;
    return Object.freeze({
      total: list.length,
      wins: winners.length,
      losses: losers.length,
      breakeven,
      winRate: list.length ? (winners.length / list.length) * 100 : null,
      grossProfit,
      grossLoss,
      profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : null,
      netPnl,
      averagePnl: list.length ? netPnl / list.length : null,
      averageWin: average(winners),
      averageLoss: average(losers),
      largestWin: winners.length
        ? winners.reduce((largest, trade) => Math.max(largest, trade.netPnl), -Infinity)
        : null,
      largestLoss: losers.length
        ? losers.reduce((largest, trade) => Math.min(largest, trade.netPnl), Infinity)
        : null,
      averageReturnPct: list.length
        ? list.reduce((sum, trade) => sum + trade.netReturnPct, 0) / list.length
        : null,
      averageDurationMs: list.length
        ? list.reduce((sum, trade) => sum + trade.durationMs, 0) / list.length
        : null,
      maxConsecutiveLosses,
      currentLossStreak,
    });
  }

  return Object.freeze({ dailyPerformance, openPosition, closePosition, summarizeTrades });
});
