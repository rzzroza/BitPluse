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
      '15m': 900_000,
      '60m': 3_600_000,
      '4h': 14_400_000,
      '1d': 86_400_000,
    });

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
      candles,
      windowStart,
      strategy,
      config,
      parameters,
      timeframe,
      benchmarkCandles = null,
    ) {
      if (!Strategy || !BacktestReport) throw new Error('Mesin indikator/backtest tidak tersedia.');
      if (
        !Array.isArray(candles) ||
        !Number.isInteger(windowStart) ||
        windowStart < 0 ||
        windowStart >= candles.length - 1
      )
        throw new Error('Rentang candle backtest tidak valid.');
      const signalMs = TF_MS[timeframe];
      if (!signalMs) throw new Error('Timeframe backtest tidak dikenal.');
      const direction = parameters.direction || 'long';
      if (!['long', 'both'].includes(direction)) throw new Error('Arah posisi Spot tidak valid.');
      const signals = Strategy.calculateSignals(candles, strategy, config);
      const fee = parameters.fee / 100;
      const slippage = parameters.slippage / 100;
      if (
        ![parameters.capital, fee, slippage].every(Number.isFinite) ||
        parameters.capital <= 0 ||
        fee < 0 ||
        fee > 0.05 ||
        slippage < 0 ||
        slippage > 0.05
      )
        throw new Error('Parameter modal atau biaya backtest tidak valid.');
      let cash = parameters.capital;
      let position = null;
      let peak = cash;
      let maxDrawdown = 0;
      const tradeLog = [];
      const equity = [{ time: candles[windowStart].time, value: cash }];

      const open = (side, candle) => {
        if (!(cash > 0)) return;
        if (side === 'long') {
          const positionData = BacktestReport.openPosition({
            time: candle.time,
            price: candle.open,
            capital: cash,
            feeRate: fee,
            slippageRate: slippage,
          });
          position = { side, data: positionData, capital: cash };
        } else {
          const entryPrice = candle.open * (1 - slippage);
          const quantity = cash / candle.open;
          position = {
            side,
            capital: cash,
            data: {
              entryTime: candle.time,
              entryPrice,
              entryBasePrice: candle.open,
              entryCapital: cash,
              quantity,
              entryFee: candle.open * quantity * fee,
            },
          };
        }
        cash = 0;
      };
      const close = (time, price, reason) => {
        const p = position;
        let proceeds;
        let trade;
        if (p.side === 'long') {
          const closed = BacktestReport.closePosition(p.data, {
            time,
            price,
            feeRate: fee,
            slippageRate: slippage,
            reason,
          });
          proceeds = closed.proceeds;
          trade = { ...closed.trade, side: 'long' };
        } else {
          const exitPrice = price * (1 + slippage);
          const exitFee = p.data.quantity * exitPrice * fee;
          proceeds =
            p.capital +
            p.data.quantity * (p.data.entryBasePrice - price) -
            p.data.entryFee -
            exitFee;
          trade = {
            ...p.data,
            side: 'short',
            exitTime: time,
            exitPrice,
            exitBasePrice: price,
            netPnl: proceeds - p.capital,
            netReturnPct: (proceeds / p.capital - 1) * 100,
            grossPnl: p.data.quantity * (p.data.entryBasePrice - price),
            durationMs: time - p.data.entryTime,
            exitReason: reason,
          };
        }
        cash = proceeds;
        tradeLog.push(trade);
        position = null;
      };

      for (let i = windowStart; i < candles.length - 1; i += 1) {
        const next = candles[i + 1];
        if (direction === 'long') {
          if (!position && signals.enter[i]) open('long', next);
          else if (position && signals.exit[i]) close(next.time, next.open, 'Sinyal keluar');
        } else {
          const targetSide = signals.enter[i] ? 'long' : signals.exit[i] ? 'short' : null;
          if (targetSide && (!position || position.side !== targetSide)) {
            if (position) close(next.time, next.open, 'Pembalikan sinyal');
            open(targetSide, next);
          }
        }
        let value = cash;
        if (position?.side === 'long') value = position.data.quantity * next.close;
        else if (position?.side === 'short') {
          const p = position.data;
          value =
            position.capital +
            p.quantity * (p.entryBasePrice - next.close) -
            p.entryFee -
            p.quantity * next.close * fee;
        }
        equity.push({ time: next.time, value });
        peak = Math.max(peak, value);
        if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - value) / peak);
      }

      if (position) {
        const last = candles.at(-1);
        const exitTime = last.closeTime;
        close(exitTime, last.close, 'Akhir periode');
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

    return Object.freeze({ selectBenchmarkCandles, calculateBuyAndHold, runBacktest });
  },
);
