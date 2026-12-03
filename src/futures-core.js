'use strict';
(function attach(root, factory) {
  const core = factory(
    root?.BitPulseBacktestReport ||
      (typeof require === 'function' ? require('./backtest-report.js') : null),
  );
  if (typeof module === 'object' && module.exports) module.exports = core;
  if (root) root.BitPulseFutures = core;
})(typeof globalThis === 'undefined' ? this : globalThis, function create(report) {
  const INTERVALS = Object.freeze({
    '1m': 'Min1',
    '5m': 'Min5',
    '15m': 'Min15',
    '30m': 'Min30',
    '60m': 'Min60',
    '4h': 'Hour4',
    '8h': 'Hour8',
    '1d': 'Day1',
    '1w': 'Week1',
    '1M': 'Month1',
  });
  function parseCandles(rows, duration) {
    if (!Array.isArray(rows) || !Number.isFinite(duration) || duration <= 0)
      throw new Error('Data candle futures tidak valid.');
    const candles = rows
      .map((r) => {
        if (Array.isArray(r)) {
          if (r.length < 6) throw new Error('Baris candle futures tidak lengkap.');
          return {
            time: Number(r[0]) * 1000,
            open: Number(r[1]),
            high: Number(r[2]),
            low: Number(r[3]),
            close: Number(r[4]),
            volume: Number(r[5]),
            closeTime: Number(r[0]) * 1000 + duration - 1,
          };
        }
        return { ...r };
      })
      .sort((a, b) => a.time - b.time);
    for (let i = 0; i < candles.length; i++) {
      const c = candles[i];
      if (
        ![c.time, c.open, c.high, c.low, c.close, c.closeTime, c.volume].every(Number.isFinite) ||
        c.volume < 0 ||
        c.time % duration !== 0 ||
        Math.min(c.open, c.high, c.low, c.close) <= 0 ||
        c.high < Math.max(c.open, c.close) ||
        c.low > Math.min(c.open, c.close)
      )
        throw new Error('OHLCV atau alignment waktu futures tidak valid.');
      if (i && c.time - candles[i - 1].time !== duration)
        throw new Error('Gap candle futures; rentang ditolak.');
    }
    return candles;
  }
  function normalizeFunding(rows, symbol, start, end) {
    if (!Array.isArray(rows)) throw new Error('Riwayat funding tidak valid.');
    const result = rows
      .filter((x) => x?.symbol === symbol)
      .map((x) => ({
        symbol: x.symbol,
        rate: Number(x.fundingRate),
        time: Number(x.settleTime),
        cycle: Number(x.collectCycle),
      }))
      .filter((x) => {
        if (
          !Number.isFinite(x.rate) ||
          Math.abs(x.rate) > 0.1 ||
          !Number.isSafeInteger(x.time) ||
          x.time <= 0 ||
          ![1, 2, 4, 8, 12, 24].includes(x.cycle)
        )
          throw new Error(
            'Rate, timestamp, atau siklus funding tidak valid/tidak konsisten; simulasi ditolak.',
          );
        return x.time >= start && x.time <= end;
      })
      .sort((a, b) => a.time - b.time);
    for (let i = 1; i < result.length; i++)
      if (result[i].time === result[i - 1].time)
        throw new Error('Data funding duplikat; rentang ditolak.');
    return result;
  }
  async function fetchFundingPages(
    api,
    symbol,
    start,
    {
      maxPages = 10,
      pageSize = 1000,
      throttleMs = 120,
      sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    } = {},
  ) {
    const rows = [];
    for (let page = 1; page <= maxPages; page++) {
      const response = await api({
        kind: 'funding',
        symbol,
        pageNum: String(page),
        pageSize: String(pageSize),
      });
      if (!Array.isArray(response.funding)) throw new Error('Respons funding tidak valid.');
      rows.push(...response.funding);
      const times = rows.map((row) => Number(row?.settleTime)).filter(Number.isFinite);
      if (times.length && Math.min(...times) <= start) return rows;
      if (response.funding.length < pageSize) return rows;
      if (page < maxPages) await sleep(throttleMs);
    }
    return rows;
  }
  function validateFundingCoverage(rows, symbol, start, end) {
    const all = normalizeFunding(rows, symbol, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
    if (!all.length) throw new Error('Riwayat funding tidak tersedia untuk rentang ini.');
    const cycles = [...new Set(all.map((x) => x.cycle))];
    if (cycles.length !== 1) throw new Error('Siklus funding tidak konsisten; simulasi ditolak.');
    const cycleMs = cycles[0] * 3600000;
    const inside = all.filter((x) => x.time >= start && x.time <= end);
    const preceding = all.filter((x) => x.time <= start).at(-1);
    const first = inside[0],
      last = inside.at(-1);
    if (
      !preceding ||
      !first ||
      !last ||
      start - preceding.time > cycleMs ||
      first.time - start > cycleMs ||
      end - last.time > cycleMs
    )
      throw new Error('Histori funding tidak mencakup kedua sisi periode; simulasi ditolak.');
    const covered = all.filter((x) => x.time >= preceding.time && x.time <= end);
    for (let i = 1; i < covered.length; i++)
      if (covered[i].time - covered[i - 1].time > cycleMs)
        throw new Error('Terdapat gap funding melebihi siklus settlement; simulasi ditolak.');
    return inside.map(({ symbol, rate, time, cycle }) => ({ symbol, rate, time, cycle }));
  }
  // Isolated margin only. Liquidation threshold is deliberately conservative approximation; no exchange tier/MMR model.
  function run({
    candles,
    signals,
    windowStart = 0,
    capital,
    leverage = 1,
    direction = 'long',
    fee = 0.0002,
    slippage = 0.0005,
    funding = [],
    maintenanceMargin = 0.005,
  }) {
    if (
      !Array.isArray(candles) ||
      !Array.isArray(signals?.enter) ||
      !Array.isArray(signals?.exit) ||
      signals.enter.length !== candles.length ||
      signals.exit.length !== candles.length ||
      !Number.isInteger(windowStart) ||
      windowStart < 0 ||
      windowStart >= candles.length - 1 ||
      !(capital > 0) ||
      !Number.isFinite(capital) ||
      !(leverage >= 1 && leverage <= 5) ||
      !['auto', 'long', 'short'].includes(direction) ||
      ![fee, slippage, maintenanceMargin].every(Number.isFinite) ||
      fee < 0 ||
      fee > 0.05 ||
      slippage < 0 ||
      slippage > 0.05 ||
      maintenanceMargin < 0 ||
      maintenanceMargin > 0.05
    )
      throw new Error(
        'Parameter futures tidak valid. Fee, slippage, dan MMR harus berada pada rentang 0–5%.',
      );
    if (
      !Array.isArray(funding) ||
      funding.some(
        (f) =>
          !Number.isFinite(f.time) ||
          !Number.isFinite(f.rate) ||
          f.time < 0 ||
          Math.abs(f.rate) > 0.1,
      )
    )
      throw new Error('Data funding tidak valid.');
    const fund = [...funding].sort((a, b) => a.time - b.time);
    let cash = capital,
      pos = null,
      peak = capital,
      maxDD = 0;
    const trades = [],
      equity = [{ time: candles[windowStart]?.time, value: capital }];
    const close = (time, price, reason, wipeout = false) => {
      const p = pos,
        exit = price * (p.side === 'long' ? 1 - slippage : 1 + slippage),
        gross = p.qty * (p.side === 'long' ? exit - p.entry : p.entry - exit),
        exitFee = p.qty * exit * fee;
      const pnl = gross - p.entryFee - exitFee + p.funding;
      const residual = Math.max(0, p.margin + pnl);
      // Forced liquidation conservatively consumes all isolated margin; its log records that loss.
      cash = wipeout ? 0 : residual;
      trades.push({
        side: p.side,
        entryTime: p.time,
        exitTime: time,
        entryPrice: p.entry,
        exitPrice: exit,
        netPnl: (wipeout ? 0 : residual) - p.margin,
        netReturnPct: ((wipeout ? 0 : residual) / p.margin - 1) * 100,
        durationMs: time - p.time,
        exitReason: reason,
        funding: p.funding,
        fees: p.entryFee + exitFee,
      });
      pos = null;
    };
    const open = (side, candle) => {
      if (!(cash > 0)) return;
      const entry = candle.open * (side === 'long' ? 1 + slippage : 1 - slippage);
      const margin = cash;
      const notional = margin * leverage;
      const qty = notional / entry;
      pos = {
        side,
        time: candle.time,
        entry,
        qty,
        margin,
        entryFee: notional * fee,
        funding: 0,
        lastFunding: candle.time,
      };
      cash = 0;
    };
    const settleThrough = (position, endTime, markPrice) => {
      for (const f of fund) {
        if (f.time > position.time && f.time <= endTime && f.time > position.lastFunding) {
          position.funding +=
            position.qty * markPrice * f.rate * (position.side === 'long' ? -1 : 1);
          position.lastFunding = f.time;
        }
      }
    };
    for (let i = windowStart; i < candles.length - 1; i++) {
      const n = candles[i + 1];
      if (pos) {
        settleThrough(pos, n.time, n.open || pos.entry);
        const adverse = pos.side === 'long' ? n.low : n.high;
        const liq =
          pos.side === 'long'
            ? pos.entry * (1 - 1 / leverage + maintenanceMargin)
            : pos.entry * (1 + 1 / leverage - maintenanceMargin);
        if ((pos.side === 'long' && adverse <= liq) || (pos.side === 'short' && adverse >= liq)) {
          close(n.time, liq, 'Likuidasi perkiraan (isolated, MMR asumsi)', true);
        } else if (
          direction === 'auto'
            ? (pos.side === 'long' && signals.exit[i]) || (pos.side === 'short' && signals.enter[i])
            : signals.exit[i]
        ) {
          const side = pos.side;
          close(
            n.time,
            n.open,
            direction === 'auto' ? 'Pembalikan sinyal otomatis' : 'Sinyal keluar',
          );
          if (direction === 'auto') open(side === 'long' ? 'short' : 'long', n);
        }
      } else if (direction === 'auto') {
        if (signals.enter[i] || signals.exit[i]) open(signals.enter[i] ? 'long' : 'short', n);
      } else if (signals.enter[i]) {
        open(direction, n);
      }
      const value = pos
        ? Math.max(
            0,
            pos.margin +
              pos.qty * (pos.side === 'long' ? n.close - pos.entry : pos.entry - n.close) -
              pos.entryFee +
              pos.funding,
          )
        : cash;
      equity.push({ time: n.time, value });
      peak = Math.max(peak, value);
      if (peak > 0) maxDD = Math.max(maxDD, (peak - value) / peak);
    }
    if (pos) {
      const last = candles.at(-1);
      settleThrough(pos, last.closeTime, last.close);
      close(last.closeTime, last.close, 'Akhir periode');
      equity[equity.length - 1].time = last.closeTime;
      equity[equity.length - 1].value = cash;
    }
    return {
      final: cash,
      returnPct: (cash / capital - 1) * 100,
      maxDrawdownPct: maxDD * 100,
      trades: trades.length,
      tradeLog: trades,
      tradeStats: report?.summarizeTrades(trades),
      daily: report?.dailyPerformance(equity),
      equity,
      model: 'Model isolated-margin; likuidasi merupakan estimasi, bukan model bursa yang presisi.',
    };
  }
  return Object.freeze({
    INTERVALS,
    parseCandles,
    normalizeFunding,
    fetchFundingPages,
    validateFundingCoverage,
    run,
  });
});
