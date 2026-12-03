'use strict';

(function attachBacktestEngine(root, factory) {
  const strategy =
    root?.BitPulseStrategy ||
    (typeof require === 'function' ? require('./strategy-runtime.js') : null);
  const report =
    root?.BitPulseBacktestReport ||
    (typeof require === 'function' ? require('./backtest-report.js') : null);
  const engine = factory(strategy, report);
  if (typeof module === 'object' && module.exports) module.exports = engine;
  if (root) root.BitPulseBacktestEngine = engine;
})(
  typeof globalThis === 'undefined' ? this : globalThis,
  function createBacktestEngine(Strategy, BacktestReport) {
    const TF_MS = Object.freeze({
      '1m': 60_000,
      '5m': 300_000,
      '15m': 900_000,
      '30m': 1_800_000,
      '60m': 3_600_000,
      '4h': 14_400_000,
      '1d': 86_400_000,
    });

    function confirmationIndex(candles, duration, decisionTime) {
      let low = 0;
      let high = candles.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (candles[mid].time + duration <= decisionTime) low = mid + 1;
        else high = mid;
      }
      return low - 1;
    }

    function isConfirmed(candles, states, duration, decisionTime) {
      const index = confirmationIndex(candles, duration, decisionTime);
      return index >= 0 && states[index] === true;
    }

    function selectBenchmarkCandles(candles, actualStart, actualEnd) {
      const duration = TF_MS['1d'];
      if (
        !Array.isArray(candles) ||
        !Number.isFinite(actualStart) ||
        !Number.isFinite(actualEnd) ||
        actualEnd < actualStart
      )
        return [];
      return candles.filter(
        (candle) =>
          Number.isFinite(candle?.time) &&
          Number.isFinite(candle?.closeTime) &&
          candle.time % duration === 0 &&
          candle.closeTime - candle.time >= duration - 1 &&
          candle.time >= actualStart &&
          candle.closeTime <= actualEnd,
      );
    }

    function calculateBuyAndHold(candles, parameters) {
      if (!Array.isArray(candles) || candles.length < 2) return null;
      const first = candles[0];
      const last = candles.at(-1);
      const capital = Number(parameters?.capital);
      const fee = Number(parameters?.fee) / 100;
      const slippage = Number(parameters?.slippage) / 100;
      if (
        ![first?.open, last?.close, capital, fee, slippage].every(Number.isFinite) ||
        first.open <= 0 ||
        last.close <= 0 ||
        capital <= 0 ||
        fee < 0 ||
        fee > 0.05 ||
        slippage < 0 ||
        slippage > 0.05
      )
        return null;
      const quantity = capital / (first.open * (1 + slippage) * (1 + fee));
      const final = quantity * last.close * (1 - slippage) * (1 - fee);
      if (!Number.isFinite(final)) return null;
      return Object.freeze({
        symbol: 'BTC/USDT',
        quantity,
        initialCapital: capital,
        final,
        returnPct: (final / capital - 1) * 100,
        startTime: first.time,
        endTime: last.closeTime ?? last.time,
      });
    }

    function runBacktest(
      signalCandles,
      confirmCandles,
      windowStart,
      strategy,
      config,
      parameters,
      signalTF,
      confirmTF,
      benchmarkCandles = null,
    ) {
      if (!Strategy || !BacktestReport) throw new Error('Mesin indikator/backtest tidak tersedia.');
      const signals = Strategy.calculateSignals(signalCandles, strategy, config);
      const confirmStates = Strategy.calculateSignals(confirmCandles, strategy, config).bullish;
      const signalMs = TF_MS[signalTF];
      const confirmMs = TF_MS[confirmTF];
      if (!signalMs || !confirmMs) throw new Error('Timeframe backtest tidak dikenal.');
      const fee = parameters.fee / 100;
      const slippage = parameters.slippage / 100;
      let cash = parameters.capital;
      let quantity = 0;
      let inPosition = false;
      let peak = cash;
      let maxDrawdown = 0;
      let openTrade = null;
      const tradeLog = [];
      const equity = [{ time: signalCandles[windowStart].time, value: cash }];

      for (let i = windowStart; i < signalCandles.length - 1; i += 1) {
        const next = signalCandles[i + 1];
        const decisionTime = signalCandles[i].time + signalMs;
        if (
          !inPosition &&
          signals.enter[i] &&
          isConfirmed(confirmCandles, confirmStates, confirmMs, decisionTime)
        ) {
          openTrade = BacktestReport.openPosition({
            time: next.time,
            price: next.open,
            capital: cash,
            feeRate: fee,
            slippageRate: slippage,
          });
          quantity = openTrade.quantity;
          cash = 0;
          inPosition = true;
        } else if (inPosition && signals.exit[i]) {
          const closed = BacktestReport.closePosition(openTrade, {
            time: next.time,
            price: next.open,
            feeRate: fee,
            slippageRate: slippage,
            reason: 'Sinyal keluar',
          });
          cash = closed.proceeds;
          tradeLog.push(closed.trade);
          quantity = 0;
          inPosition = false;
          openTrade = null;
        }
        const value = inPosition ? quantity * next.close : cash;
        equity.push({ time: next.time, value });
        peak = Math.max(peak, value);
        if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - value) / peak);
      }

      if (inPosition) {
        const last = signalCandles.at(-1);
        const exitTime = last.closeTime;
        const closed = BacktestReport.closePosition(openTrade, {
          time: exitTime,
          price: last.close,
          feeRate: fee,
          slippageRate: slippage,
          reason: 'Likuidasi akhir periode',
        });
        cash = closed.proceeds;
        tradeLog.push(closed.trade);
        quantity = 0;
        inPosition = false;
        openTrade = null;
        equity.at(-1).time = exitTime;
        equity.at(-1).value = cash;
        peak = Math.max(peak, cash);
        if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - cash) / peak);
      }

      const benchmark = calculateBuyAndHold(benchmarkCandles, parameters);
      return {
        final: cash,
        returnPct: (cash / parameters.capital - 1) * 100,
        buyHoldPct: benchmark?.returnPct ?? null,
        benchmark,
        maxDrawdownPct: maxDrawdown * 100,
        trades: tradeLog.length,
        tradeLog,
        tradeStats: BacktestReport.summarizeTrades(tradeLog),
        daily: BacktestReport.dailyPerformance(equity),
        equity,
      };
    }

    return Object.freeze({
      confirmationIndex,
      isConfirmed,
      selectBenchmarkCandles,
      calculateBuyAndHold,
      runBacktest,
    });
  },
);
