'use strict';

(function attachIndicatorCore(root, factory) {
  const core = factory();
  if (typeof module === 'object' && module.exports) module.exports = core;
  if (root) root.BitPulseIndicators = core;
})(typeof globalThis === 'undefined' ? this : globalThis, function createIndicatorCore() {
  const DAY_MS = 86_400_000;
  const field = (id, label, min, max, step, value) => ({ id, label, min, max, step, value });
  const definitions = [
    {
      id: 'ema',
      name: 'EMA 50/200',
      rule: 'Entry saat EMA cepat menembus EMA lambat ke atas dan close berada di atas EMA lambat; exit pada crossover turun. Konfirmasi bullish: EMA cepat > EMA lambat.',
      fields: [
        field('fast', 'EMA cepat', 2, 199, 1, 50),
        field('slow', 'EMA lambat', 3, 500, 1, 200),
      ],
    },
    {
      id: 'donchian',
      name: 'Donchian Channel',
      rule: 'Entry saat close menembus high tertinggi kanal entry dari candle terdahulu; exit saat close turun di bawah low terendah kanal exit. Candle pemicu dikecualikan dari kanal.',
      fields: [
        field('entry-period', 'Kanal entry (bar)', 2, 200, 1, 20),
        field('exit-period', 'Kanal exit (bar)', 2, 500, 1, 55),
      ],
    },
    {
      id: 'supertrend',
      name: 'Supertrend',
      rule: 'Entry saat arah Supertrend berbalik bearish→bullish; exit saat bullish→bearish. Band menggunakan ATR Wilder.',
      fields: [
        field('atr-period', 'Periode ATR', 2, 100, 1, 10),
        field('multiplier', 'Pengali ATR', 0.5, 10, 0.1, 3),
      ],
    },
    {
      id: 'macd',
      name: 'MACD',
      rule: 'Entry saat histogram MACD menembus nol ke atas; exit saat menembus nol ke bawah. Konfirmasi: garis MACD di atas garis signal.',
      fields: [
        field('fast-period', 'EMA cepat', 2, 100, 1, 12),
        field('slow-period', 'EMA lambat', 3, 200, 1, 26),
        field('signal-period', 'EMA signal', 2, 100, 1, 9),
      ],
    },
    {
      id: 'rsi',
      name: 'RSI 14',
      rule: 'Entry saat RSI kembali menembus level oversold ke atas atau bullish divergence terkonfirmasi; exit saat RSI turun melewati level overbought atau bearish divergence terkonfirmasi. Pivot sah setelah candle kanan selesai.',
      fields: [
        field('rsi-period', 'Periode RSI Wilder', 2, 100, 1, 14),
        field('oversold', 'Oversold', 1, 49, 1, 30),
        field('overbought', 'Overbought', 51, 99, 1, 70),
        field('pivot-left', 'Pivot kiri (bar)', 1, 10, 1, 3),
        field('pivot-right', 'Konfirmasi kanan (bar)', 1, 10, 1, 2),
        field('divergence-gap', 'Jarak pivot maksimum', 5, 200, 1, 60),
      ],
    },
    {
      id: 'bollinger',
      name: 'Bollinger Bands',
      rule: 'Squeeze = bandwidth pada/di bawah persentil ke-20 dari riwayat sebelumnya. Entry pada close yang menembus upper band setelah squeeze dalam jendela breakout; exit di bawah mid-band.',
      fields: [
        field('bb-period', 'Periode band', 5, 100, 1, 20),
        field('deviations', 'Simpangan baku', 0.5, 5, 0.1, 2),
        field('squeeze-lookback', 'Riwayat squeeze (bar)', 20, 250, 1, 120),
        field('squeeze-window', 'Jendela breakout (bar)', 1, 60, 1, 10),
      ],
    },
    {
      id: 'ichimoku',
      name: 'Ichimoku Cloud',
      rule: 'Entry saat close menembus cloud terplot ke atas dengan Tenkan > Kijun; exit saat close di bawah cloud atau Tenkan < Kijun. Cloud diselaraskan sesuai displacement tanpa memakai nilai masa depan.',
      fields: [
        field('tenkan-period', 'Tenkan', 2, 50, 1, 9),
        field('kijun-period', 'Kijun', 3, 100, 1, 26),
        field('senkou-period', 'Senkou B', 4, 200, 1, 52),
        field('displacement', 'Displacement', 1, 100, 1, 26),
      ],
    },
    {
      id: 'vwap',
      name: 'VWAP / Anchored VWAP',
      rule: 'Entry saat close menyilang ke atas VWAP berbobot typical price×volume; exit saat menyilang ke bawah. Jangkar berada pada batas periode UTC; crossover tidak melintasi reset jangkar.',
      fields: [field('anchor-days', 'Panjang anchor UTC (hari)', 1, 90, 1, 1)],
    },
    {
      id: 'adx',
      name: 'ADX 14',
      rule: 'Entry saat +DI menembus −DI ke atas dan ADX memenuhi ambang kekuatan; exit saat DI bearish bersilang atau ADX turun di bawah ambang. ADX mengukur kekuatan, arah berasal dari DI.',
      fields: [
        field('adx-period', 'Periode ADX / DI', 2, 100, 1, 14),
        field('adx-threshold', 'Ambang kekuatan ADX', 5, 60, 1, 20),
      ],
    },
    {
      id: 'atr',
      name: 'ATR 14',
      rule: 'ATR mengukur volatilitas, bukan arah. Entry memakai close yang menembus high lookback sebelumnya; status bullish dan exit memakai Chandelier stop (highest high lookback trailing dikurangi pengali × ATR).',
      fields: [
        field('atr-period', 'Periode ATR Wilder', 2, 100, 1, 14),
        field('breakout-period', 'Lookback breakout (bar)', 2, 200, 1, 20),
        field('trail-period', 'Lookback trailing (bar)', 2, 200, 1, 22),
        field('atr-multiplier', 'Pengali stop ATR', 0.5, 10, 0.1, 2),
      ],
    },
    {
      id: 'vpvr',
      name: 'Volume Profile (VPVR)',
      rule: 'Profil rolling mengelompokkan volume candle pada bin harga dan membentuk value area 70%. Entry close menyilang di atas VAH; exit close di bawah POC. Ini aproksimasi OHLCV, bukan data transaksi per harga.',
      fields: [
        field('profile-lookback', 'Lookback profil (bar)', 20, 500, 1, 100),
        field('profile-bins', 'Jumlah bin harga', 8, 64, 1, 24),
      ],
    },
    {
      id: 'psar',
      name: 'Parabolic SAR',
      rule: 'Entry saat close beralih dari di bawah ke di atas PSAR; exit saat close beralih ke bawah. Step dan maksimum akselerasi ditentukan parameter.',
      fields: [
        field('psar-step', 'Step akselerasi', 0.01, 0.1, 0.01, 0.02),
        field('psar-maximum', 'Maksimum akselerasi', 0.05, 0.5, 0.01, 0.2),
      ],
    },
    {
      id: 'stochastic',
      name: 'Stochastic',
      rule: 'Entry saat %K menyilang ke atas %D ketika %K sebelumnya berada pada/di bawah ambang oversold; exit saat %K menyilang ke bawah %D. Nilai memakai high/low/close candle lengkap.',
      fields: [
        field('stoch-period', 'Lookback %K', 2, 100, 1, 14),
        field('smooth-k', 'Perataan %K', 1, 20, 1, 3),
        field('smooth-d', 'Perataan %D', 1, 20, 1, 3),
        field('stoch-oversold', 'Ambang oversold', 1, 49, 1, 20),
      ],
    },
    {
      id: 'obv',
      name: 'OBV',
      rule: 'OBV standar bertambah/berkurang menurut arah close. Entry saat OBV menyilang di atas SMA volume; exit saat menyilang ke bawah.',
      fields: [field('obv-period', 'Periode SMA OBV', 2, 200, 1, 20)],
    },
    {
      id: 'keltner',
      name: 'Keltner Channel',
      rule: 'Entry saat close menembus upper Keltner (EMA tengah + pengali × ATR); exit saat close turun di bawah EMA tengah.',
      fields: [
        field('ema-period', 'Periode EMA tengah', 2, 200, 1, 20),
        field('atr-period', 'Periode ATR Wilder', 2, 100, 1, 10),
        field('multiplier', 'Pengali ATR', 0.5, 10, 0.1, 2),
      ],
    },
    {
      id: 'sma',
      name: 'SMA crossover',
      rule: 'Strategi lama dipertahankan: entry saat SMA cepat menembus SMA lambat ke atas; exit saat menembus ke bawah. Konfirmasi: SMA cepat > SMA lambat.',
      fields: [
        field('fast', 'SMA cepat', 2, 199, 1, 8),
        field('slow', 'SMA lambat', 3, 500, 1, 21),
      ],
    },
  ];
  const byId = Object.fromEntries(definitions.map((definition) => [definition.id, definition]));
  const nanArray = (length) => Array(length).fill(Number.NaN);
  const boolArray = (length) => Array(length).fill(false);
  const finite = (...values) => values.every(Number.isFinite);
  const value = (config, key, fallback) =>
    Number.isFinite(Number(config?.[key])) ? Number(config[key]) : fallback;

  function getDefinition(id) {
    return byId[id] || null;
  }
  function getDefaultConfig(id) {
    const definition = getDefinition(id);
    return definition
      ? Object.fromEntries(definition.fields.map((item) => [item.id, item.value]))
      : {};
  }
  function validateConfig(id, config) {
    const definition = getDefinition(id);
    if (!definition) return { valid: false, message: 'Strategi Single tidak dikenal.' };
    const settings = { ...getDefaultConfig(id), ...(config || {}) };
    for (const item of definition.fields) {
      const number = Number(settings[item.id]);
      const stepPosition = (number - item.min) / item.step;
      if (
        !Number.isFinite(number) ||
        number < item.min ||
        number > item.max ||
        Math.abs(stepPosition - Math.round(stepPosition)) > 1e-8
      ) {
        return {
          valid: false,
          message: `Parameter ${item.label} harus berada pada rentang ${item.min}–${item.max}.`,
        };
      }
    }
    const invalid =
      id === 'ema' || id === 'sma'
        ? settings.fast >= settings.slow
        : id === 'macd'
          ? settings['fast-period'] >= settings['slow-period']
          : id === 'rsi'
            ? settings.oversold >= settings.overbought
            : id === 'bollinger'
              ? settings['squeeze-window'] > settings['squeeze-lookback']
              : id === 'ichimoku'
                ? settings['tenkan-period'] >= settings['kijun-period'] ||
                  settings['senkou-period'] < settings['kijun-period']
                : id === 'atr'
                  ? settings['trail-period'] < settings['breakout-period']
                  : id === 'psar'
                    ? settings['psar-step'] >= settings['psar-maximum']
                    : false;
    if (invalid) return { valid: false, message: 'Kombinasi parameter strategi tidak valid.' };
    return { valid: true, message: '' };
  }
  function requiredWarmup(id, config = {}) {
    const d = { ...getDefaultConfig(id), ...(config || {}) };
    switch (id) {
      case 'ema':
      case 'sma':
        return d.slow + 1;
      case 'donchian':
        return Math.max(d['entry-period'], d['exit-period']) + 1;
      case 'supertrend':
        return d['atr-period'] + 2;
      case 'macd':
        return d['slow-period'] + d['signal-period'] + 1;
      case 'rsi':
        return d['rsi-period'] + d['pivot-right'] + 2;
      case 'bollinger':
        return d['bb-period'] + d['squeeze-lookback'];
      case 'ichimoku':
        return d['senkou-period'] + d.displacement + 2;
      case 'vwap':
        return 2;
      case 'adx':
        return d['adx-period'] * 2;
      case 'atr':
        return Math.max(d['atr-period'] + 2, d['breakout-period'] + 1, d['trail-period'] + 1);
      case 'vpvr':
        return d['profile-lookback'] + 1;
      case 'psar':
        return 3;
      case 'stochastic':
        return d['stoch-period'] + d['smooth-k'] + d['smooth-d'] + 1;
      case 'obv':
        return d['obv-period'] + 1;
      case 'keltner':
        return Math.max(d['ema-period'], d['atr-period'] + 1) + 1;
      default:
        return Number.MAX_SAFE_INTEGER;
    }
  }
  function smaSeries(input, period) {
    const output = nanArray(input.length);
    let sum = 0;
    let count = 0;
    for (let i = 0; i < input.length; i += 1) {
      if (Number.isFinite(input[i])) {
        sum += input[i];
        count += 1;
      }
      if (i >= period && Number.isFinite(input[i - period])) {
        sum -= input[i - period];
        count -= 1;
      }
      if (i >= period - 1 && count === period) output[i] = sum / period;
    }
    return output;
  }
  function emaSeries(input, period) {
    const output = nanArray(input.length);
    if (input.length < period || input.slice(0, period).some((item) => !Number.isFinite(item)))
      return output;
    let seed = 0;
    for (let i = 0; i < period; i += 1) seed += input[i];
    output[period - 1] = seed / period;
    const alpha = 2 / (period + 1);
    for (let i = period; i < input.length; i += 1) {
      if (!Number.isFinite(input[i]) || !Number.isFinite(output[i - 1])) continue;
      output[i] = input[i] * alpha + output[i - 1] * (1 - alpha);
    }
    return output;
  }
  function rsiSeries(closes, period) {
    const output = nanArray(closes.length);
    if (closes.length <= period) return output;
    let gains = 0;
    let losses = 0;
    for (let i = 1; i <= period; i += 1) {
      const delta = closes[i] - closes[i - 1];
      gains += Math.max(0, delta);
      losses += Math.max(0, -delta);
    }
    gains /= period;
    losses /= period;
    const calculate = () =>
      losses === 0 ? (gains === 0 ? 50 : 100) : 100 - 100 / (1 + gains / losses);
    output[period] = calculate();
    for (let i = period + 1; i < closes.length; i += 1) {
      const delta = closes[i] - closes[i - 1];
      gains = (gains * (period - 1) + Math.max(0, delta)) / period;
      losses = (losses * (period - 1) + Math.max(0, -delta)) / period;
      output[i] = calculate();
    }
    return output;
  }
  function trueRangeSeries(candles) {
    const output = nanArray(candles.length);
    for (let i = 1; i < candles.length; i += 1) {
      const current = candles[i];
      const previous = candles[i - 1];
      output[i] = Math.max(
        current.high - current.low,
        Math.abs(current.high - previous.close),
        Math.abs(current.low - previous.close),
      );
    }
    return output;
  }
  function atrSeries(candles, period) {
    const tr = trueRangeSeries(candles);
    const output = nanArray(candles.length);
    if (candles.length <= period) return output;
    let seed = 0;
    for (let i = 1; i <= period; i += 1) seed += tr[i];
    output[period] = seed / period;
    for (let i = period + 1; i < candles.length; i += 1)
      output[i] = (output[i - 1] * (period - 1) + tr[i]) / period;
    return output;
  }
  function rollingExtreme(input, period, index, direction, includeCurrent = true) {
    const end = includeCurrent ? index : index - 1;
    const start = end - period + 1;
    if (start < 0) return Number.NaN;
    let result = direction === 'max' ? -Infinity : Infinity;
    for (let i = start; i <= end; i += 1)
      result = direction === 'max' ? Math.max(result, input[i]) : Math.min(result, input[i]);
    return result;
  }
  function crossUp(previousA, previousB, currentA, currentB) {
    return (
      finite(previousA, previousB, currentA, currentB) &&
      previousA <= previousB &&
      currentA > currentB
    );
  }
  function crossDown(previousA, previousB, currentA, currentB) {
    return (
      finite(previousA, previousB, currentA, currentB) &&
      previousA >= previousB &&
      currentA < currentB
    );
  }
  function setCrossSignals(enter, exit, bullish, fast, slow, filter) {
    for (let i = 1; i < fast.length; i += 1) {
      bullish[i] = finite(fast[i], slow[i]) && fast[i] > slow[i] && (!filter || filter[i]);
      if (crossUp(fast[i - 1], slow[i - 1], fast[i], slow[i]) && (!filter || filter[i]))
        enter[i] = true;
      if (crossDown(fast[i - 1], slow[i - 1], fast[i], slow[i])) exit[i] = true;
    }
  }
  function midpointSeries(candles, period) {
    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);
    const output = nanArray(candles.length);
    for (let i = 0; i < candles.length; i += 1) {
      const high = rollingExtreme(highs, period, i, 'max');
      const low = rollingExtreme(lows, period, i, 'min');
      if (finite(high, low)) output[i] = (high + low) / 2;
    }
    return output;
  }
  function supertrendSeries(candles, period, multiplier) {
    const atr = atrSeries(candles, period);
    const line = nanArray(candles.length);
    const direction = Array(candles.length).fill(0);
    let upperPrevious = Number.NaN;
    let lowerPrevious = Number.NaN;
    for (let i = 0; i < candles.length; i += 1) {
      if (!Number.isFinite(atr[i])) continue;
      const basicUpper = (candles[i].high + candles[i].low) / 2 + multiplier * atr[i];
      const basicLower = (candles[i].high + candles[i].low) / 2 - multiplier * atr[i];
      if (!Number.isFinite(upperPrevious)) {
        upperPrevious = basicUpper;
        lowerPrevious = basicLower;
        direction[i] = i > 0 && candles[i].close >= candles[i - 1].close ? 1 : -1;
        line[i] = direction[i] === 1 ? lowerPrevious : upperPrevious;
        continue;
      }
      const previousClose = candles[i - 1].close;
      const upper =
        basicUpper < upperPrevious || previousClose > upperPrevious ? basicUpper : upperPrevious;
      const lower =
        basicLower > lowerPrevious || previousClose < lowerPrevious ? basicLower : lowerPrevious;
      const previousDirection = direction[i - 1] || -1;
      direction[i] =
        previousDirection === 1
          ? candles[i].close < lower
            ? -1
            : 1
          : candles[i].close > upper
            ? 1
            : -1;
      line[i] = direction[i] === 1 ? lower : upper;
      upperPrevious = upper;
      lowerPrevious = lower;
    }
    return { atr, line, direction };
  }
  function macdSeries(closes, fastPeriod, slowPeriod, signalPeriod) {
    const fast = emaSeries(closes, fastPeriod);
    const slow = emaSeries(closes, slowPeriod);
    const macd = nanArray(closes.length);
    for (let i = 0; i < closes.length; i += 1)
      if (finite(fast[i], slow[i])) macd[i] = fast[i] - slow[i];
    const firstValid = macd.findIndex(Number.isFinite);
    const signal = nanArray(closes.length);
    if (firstValid >= 0 && closes.length - firstValid >= signalPeriod) {
      let total = 0;
      for (let i = firstValid; i < firstValid + signalPeriod; i += 1) total += macd[i];
      const seedIndex = firstValid + signalPeriod - 1;
      signal[seedIndex] = total / signalPeriod;
      const alpha = 2 / (signalPeriod + 1);
      for (let i = seedIndex + 1; i < closes.length; i += 1)
        signal[i] = macd[i] * alpha + signal[i - 1] * (1 - alpha);
    }
    const histogram = macd.map((item, i) =>
      finite(item, signal[i]) ? item - signal[i] : Number.NaN,
    );
    return { macd, signal, histogram };
  }
  function bollingerSeries(closes, period, deviations) {
    const middle = smaSeries(closes, period);
    const upper = nanArray(closes.length);
    const lower = nanArray(closes.length);
    const width = nanArray(closes.length);
    for (let i = period - 1; i < closes.length; i += 1) {
      let squares = 0;
      for (let j = i - period + 1; j <= i; j += 1) squares += (closes[j] - middle[i]) ** 2;
      const standardDeviation = Math.sqrt(squares / period);
      upper[i] = middle[i] + deviations * standardDeviation;
      lower[i] = middle[i] - deviations * standardDeviation;
      if (middle[i] !== 0) width[i] = (upper[i] - lower[i]) / Math.abs(middle[i]);
    }
    return { middle, upper, lower, width };
  }
  function ichimokuSeries(candles, tenkanPeriod, kijunPeriod, senkouPeriod, displacement) {
    const tenkan = midpointSeries(candles, tenkanPeriod);
    const kijun = midpointSeries(candles, kijunPeriod);
    const spanA = nanArray(candles.length);
    const spanB = midpointSeries(candles, senkouPeriod);
    for (let i = 0; i < candles.length; i += 1)
      if (finite(tenkan[i], kijun[i])) spanA[i] = (tenkan[i] + kijun[i]) / 2;
    const cloudTop = nanArray(candles.length);
    const cloudBottom = nanArray(candles.length);
    for (let i = displacement; i < candles.length; i += 1) {
      const a = spanA[i - displacement];
      const b = spanB[i - displacement];
      if (finite(a, b)) {
        cloudTop[i] = Math.max(a, b);
        cloudBottom[i] = Math.min(a, b);
      }
    }
    return { tenkan, kijun, cloudTop, cloudBottom };
  }
  function adxSeries(candles, period) {
    const tr = trueRangeSeries(candles);
    const plusDm = nanArray(candles.length);
    const minusDm = nanArray(candles.length);
    plusDm[0] = 0;
    minusDm[0] = 0;
    for (let i = 1; i < candles.length; i += 1) {
      const up = candles[i].high - candles[i - 1].high;
      const down = candles[i - 1].low - candles[i].low;
      plusDm[i] = up > down && up > 0 ? up : 0;
      minusDm[i] = down > up && down > 0 ? down : 0;
    }
    const plusDi = nanArray(candles.length);
    const minusDi = nanArray(candles.length);
    const dx = nanArray(candles.length);
    const adx = nanArray(candles.length);
    if (candles.length < period * 2) return { plusDi, minusDi, adx };
    let trSum = 0;
    let plusSum = 0;
    let minusSum = 0;
    for (let i = 1; i <= period; i += 1) {
      trSum += tr[i];
      plusSum += plusDm[i];
      minusSum += minusDm[i];
    }
    const setDi = (i) => {
      plusDi[i] = trSum > 0 ? (100 * plusSum) / trSum : 0;
      minusDi[i] = trSum > 0 ? (100 * minusSum) / trSum : 0;
      const total = plusDi[i] + minusDi[i];
      dx[i] = total > 0 ? (100 * Math.abs(plusDi[i] - minusDi[i])) / total : 0;
    };
    setDi(period);
    for (let i = period + 1; i < candles.length; i += 1) {
      trSum = trSum - trSum / period + tr[i];
      plusSum = plusSum - plusSum / period + plusDm[i];
      minusSum = minusSum - minusSum / period + minusDm[i];
      setDi(i);
    }
    const seed = period * 2 - 1;
    if (seed >= candles.length) return { plusDi, minusDi, adx };
    let dxTotal = 0;
    for (let i = period; i <= seed; i += 1) dxTotal += dx[i];
    adx[seed] = dxTotal / period;
    for (let i = seed + 1; i < candles.length; i += 1)
      adx[i] = (adx[i - 1] * (period - 1) + dx[i]) / period;
    return { plusDi, minusDi, adx };
  }
  function vwapSeries(candles, anchorDays) {
    const output = nanArray(candles.length);
    const buckets = Array(candles.length).fill(null);
    let pv = 0;
    let volumeTotal = 0;
    let previousBucket = null;
    const anchorMs = anchorDays * DAY_MS;
    for (let i = 0; i < candles.length; i += 1) {
      const candle = candles[i];
      const time = Number.isFinite(candle.time) ? candle.time : i * DAY_MS;
      const bucket = Math.floor(time / anchorMs);
      buckets[i] = bucket;
      if (bucket !== previousBucket) {
        pv = 0;
        volumeTotal = 0;
        previousBucket = bucket;
      }
      const volume = Number.isFinite(candle.volume) && candle.volume > 0 ? candle.volume : 0;
      pv += ((candle.high + candle.low + candle.close) / 3) * volume;
      volumeTotal += volume;
      if (volumeTotal > 0) output[i] = pv / volumeTotal;
    }
    return { output, buckets };
  }
  function volumeProfile(candles, index, lookback, bins) {
    const start = index - lookback;
    if (start < 0) return null;
    let low = Infinity;
    let high = -Infinity;
    for (let i = start; i < index; i += 1) {
      low = Math.min(low, candles[i].low);
      high = Math.max(high, candles[i].high);
    }
    let totalVolume = 0;
    for (let i = start; i < index; i += 1)
      totalVolume +=
        Number.isFinite(candles[i].volume) && candles[i].volume > 0 ? candles[i].volume : 0;
    if (!Number.isFinite(low) || !Number.isFinite(high) || totalVolume <= 0) return null;
    const width = high === low ? 1 : (high - low) / bins;
    const volumes = Array(bins).fill(0);
    for (let i = start; i < index; i += 1) {
      const c = candles[i];
      const typical = (c.high + c.low + c.close) / 3;
      const bin =
        high === low ? 0 : Math.min(bins - 1, Math.max(0, Math.floor((typical - low) / width)));
      volumes[bin] += Number.isFinite(c.volume) && c.volume > 0 ? c.volume : 0;
    }
    let poc = 0;
    for (let i = 1; i < bins; i += 1) if (volumes[i] > volumes[poc]) poc = i;
    let left = poc;
    let right = poc;
    let captured = volumes[poc];
    const target = totalVolume * 0.7;
    while (captured < target && (left > 0 || right < bins - 1)) {
      const leftVolume = left > 0 ? volumes[left - 1] : -1;
      const rightVolume = right < bins - 1 ? volumes[right + 1] : -1;
      if (leftVolume >= rightVolume && left > 0) {
        left -= 1;
        captured += volumes[left];
      } else if (right < bins - 1) {
        right += 1;
        captured += volumes[right];
      } else break;
    }
    const pocPrice = low + (poc + 0.5) * width;
    const valueAreaHigh = high === low ? high : low + (right + 1) * width;
    return { poc: pocPrice, vah: valueAreaHigh };
  }
  function psarSeries(candles, step, maximum) {
    const sar = nanArray(candles.length);
    const direction = Array(candles.length).fill(0);
    if (candles.length < 2) return { sar, direction };
    let trend = candles[1].close >= candles[0].close ? 1 : -1;
    let extreme =
      trend === 1
        ? Math.max(candles[0].high, candles[1].high)
        : Math.min(candles[0].low, candles[1].low);
    let acceleration = step;
    sar[1] = trend === 1 ? candles[0].low : candles[0].high;
    direction[1] = trend;
    for (let i = 2; i < candles.length; i += 1) {
      let candidate = sar[i - 1] + acceleration * (extreme - sar[i - 1]);
      if (trend === 1) {
        candidate = Math.min(candidate, candles[i - 1].low, candles[i - 2].low);
        if (candles[i].low < candidate) {
          trend = -1;
          candidate = extreme;
          extreme = candles[i].low;
          acceleration = step;
        } else if (candles[i].high > extreme) {
          extreme = candles[i].high;
          acceleration = Math.min(maximum, acceleration + step);
        }
      } else {
        candidate = Math.max(candidate, candles[i - 1].high, candles[i - 2].high);
        if (candles[i].high > candidate) {
          trend = 1;
          candidate = extreme;
          extreme = candles[i].high;
          acceleration = step;
        } else if (candles[i].low < extreme) {
          extreme = candles[i].low;
          acceleration = Math.min(maximum, acceleration + step);
        }
      }
      sar[i] = candidate;
      direction[i] = trend;
    }
    return { sar, direction };
  }
  function stochasticSeries(candles, period, smoothK, smoothD) {
    const raw = nanArray(candles.length);
    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);
    for (let i = period - 1; i < candles.length; i += 1) {
      const high = rollingExtreme(highs, period, i, 'max');
      const low = rollingExtreme(lows, period, i, 'min');
      if (high > low) raw[i] = (100 * (candles[i].close - low)) / (high - low);
    }
    const k = smaSeries(raw, smoothK);
    const d = smaSeries(k, smoothD);
    return { k, d };
  }
  function obvSeries(candles, period) {
    const obv = Array(candles.length).fill(0);
    for (let i = 1; i < candles.length; i += 1) {
      const volume =
        Number.isFinite(candles[i].volume) && candles[i].volume > 0 ? candles[i].volume : 0;
      obv[i] =
        obv[i - 1] +
        (candles[i].close > candles[i - 1].close
          ? volume
          : candles[i].close < candles[i - 1].close
            ? -volume
            : 0);
    }
    return { obv, average: smaSeries(obv, period) };
  }
  function pivotAt(values, candidate, left, right, type) {
    if (
      candidate - left < 0 ||
      candidate + right >= values.length ||
      !Number.isFinite(values[candidate])
    )
      return false;
    for (let i = candidate - left; i <= candidate + right; i += 1) {
      if (i === candidate || !Number.isFinite(values[i])) continue;
      if (type === 'low' && values[i] <= values[candidate]) return false;
      if (type === 'high' && values[i] >= values[candidate]) return false;
    }
    return true;
  }
  function rsiDivergences(candles, rsi, left, right, maxGap) {
    const bullish = boolArray(candles.length);
    const bearish = boolArray(candles.length);
    let previousLow = null;
    let previousHigh = null;
    const lows = candles.map((c) => c.low);
    const highs = candles.map((c) => c.high);
    for (let i = left + right; i < candles.length; i += 1) {
      const candidate = i - right;
      if (pivotAt(lows, candidate, left, right, 'low') && Number.isFinite(rsi[candidate])) {
        const current = { index: candidate, price: lows[candidate], rsi: rsi[candidate] };
        if (
          previousLow &&
          candidate - previousLow.index <= maxGap &&
          current.price < previousLow.price &&
          current.rsi > previousLow.rsi
        )
          bullish[i] = true;
        previousLow = current;
      }
      if (pivotAt(highs, candidate, left, right, 'high') && Number.isFinite(rsi[candidate])) {
        const current = { index: candidate, price: highs[candidate], rsi: rsi[candidate] };
        if (
          previousHigh &&
          candidate - previousHigh.index <= maxGap &&
          current.price > previousHigh.price &&
          current.rsi < previousHigh.rsi
        )
          bearish[i] = true;
        previousHigh = current;
      }
    }
    return { bullish, bearish };
  }
  function calculateSignals(candles, id, suppliedConfig = {}) {
    const list = Array.isArray(candles) ? candles : [];
    const config = { ...getDefaultConfig(id), ...(suppliedConfig || {}) };
    const enter = boolArray(list.length);
    const exit = boolArray(list.length);
    const bullish = boolArray(list.length);
    const needsVolume = id === 'vwap' || id === 'vpvr' || id === 'obv';
    const invalidCandle = list.some(
      (c) =>
        !c ||
        !finite(c.open, c.high, c.low, c.close) ||
        c.high < c.low ||
        (needsVolume && (!Number.isFinite(c.volume) || c.volume < 0)) ||
        (id === 'vwap' && !Number.isFinite(c.time)),
    );
    if (!byId[id] || invalidCandle)
      return { enter, exit, bullish, warmup: requiredWarmup(id, config) };
    const closes = list.map((c) => c.close);
    switch (id) {
      case 'ema':
      case 'sma': {
        const fast = id === 'ema' ? emaSeries(closes, config.fast) : smaSeries(closes, config.fast);
        const slow = id === 'ema' ? emaSeries(closes, config.slow) : smaSeries(closes, config.slow);
        const priceFilter =
          id === 'ema'
            ? closes.map((close, i) => Number.isFinite(slow[i]) && close > slow[i])
            : null;
        setCrossSignals(enter, exit, bullish, fast, slow, priceFilter);
        break;
      }
      case 'donchian': {
        const periodIn = config['entry-period'];
        const periodOut = config['exit-period'];
        const highValues = list.map((c) => c.high);
        const lowValues = list.map((c) => c.low);
        for (let i = Math.max(periodIn, periodOut); i < list.length; i += 1) {
          const upper = rollingExtreme(highValues, periodIn, i, 'max', false);
          const previousUpper = rollingExtreme(highValues, periodIn, i - 1, 'max', false);
          const lower = rollingExtreme(lowValues, periodOut, i, 'min', false);
          bullish[i] = Number.isFinite(upper) && closes[i] > upper;
          if (finite(upper, previousUpper) && closes[i] > upper && closes[i - 1] <= previousUpper)
            enter[i] = true;
          if (Number.isFinite(lower) && closes[i] < lower) exit[i] = true;
        }
        break;
      }
      case 'supertrend': {
        const trend = supertrendSeries(list, config['atr-period'], config.multiplier);
        for (let i = 1; i < list.length; i += 1) {
          bullish[i] = trend.direction[i] === 1;
          if (trend.direction[i - 1] === -1 && trend.direction[i] === 1) enter[i] = true;
          if (trend.direction[i - 1] === 1 && trend.direction[i] === -1) exit[i] = true;
        }
        break;
      }
      case 'macd': {
        const m = macdSeries(
          closes,
          config['fast-period'],
          config['slow-period'],
          config['signal-period'],
        );
        for (let i = 1; i < list.length; i += 1) {
          bullish[i] = finite(m.macd[i], m.signal[i]) && m.macd[i] > m.signal[i];
          if (crossUp(m.histogram[i - 1], 0, m.histogram[i], 0)) enter[i] = true;
          if (crossDown(m.histogram[i - 1], 0, m.histogram[i], 0)) exit[i] = true;
        }
        break;
      }
      case 'rsi': {
        const rsi = rsiSeries(closes, config['rsi-period']);
        const divergence = rsiDivergences(
          list,
          rsi,
          config['pivot-left'],
          config['pivot-right'],
          config['divergence-gap'],
        );
        for (let i = 1; i < list.length; i += 1) {
          bullish[i] = Number.isFinite(rsi[i]) && rsi[i] > 50;
          if ((rsi[i - 1] <= config.oversold && rsi[i] > config.oversold) || divergence.bullish[i])
            enter[i] = true;
          if (
            (rsi[i - 1] >= config.overbought && rsi[i] < config.overbought) ||
            divergence.bearish[i]
          )
            exit[i] = true;
        }
        break;
      }
      case 'bollinger': {
        const bands = bollingerSeries(closes, config['bb-period'], config.deviations);
        const squeeze = boolArray(list.length);
        const percent = 0.2;
        for (
          let i = config['bb-period'] - 1 + config['squeeze-lookback'];
          i < list.length;
          i += 1
        ) {
          if (!Number.isFinite(bands.width[i])) continue;
          let lowerRank = 0;
          let valid = true;
          for (let j = i - config['squeeze-lookback']; j < i; j += 1) {
            if (!Number.isFinite(bands.width[j])) {
              valid = false;
              break;
            }
            if (bands.width[j] < bands.width[i]) lowerRank += 1;
          }
          squeeze[i] = valid && lowerRank <= Math.floor((config['squeeze-lookback'] - 1) * percent);
        }
        for (let i = 1; i < list.length; i += 1) {
          bullish[i] = finite(bands.middle[i], closes[i]) && closes[i] > bands.middle[i];
          let recentSqueeze = false;
          for (let j = Math.max(0, i - config['squeeze-window']); j < i; j += 1)
            if (squeeze[j]) {
              recentSqueeze = true;
              break;
            }
          if (
            recentSqueeze &&
            finite(bands.upper[i], bands.upper[i - 1]) &&
            closes[i] > bands.upper[i] &&
            closes[i - 1] <= bands.upper[i - 1]
          )
            enter[i] = true;
          if (Number.isFinite(bands.middle[i]) && closes[i] < bands.middle[i]) exit[i] = true;
        }
        break;
      }
      case 'ichimoku': {
        const ichi = ichimokuSeries(
          list,
          config['tenkan-period'],
          config['kijun-period'],
          config['senkou-period'],
          config.displacement,
        );
        for (let i = 1; i < list.length; i += 1) {
          bullish[i] =
            finite(ichi.cloudTop[i], ichi.tenkan[i], ichi.kijun[i]) &&
            closes[i] > ichi.cloudTop[i] &&
            ichi.tenkan[i] > ichi.kijun[i];
          if (
            finite(ichi.cloudTop[i], ichi.cloudTop[i - 1], ichi.tenkan[i], ichi.kijun[i]) &&
            closes[i] > ichi.cloudTop[i] &&
            closes[i - 1] <= ichi.cloudTop[i - 1] &&
            ichi.tenkan[i] > ichi.kijun[i]
          )
            enter[i] = true;
          if (
            (Number.isFinite(ichi.cloudBottom[i]) && closes[i] < ichi.cloudBottom[i]) ||
            (finite(ichi.tenkan[i], ichi.kijun[i]) && ichi.tenkan[i] < ichi.kijun[i])
          )
            exit[i] = true;
        }
        break;
      }
      case 'vwap': {
        const series = vwapSeries(list, config['anchor-days']);
        const duration =
          list.length > 1 && Number.isFinite(list[1].time - list[0].time)
            ? list[1].time - list[0].time
            : 0;
        for (let i = 1; i < list.length; i += 1) {
          const sameAnchor = series.buckets[i] === series.buckets[i - 1];
          bullish[i] = Number.isFinite(series.output[i]) && closes[i] > series.output[i];
          if (
            sameAnchor &&
            finite(series.output[i], series.output[i - 1]) &&
            closes[i] > series.output[i] &&
            closes[i - 1] <= series.output[i - 1]
          )
            enter[i] = true;
          if (
            sameAnchor &&
            finite(series.output[i], series.output[i - 1]) &&
            closes[i] < series.output[i] &&
            closes[i - 1] >= series.output[i - 1]
          )
            exit[i] = true;
        }
        break;
      }
      case 'adx': {
        const d = adxSeries(list, config['adx-period']);
        for (let i = 1; i < list.length; i += 1) {
          bullish[i] =
            finite(d.plusDi[i], d.minusDi[i], d.adx[i]) &&
            d.plusDi[i] > d.minusDi[i] &&
            d.adx[i] >= config['adx-threshold'];
          if (
            crossUp(d.plusDi[i - 1], d.minusDi[i - 1], d.plusDi[i], d.minusDi[i]) &&
            d.adx[i] >= config['adx-threshold']
          )
            enter[i] = true;
          if (
            crossUp(d.minusDi[i - 1], d.plusDi[i - 1], d.minusDi[i], d.plusDi[i]) ||
            (Number.isFinite(d.adx[i]) && d.adx[i] < config['adx-threshold'])
          )
            exit[i] = true;
        }
        break;
      }
      case 'atr': {
        const atr = atrSeries(list, config['atr-period']);
        const highs = list.map((c) => c.high);
        for (let i = 1; i < list.length; i += 1) {
          const breakout = rollingExtreme(highs, config['breakout-period'], i, 'max', false);
          const previousBreakout = rollingExtreme(
            highs,
            config['breakout-period'],
            i - 1,
            'max',
            false,
          );
          const trailHigh = rollingExtreme(highs, config['trail-period'], i, 'max', true);
          const stop = trailHigh - config['atr-multiplier'] * atr[i];
          bullish[i] = Number.isFinite(stop) && closes[i] > stop;
          if (
            finite(breakout, previousBreakout) &&
            closes[i] > breakout &&
            closes[i - 1] <= previousBreakout
          )
            enter[i] = true;
          if (Number.isFinite(stop) && closes[i] < stop) exit[i] = true;
        }
        break;
      }
      case 'vpvr': {
        const levels = Array(list.length).fill(null);
        for (let i = config['profile-lookback'] + 1; i < list.length; i += 1)
          levels[i] = volumeProfile(list, i, config['profile-lookback'], config['profile-bins']);
        for (let i = 1; i < list.length; i += 1) {
          bullish[i] = !!levels[i] && closes[i] > levels[i].vah;
          if (
            levels[i] &&
            levels[i - 1] &&
            closes[i] > levels[i].vah &&
            closes[i - 1] <= levels[i - 1].vah
          )
            enter[i] = true;
          if (levels[i] && closes[i] < levels[i].poc) exit[i] = true;
        }
        break;
      }
      case 'psar': {
        const psar = psarSeries(list, config['psar-step'], config['psar-maximum']);
        for (let i = 1; i < list.length; i += 1) {
          bullish[i] = Number.isFinite(psar.sar[i]) && closes[i] > psar.sar[i];
          if (
            Number.isFinite(psar.sar[i - 1]) &&
            closes[i - 1] <= psar.sar[i - 1] &&
            closes[i] > psar.sar[i]
          )
            enter[i] = true;
          if (
            Number.isFinite(psar.sar[i]) &&
            closes[i - 1] >= psar.sar[i - 1] &&
            closes[i] < psar.sar[i]
          )
            exit[i] = true;
        }
        break;
      }
      case 'stochastic': {
        const stoch = stochasticSeries(
          list,
          config['stoch-period'],
          config['smooth-k'],
          config['smooth-d'],
        );
        for (let i = 1; i < list.length; i += 1) {
          bullish[i] = finite(stoch.k[i], stoch.d[i]) && stoch.k[i] > stoch.d[i];
          if (
            crossUp(stoch.k[i - 1], stoch.d[i - 1], stoch.k[i], stoch.d[i]) &&
            stoch.k[i - 1] <= config['stoch-oversold']
          )
            enter[i] = true;
          if (crossDown(stoch.k[i - 1], stoch.d[i - 1], stoch.k[i], stoch.d[i])) exit[i] = true;
        }
        break;
      }
      case 'obv': {
        const flow = obvSeries(list, config['obv-period']);
        for (let i = 1; i < list.length; i += 1) {
          bullish[i] = finite(flow.obv[i], flow.average[i]) && flow.obv[i] > flow.average[i];
          if (crossUp(flow.obv[i - 1], flow.average[i - 1], flow.obv[i], flow.average[i]))
            enter[i] = true;
          if (crossDown(flow.obv[i - 1], flow.average[i - 1], flow.obv[i], flow.average[i]))
            exit[i] = true;
        }
        break;
      }
      case 'keltner': {
        const middle = emaSeries(closes, config['ema-period']);
        const atr = atrSeries(list, config['atr-period']);
        for (let i = 1; i < list.length; i += 1) {
          const upper = middle[i] + config.multiplier * atr[i];
          const previousUpper = middle[i - 1] + config.multiplier * atr[i - 1];
          bullish[i] = finite(middle[i], atr[i]) && closes[i] > middle[i];
          if (finite(upper, previousUpper) && closes[i] > upper && closes[i - 1] <= previousUpper)
            enter[i] = true;
          if (Number.isFinite(middle[i]) && closes[i] < middle[i]) exit[i] = true;
        }
        break;
      }
      default:
        break;
    }
    return { enter, exit, bullish, warmup: requiredWarmup(id, config) };
  }
  return {
    definitions,
    getDefinition,
    getDefaultConfig,
    validateConfig,
    requiredWarmup,
    calculateSignals,
  };
});
