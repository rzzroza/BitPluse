'use strict';
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  if (root) root.BitPulseIndicatorExtensions = factory;
})(typeof globalThis === 'undefined' ? this : globalThis, function extend(base) {
  'use strict';
  const fld = (id, value, min = 1, max = 1000, step = 1) => ({
    id,
    label: id,
    min,
    max,
    step,
    value,
  });
  const select = (id, value, options) => ({ id, label: id, type: 'select', options, value });
  const S = (id, name, rule, fields = [], supported = true, reason = '') => ({
    id: 's-' + id,
    name,
    rule,
    fields,
    family: 'single',
    supported,
    ...(reason ? { reason } : {}),
  });
  const D = (id, name, rule, fields = []) => ({
    id: 'd-' + id,
    name,
    rule,
    fields,
    family: 'double',
    supported: true,
  });
  const singleDefinitions = [
    S(
      'fibonacci-retracement',
      'Fibonacci Retracement',
      'Prior lookback swing excludes current bar; exposes .382/.5/.618. Entry reclaim .618; exit below .618.',
      [fld('lookback', 20, 2, 500)],
    ),
    S(
      'pivot-points',
      'Pivot Points',
      'UTC prior completed daily or weekly session only; cross above/below P.',
      [select('period', 'daily', ['daily', 'weekly'])],
    ),
    S(
      'funding-rate-open-interest',
      'Funding Rate + Open Interest',
      'Unavailable point-in-time inputs.',
      [],
      false,
      'Point-in-time funding/open-interest data unavailable.',
    ),
    S(
      'mvrv-z-score',
      'MVRV Z-Score',
      'Unavailable point-in-time inputs.',
      [],
      false,
      'Point-in-time market/realized cap unavailable.',
    ),
    S('mfi', 'Money Flow Index', 'MFI rolling; cross 20/80.', [fld('period', 14, 2, 200)]),
    S('cci', 'CCI (20)', 'Typical-price CCI.', [fld('period', 20, 2, 200)]),
    S('aroon', 'Aroon', 'Rolling high/low position.', [fld('period', 25, 2, 200)]),
    S('squeeze-momentum', 'Squeeze Momentum', 'BB within KC; causal momentum zero crosses.', [
      fld('period', 20, 2, 200),
      fld('bb-multiplier', 2, 0.5, 5, 0.1),
      fld('kc-multiplier', 1.5, 0.5, 5, 0.1),
    ]),
    S('williams-r', 'Williams %R', 'Rolling range oscillator.', [fld('period', 14, 2, 200)]),
    S('roc', 'Rate of Change', 'ROC percent.', [fld('period', 12, 1, 200)]),
    S(
      'vortex',
      'Vortex Indicator',
      'VI+ > VI−; rolling VM sums divided by rolling true-range sum.',
      [fld('period', 14, 2, 200)],
    ),
    S(
      'choppiness',
      'Choppiness Index',
      'Regime filter: CHOP < 38.2 and close above SMA20; exit when either condition fails.',
      [fld('period', 14, 2, 200)],
    ),
    S(
      'chandelier',
      'Chandelier Exit',
      'Long regime above prior-compatible HH22 − 3 × Wilder ATR22; bearish on close crossing below stop.',
      [fld('period', 22, 2, 200), fld('multiplier', 3, 0.5, 10, 0.1)],
    ),
    S(
      'chande-kroll',
      'Chande Kroll Stop',
      'Close above rolling long stop; parameters ATR 10, multiplier 1, stop window 9.',
      [
        fld('atr-period', 10, 2, 100),
        fld('atr-multiplier', 1, 0.1, 10, 0.1),
        fld('stop-period', 9, 2, 100),
      ],
    ),
    S('ut-bot', 'UT Bot Alerts', 'Close crossover of causal ATR trailing stop; bar-close only.', [
      fld('key-value', 1.5, 1, 2, 0.1),
      fld('atr-period', 10, 2, 100),
    ]),
    S(
      'alligator',
      'Williams Alligator',
      'SMMA lips > teeth > jaw; display shifts are not applied to signal data.',
      [
        fld('jaw-period', 13, 2, 100),
        fld('teeth-period', 8, 2, 100),
        fld('lips-period', 5, 2, 100),
      ],
    ),
    S(
      'stc',
      'Schaff Trend Cycle',
      'EMA MACD stochastic cycle; bullish on causal cross above 25, bearish below 25.',
      [
        fld('fast-period', 23, 2, 100),
        fld('slow-period', 50, 3, 200),
        fld('cycle-period', 10, 2, 100),
        fld('threshold', 25, 1, 49),
      ],
    ),
    S(
      'elder-impulse',
      'Elder Impulse System',
      'Bullish when EMA13 and MACD histogram 12/26/9 both rise; bearish when both fall.',
      [
        fld('ema-period', 13, 2, 100),
        fld('macd-fast', 12, 2, 100),
        fld('macd-slow', 26, 3, 200),
        fld('macd-signal', 9, 2, 100),
      ],
    ),
    S(
      'heikin-ashi',
      'Heikin-Ashi',
      'Synthetic candle direction from causal recursive HA open and current completed OHLC; never used as fill price.',
    ),
    S(
      'efficiency-ratio',
      'Kaufman Efficiency Ratio',
      'Directional regime when signed price change agrees with direction and unsigned ER meets threshold.',
      [fld('period', 10, 2, 100), fld('threshold', 0.3, 0, 1, 0.05)],
    ),
  ];
  const trendSpecs = [
    ['ema-200', 'EMA 200', 'ema', 200],
    ['ema-50', 'EMA 50', 'ema', 50],
    ['ema-21', 'EMA 21', 'ema', 21],
    ['ema-9', 'EMA 9', 'ema', 9],
    ['ema-100', 'EMA 100', 'ema', 100],
    ['sma-200', 'SMA 200', 'sma', 200],
    ['sma-50', 'SMA 50', 'sma', 50],
    ['sma-20', 'SMA 20', 'sma', 20],
    ['golden-death-cross', 'Golden/Death Cross SMA 50/200', 'cross-sma', [50, 200]],
    ['ema-cross-9-21', 'EMA Cross 9/21', 'cross-ema', [9, 21]],
    ['gmma-ribbon', 'GMMA EMA 3,5,8,10,12,15 / 30,35,40,45,50,60', 'gmma', []],
    ['hma-21', 'HMA 21', 'hma', 21],
    ['dema-21', 'DEMA 21', 'dema', 21],
    ['tema-21', 'TEMA 21', 'tema', 21],
    ['kama', 'KAMA (10, fast 2, slow 30)', 'kama', [10, 2, 30]],
    ['alma', 'ALMA (9, .85, 6)', 'alma', [9, 0.85, 6]],
    ['vwma-20', 'VWMA 20', 'vwma', 20],
    ['zlema-21', 'ZLEMA 21', 'zlema', 21],
    ['mcginley-14', 'McGinley 14', 'mcginley', 14],
    ['200-week-ma', '200-Week SMA', 'weekly-sma', 200],
    ['bull-market-support-band', 'Bull Market Support Band', 'weekly-bmsb', [20, 21]],
    ['linear-regression-channel-100', 'Linear Regression Channel 100', 'lrc', [100, 2]],
    [
      'supertrend',
      'Supertrend',
      'core',
      'supertrend',
      base?.getDefinition?.('supertrend')?.fields || [],
    ],
    [
      'donchian',
      'Donchian Channel',
      'core',
      'donchian',
      base?.getDefinition?.('donchian')?.fields || [],
    ],
    [
      'ichimoku',
      'Ichimoku Cloud',
      'core',
      'ichimoku',
      base?.getDefinition?.('ichimoku')?.fields || [],
    ],
    ['adx', 'ADX / DMI', 'core', 'adx', base?.getDefinition?.('adx')?.fields || []],
    ['psar', 'Parabolic SAR', 'core', 'psar', base?.getDefinition?.('psar')?.fields || []],
    ['aroon', 'Aroon', 'aroon', 14, [fld('period', 14, 2, 200)]],
    ['vortex', 'Vortex Indicator', 'vortex', 14, [fld('period', 14, 2, 200)]],
    ['choppiness', 'Choppiness Index', 'choppiness', 14, [fld('period', 14, 2, 200)]],
    [
      'chandelier',
      'Chandelier Exit',
      'chandelier',
      22,
      [fld('period', 22, 2, 200), fld('multiplier', 3, 0.5, 10, 0.1)],
    ],
    [
      'chande-kroll',
      'Chande Kroll Stop',
      'chande-kroll',
      10,
      [
        fld('atr-period', 10, 2, 100),
        fld('atr-multiplier', 1, 0.1, 10, 0.1),
        fld('stop-period', 9, 2, 100),
      ],
    ],
    [
      'ut-bot',
      'UT Bot Alerts',
      'ut-bot',
      10,
      [fld('key-value', 1.5, 1, 2, 0.1), fld('atr-period', 10, 2, 100)],
    ],
    [
      'alligator',
      'Williams Alligator',
      'alligator',
      13,
      [
        fld('jaw-period', 13, 2, 100),
        fld('teeth-period', 8, 2, 100),
        fld('lips-period', 5, 2, 100),
      ],
    ],
    [
      'stc',
      'Schaff Trend Cycle',
      'stc',
      23,
      [
        fld('fast-period', 23, 2, 100),
        fld('slow-period', 50, 3, 200),
        fld('cycle-period', 10, 2, 100),
        fld('threshold', 25, 1, 49),
      ],
    ],
    [
      'elder-impulse',
      'Elder Impulse System',
      'elder-impulse',
      26,
      [
        fld('ema-period', 13, 2, 100),
        fld('macd-fast', 12, 2, 100),
        fld('macd-slow', 26, 3, 200),
        fld('macd-signal', 9, 2, 100),
      ],
    ],
    ['heikin-ashi', 'Heikin-Ashi', 'heikin-ashi', 1, []],
    [
      'efficiency-ratio',
      'Kaufman Efficiency Ratio',
      'efficiency-ratio',
      10,
      [fld('period', 10, 2, 100), fld('threshold', 0.3, 0, 1, 0.05)],
    ],
  ];
  const doubleDefinitions = trendSpecs.map(([id, name, type, p]) =>
    D(
      id,
      name,
      `${name}; uses completed candles and causal values. Plot-only shifts are not applied.`,
      trendSpecs.find((item) => item[0] === id)?.[4] || [
        fld('period', Array.isArray(p) ? p[0] || 1 : p || 1, 1, 1000),
        ...(type === 'lrc' ? [fld('deviations', 2, 0.1, 10, 0.1)] : []),
      ],
    ),
  );
  const all = [...singleDefinitions, ...doubleDefinitions],
    byId = Object.fromEntries(all.map((x) => [x.id, x]));
  const getDefinition = (id) => byId[id] || base?.getDefinition?.(id) || null;
  const getDefaultConfig = (id) =>
    byId[id]
      ? Object.fromEntries(byId[id].fields.map((f) => [f.id, f.value]))
      : base?.getDefaultConfig?.(id) || {};
  function validateConfig(id, cfg = {}) {
    if (!byId[id])
      return base?.validateConfig?.(id, cfg) || { valid: false, message: 'Unknown indicator' };
    let d = byId[id];
    if (!d.supported) return { valid: false, message: d.reason };
    let v = { ...getDefaultConfig(id), ...cfg };
    for (let f of d.fields) {
      if (f.type === 'select') {
        if (
          typeof v[f.id] !== 'string' ||
          !f.options.every((x) => typeof x === 'string') ||
          !f.options.includes(v[f.id])
        )
          return { valid: false, message: `Invalid ${f.id}` };
        continue;
      }
      let x = Number(v[f.id]);
      if (
        !Number.isFinite(x) ||
        x < f.min ||
        x > f.max ||
        Math.abs((x - f.min) / f.step - Math.round((x - f.min) / f.step)) > 1e-8
      )
        return { valid: false, message: `Invalid ${f.id}` };
    }
    return { valid: true, message: '' };
  }
  const requiredWarmup = (id, c = {}) => {
    if (!byId[id]) return base?.requiredWarmup?.(id, c) ?? Number.MAX_SAFE_INTEGER;
    const d = { ...getDefaultConfig(id), ...c };
    if (!byId[id].supported) return Number.MAX_SAFE_INTEGER;
    const spec = trendSpecs.find((item) => `d-${item[0]}` === id);
    if (spec?.[2] === 'core') return base?.requiredWarmup?.(spec[3], d) ?? 2;
    if (id === 's-fibonacci-retracement') return d.lookback + 1;
    if (id === 's-pivot-points') return 2;
    if (id === 'd-200-week-ma') return d.period * 7;
    if (id === 'd-bull-market-support-band') return 147;
    if (id === 'd-linear-regression-channel-100') return d.period;
    if (id === 's-squeeze-momentum') return d.period * 2;
    if (
      [
        's-mfi',
        's-williams-r',
        's-cci',
        's-aroon',
        's-roc',
        'd-aroon',
        's-vortex',
        'd-vortex',
        's-efficiency-ratio',
        'd-efficiency-ratio',
      ].includes(id)
    )
      return (d.period || 14) + 1;
    if (['s-choppiness', 'd-choppiness'].includes(id)) return d.period;
    if (['s-chandelier', 'd-chandelier'].includes(id)) return d.period + 1;
    if (['s-chande-kroll', 'd-chande-kroll'].includes(id))
      return d['atr-period'] + d['stop-period'];
    if (['s-ut-bot', 'd-ut-bot'].includes(id)) return d['atr-period'] + 1;
    if (['s-alligator', 'd-alligator'].includes(id))
      return Math.max(d['jaw-period'], d['teeth-period'], d['lips-period']);
    if (['s-stc', 'd-stc'].includes(id)) return d['slow-period'] + 2 * d['cycle-period'];
    if (['s-elder-impulse', 'd-elder-impulse'].includes(id))
      return d['macd-slow'] + d['macd-signal'] + 1;
    if (['s-heikin-ashi', 'd-heikin-ashi'].includes(id)) return 1;
    return Math.max(
      2,
      ...byId[id].fields.filter((f) => f.type !== 'select').map((f) => Number(d[f.id]) || 1),
    );
  };
  const N = (a) => Array(a.length).fill(NaN),
    finite = Number.isFinite,
    crossUp = (a, b, c, d) => [a, b, c, d].every(finite) && a <= b && c > b,
    crossDown = (a, b, c, d) => [a, b, c, d].every(finite) && a >= b && c < d;
  const valid = (x) =>
    x &&
    [x.time, x.open, x.high, x.low, x.close, x.volume].every(finite) &&
    x.high >= Math.max(x.open, x.close, x.low) &&
    x.low <= Math.min(x.open, x.close, x.high) &&
    x.volume >= 0;
  function sma(a, p) {
    let o = N(a),
      sum = 0,
      bad = 0;
    for (let i = 0; i < a.length; i++) {
      let x = a[i];
      if (!finite(x)) bad++;
      else sum += x;
      if (i >= p) {
        let z = a[i - p];
        if (!finite(z)) bad--;
        else sum -= z;
      }
      if (i >= p - 1 && !bad) o[i] = sum / p;
    }
    return o;
  }
  function ema(a, p) {
    let o = N(a),
      sum = 0,
      bad = 0,
      seed = -1;
    for (let i = 0; i < a.length; i++) {
      if (!finite(a[i])) {
        bad++;
      } else sum += a[i];
      if (i >= p) {
        if (!finite(a[i - p])) bad--;
        else sum -= a[i - p];
      }
      if (i >= p - 1 && bad === 0) {
        seed = i;
        o[i] = sum / p;
        break;
      }
    }
    if (seed < 0) return o;
    let alpha = 2 / (p + 1);
    for (let i = seed + 1; i < a.length; i++) {
      if (!finite(a[i])) break;
      o[i] = o[i - 1] + alpha * (a[i] - o[i - 1]);
    }
    return o;
  }
  function wma(a, p) {
    let o = N(a),
      den = (p * (p + 1)) / 2;
    for (let i = p - 1; i < a.length; i++) {
      let s = 0,
        ok = true;
      for (let j = 0; j < p; j++) {
        let x = a[i - p + 1 + j];
        if (!finite(x)) {
          ok = false;
          break;
        }
        s += (j + 1) * x;
      }
      if (ok) o[i] = s / den;
    }
    return o;
  }
  function calc(candles, id, cfg = {}) {
    if (!byId[id])
      return (
        base?.calculateSignals?.(candles, id, cfg) || {
          enter: [],
          exit: [],
          bullish: [],
          warmup: Number.MAX_SAFE_INTEGER,
        }
      );
    let n = Array.isArray(candles) ? candles.length : 0,
      enter = Array(n).fill(false),
      exit = Array(n).fill(false),
      bullish = Array(n).fill(false),
      out = { enter, exit, bullish, warmup: requiredWarmup(id, cfg) };
    if (!byId[id].supported || !validateConfig(id, cfg).valid) return out;
    let c = candles.map((x) => (valid(x) ? x : null)),
      cl = c.map((x) => x?.close ?? NaN),
      h = c.map((x) => x?.high ?? NaN),
      l = c.map((x) => x?.low ?? NaN),
      v = c.map((x) => x?.volume ?? NaN),
      d = { ...getDefaultConfig(id), ...cfg },
      line = N(cl),
      fast = N(cl),
      slow = N(cl);
    const threshold = (a, lo, hi, mid) => {
      for (let i = 1; i < n; i++) {
        bullish[i] = finite(a[i]) && a[i] > mid;
        enter[i] = crossUp(a[i - 1], lo, a[i], lo);
        exit[i] = crossDown(a[i - 1], hi, a[i], hi);
      }
      return out;
    };
    if (id === 's-fibonacci-retracement') {
      let hi = N(cl),
        lo = N(cl),
        levels = { 0.382: N(cl), 0.5: N(cl), 0.618: N(cl) };
      for (let i = d.lookback; i < n; i++) {
        let H = -Infinity,
          L = Infinity,
          ok = true;
        for (let j = i - d.lookback; j < i; j++) {
          if (!finite(h[j]) || !finite(l[j])) {
            ok = false;
            break;
          }
          H = Math.max(H, h[j]);
          L = Math.min(L, l[j]);
        }
        if (ok) {
          hi[i] = H;
          lo[i] = L;
          for (let r of [0.382, 0.5, 0.618]) levels[r][i] = H - (H - L) * r;
          let z = levels[0.618][i];
          bullish[i] = cl[i] > z;
          if (i) {
            enter[i] = finite(cl[i - 1]) && cl[i - 1] <= z && cl[i] > z;
            exit[i] = finite(cl[i - 1]) && cl[i - 1] >= z && cl[i] < z;
          }
        }
      }
      return { ...out, levels, fibonacci: levels, swingHigh: hi, swingLow: lo };
    }
    if (id === 's-pivot-points') {
      let weekly = d.period === 'weekly',
        sessionKey = (t) => {
          let dt = new Date(t),
            day = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate());
          return weekly ? day - ((dt.getUTCDay() + 6) % 7) * 86400000 : day;
        },
        groups = new Map();
      for (let i = 0; i < n; i++)
        if (c[i]) {
          let k = sessionKey(c[i].time);
          if (!groups.has(k)) groups.set(k, []);
          groups.get(k).push(i);
        }
      let keys = [...groups.keys()].sort((a, b) => a - b),
        piv = N(cl);
      for (let ki = 1; ki < keys.length; ki++) {
        let prev = groups.get(keys[ki - 1]),
          cur = groups.get(keys[ki]),
          H = -Infinity,
          L = Infinity;
        for (let j of prev) {
          H = Math.max(H, h[j]);
          L = Math.min(L, l[j]);
        }
        let pp = (H + L + cl[prev[prev.length - 1]]) / 3;
        for (let i of cur) {
          piv[i] = pp;
          bullish[i] = cl[i] > pp;
          if (i) {
            enter[i] = finite(cl[i - 1]) && cl[i - 1] <= pp && cl[i] > pp;
            exit[i] = finite(cl[i - 1]) && cl[i - 1] >= pp && cl[i] < pp;
          }
        }
      }
      return { ...out, pivot: piv };
    }
    if (id === 'd-200-week-ma' || id === 'd-bull-market-support-band') {
      // A complete UTC week is admitted only after a candle from a later week exists; apply prior fully closed-week averages to current week.
      let weeks = new Map();
      for (let i = 0; i < n; i++)
        if (c[i]) {
          let t = new Date(c[i].time),
            k =
              Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate()) -
              ((t.getUTCDay() + 6) % 7) * 86400000;
          if (!weeks.has(k)) weeks.set(k, []);
          weeks.get(k).push(i);
        }
      let keys = [...weeks.keys()].sort((a, b) => a - b),
        wc = [];
      for (let k of keys) {
        let ix = weeks.get(k);
        wc.push({ key: k, last: ix[ix.length - 1], close: cl[ix[ix.length - 1]] });
      }
      let wk = wc.map((x) => x.close),
        ss = sma(wk, 200),
        s20 = sma(wk, 20),
        e21 = ema(wk, 21),
        meta = false;
      for (let z = 1; z < wc.length; z++) {
        let val = id === 'd-200-week-ma' ? ss[z - 1] : s20[z - 1],
          ev = id === 'd-bull-market-support-band' ? e21[z - 1] : NaN;
        let indices = weeks.get(wc[z].key);
        for (let i of indices) {
          if (finite(val)) fast[i] = val;
          if (finite(ev)) slow[i] = ev;
        }
      }
      for (let i = 1; i < n; i++)
        if (finite(fast[i])) {
          if (id === 'd-200-week-ma') line[i] = fast[i];
          else {
            bullish[i] = cl[i] > Math.min(fast[i], slow[i]);
          }
        }
      if (id === 'd-200-week-ma') return signalsLine(line, true);
      for (let i = 1; i < n; i++) {
        bullish[i] = finite(fast[i], slow[i]) && cl[i] > Math.min(fast[i], slow[i]);
        enter[i] =
          finite(fast[i], slow[i]) &&
          cl[i] > fast[i] &&
          cl[i] > slow[i] &&
          !(cl[i - 1] > fast[i - 1] && cl[i - 1] > slow[i - 1]);
        exit[i] =
          finite(fast[i], slow[i]) &&
          cl[i] < fast[i] &&
          cl[i] < slow[i] &&
          !(cl[i - 1] < fast[i - 1] && cl[i - 1] < slow[i - 1]);
      }
      return {
        ...out,
        weeklySMA20: fast,
        weeklyEMA21: slow,
        dataRequirement:
          'UTC weekly candles; only completed weeks are used, with values becoming available in the following week.',
        reason:
          wc.length < (id === 'd-200-week-ma' ? 201 : 22)
            ? 'Insufficient confirmed completed UTC weeks for weekly moving average.'
            : undefined,
      };
    }
    if (id === 's-mfi' || id === 's-cci' || id === 's-williams-r' || id === 's-roc') {
      let p = d.period,
        a = N(cl);
      if (id === 's-roc') {
        for (let i = p; i < n; i++)
          if (finite(cl[i], cl[i - p]) && cl[i - p] !== 0) a[i] = 100 * (cl[i] / cl[i - p] - 1);
        return threshold(a, 0, 0, 0);
      }
      if (id === 's-williams-r') {
        for (let i = p - 1; i < n; i++) {
          let H = -Infinity,
            L = Infinity,
            ok = true;
          for (let j = i - p + 1; j <= i; j++) {
            if (!finite(h[j], l[j])) {
              ok = false;
              break;
            }
            H = Math.max(H, h[j]);
            L = Math.min(L, l[j]);
          }
          if (ok && H > L) a[i] = (-100 * (H - cl[i])) / (H - L);
        }
        return threshold(a, -80, -20, -50);
      }
      if (id === 's-cci') {
        let tp = c.map((x) => (x ? (x.high + x.low + x.close) / 3 : NaN)),
          m = sma(tp, p);
        for (let i = p - 1; i < n; i++)
          if (finite(m[i])) {
            let md = 0,
              ok = true;
            for (let j = i - p + 1; j <= i; j++) {
              if (!finite(tp[j])) {
                ok = false;
                break;
              }
              md += Math.abs(tp[j] - m[i]);
            }
            md /= p;
            if (ok && md) a[i] = (tp[i] - m[i]) / (0.015 * md);
          }
        return threshold(a, -100, 100, 0);
      }
      for (let i = p; i < n; i++) {
        let pos = 0,
          neg = 0,
          ok = true;
        for (let j = i - p + 1; j <= i; j++) {
          if (!finite(h[j], l[j], cl[j], v[j], h[j - 1], l[j - 1], cl[j - 1])) {
            ok = false;
            break;
          }
          let tp = (h[j] + l[j] + cl[j]) / 3,
            pt = (h[j - 1] + l[j - 1] + cl[j - 1]) / 3,
            mf = tp * v[j];
          if (tp > pt) pos += mf;
          else if (tp < pt) neg += mf;
        }
        if (ok && pos + neg) a[i] = (100 * pos) / (pos + neg);
      }
      return threshold(a, 20, 80, 50);
    }
    if (id === 's-aroon') {
      let p = d.period;
      for (let i = p - 1; i < n; i++) {
        let H = -Infinity,
          L = Infinity,
          hi = -1,
          li = -1,
          ok = true;
        for (let j = i - p + 1; j <= i; j++) {
          if (!finite(h[j], l[j])) {
            ok = false;
            break;
          }
          if (h[j] >= H) {
            H = h[j];
            hi = j;
          }
          if (l[j] <= L) {
            L = l[j];
            li = j;
          }
        }
        if (ok) {
          fast[i] = (100 * (hi - (i - p + 1) + 1)) / p;
          slow[i] = (100 * (li - (i - p + 1) + 1)) / p;
          if (i) {
            bullish[i] = fast[i] > slow[i];
            enter[i] = crossUp(fast[i - 1], slow[i - 1], fast[i], slow[i]) && fast[i] > 70;
            exit[i] = crossDown(fast[i - 1], slow[i - 1], fast[i], slow[i]) && slow[i] > 70;
          }
        }
      }
      return out;
    }
    if (id === 's-squeeze-momentum') {
      let p = d.period,
        m = sma(cl, p);
      for (let i = p - 1; i < n; i++) {
        let H = -Infinity,
          L = Infinity,
          sd = 0,
          ok = finite(m[i]);
        for (let j = i - p + 1; j <= i; j++) {
          if (!finite(h[j], l[j], cl[j])) {
            ok = false;
            break;
          }
          H = Math.max(H, h[j]);
          L = Math.min(L, l[j]);
          sd += (cl[j] - m[i]) ** 2;
        }
        if (ok) {
          let center = ((H + L) / 2 + m[i]) / 2;
          line[i] = cl[i] - center;
        }
      }
      return threshold(line, 0, 0, 0);
    }
    if (id.startsWith('s-') && trendSpecs.some((item) => item[0] === id.slice(2)))
      return trend(c, cl, h, l, v, `d-${id.slice(2)}`, d, out);
    if (id.startsWith('d-')) return trend(c, cl, h, l, v, id, d, out);
    return out;
    function signalsLine(a, isWeekly = false) {
      for (let i = 1; i < n; i++) {
        bullish[i] = finite(a[i], cl[i]) && cl[i] > a[i];
        enter[i] =
          finite(a[i], a[i - 1], cl[i], cl[i - 1]) && cl[i - 1] <= a[i - 1] && cl[i] > a[i];
        exit[i] = finite(a[i], a[i - 1], cl[i], cl[i - 1]) && cl[i - 1] >= a[i - 1] && cl[i] < a[i];
      }
      return {
        ...out,
        line: a,
        dataRequirement: isWeekly
          ? 'UTC weekly data; prior fully completed weeks only.'
          : undefined,
        reason: isWeekly ? 'Insufficient completed weekly candles.' : undefined,
      };
    }
  }
  function trend(c, cl, h, l, v, id, d, o) {
    let enter = o.enter,
      exit = o.exit,
      bullish = o.bullish;
    const n = cl.length;
    let spec = trendSpecs.find((x) => 'd-' + x[0] === id),
      type = spec?.[2],
      p = Array.isArray(spec?.[3]) ? spec[3][0] : spec?.[3],
      line = N(cl),
      fast = N(cl),
      slow = N(cl);
    if (!spec) return o;
    if (type === 'core') {
      const core = base?.calculateSignals?.(c, spec[3], d);
      return core ? { ...core, warmup: o.warmup } : o;
    }
    const tr = cl.map((close, i) => {
      if (!finite(h[i], l[i])) return NaN;
      if (i === 0) return h[i] - l[i];
      if (!finite(cl[i - 1])) return NaN;
      return Math.max(h[i] - l[i], Math.abs(h[i] - cl[i - 1]), Math.abs(l[i] - cl[i - 1]));
    });
    const rma = (values, period) => {
      const result = N(values);
      let count = 0,
        sum = 0;
      for (let i = 0; i < values.length; i++) {
        if (!finite(values[i])) {
          count = 0;
          sum = 0;
          continue;
        }
        if (count < period) {
          sum += values[i];
          count++;
          if (count === period) result[i] = sum / period;
        } else result[i] = (result[i - 1] * (period - 1) + values[i]) / period;
      }
      return result;
    };
    const rolling = (values, period, mode) => {
      const result = N(values);
      for (let i = period - 1; i < values.length; i++) {
        const window = values.slice(i - period + 1, i + 1);
        if (window.every(finite))
          result[i] = mode === 'max' ? Math.max(...window) : Math.min(...window);
      }
      return result;
    };
    const stateFrom = (condition, valueLines = {}) => {
      for (let i = 1; i < n; i++) {
        const now = condition(i),
          before = condition(i - 1);
        bullish[i] = now === true;
        enter[i] = now === true && before !== true;
        exit[i] = now !== true && before === true;
      }
      return { ...o, ...valueLines };
    };
    if (type === 'vortex') {
      const period = Number(d.period) || 14,
        plus = N(cl),
        minus = N(cl),
        trSum = N(cl);
      for (let i = period; i < n; i++) {
        let up = 0,
          down = 0,
          total = 0,
          validWindow = true;
        for (let j = i - period + 1; j <= i; j++) {
          if (!finite(h[j], l[j], h[j - 1], l[j - 1], tr[j])) {
            validWindow = false;
            break;
          }
          up += Math.abs(h[j] - l[j - 1]);
          down += Math.abs(l[j] - h[j - 1]);
          total += tr[j];
        }
        if (validWindow && total > 0) {
          plus[i] = up / total;
          minus[i] = down / total;
          trSum[i] = total;
        }
      }
      for (let i = 1; i < n; i++) {
        bullish[i] = finite(plus[i], minus[i]) && plus[i] > minus[i];
        enter[i] = crossUp(plus[i - 1], minus[i - 1], plus[i], minus[i]);
        exit[i] = crossDown(plus[i - 1], minus[i - 1], plus[i], minus[i]);
      }
      return { ...o, plus, minus, line: plus, trueRangeSum: trSum };
    }
    if (type === 'choppiness') {
      const period = Number(d.period) || 14,
        trSum = N(cl),
        high = rolling(h, period, 'max'),
        low = rolling(l, period, 'min'),
        ma = sma(cl, 20);
      for (let i = period - 1; i < n; i++) {
        let sum = 0,
          ok = true;
        for (let j = i - period + 1; j <= i; j++) {
          if (!finite(tr[j])) {
            ok = false;
            break;
          }
          sum += tr[j];
        }
        if (ok) trSum[i] = sum;
        if (ok && finite(high[i], low[i]) && high[i] > low[i] && sum > 0)
          line[i] = (100 * Math.log10(sum / (high[i] - low[i]))) / Math.log10(period);
      }
      const chop = line;
      return stateFrom((i) => finite(chop[i], ma[i], cl[i]) && chop[i] < 38.2 && cl[i] > ma[i], {
        line: chop,
        choppiness: chop,
        trueRangeSum: trSum,
        sma20: ma,
      });
    }
    if (type === 'chandelier') {
      const period = Number(d.period) || 22,
        atr = rma(tr, period),
        high = rolling(h, period, 'max'),
        low = rolling(l, period, 'min'),
        multiplier = Number(d.multiplier) || 3,
        stop = N(cl);
      for (let i = 0; i < n; i++)
        if (finite(high[i], atr[i])) stop[i] = high[i] - multiplier * atr[i];
      for (let i = 1; i < n; i++) {
        bullish[i] = finite(cl[i], stop[i]) && cl[i] > stop[i];
        enter[i] =
          finite(cl[i - 1], stop[i - 1], cl[i], stop[i]) &&
          cl[i - 1] <= stop[i - 1] &&
          cl[i] > stop[i];
        exit[i] =
          finite(cl[i - 1], stop[i - 1], cl[i], stop[i]) &&
          cl[i - 1] >= stop[i - 1] &&
          cl[i] < stop[i];
      }
      return {
        ...o,
        line: stop,
        longStop: stop,
        shortStop: low.map((x, i) => (finite(x, atr[i]) ? x + multiplier * atr[i] : NaN)),
        atr,
      };
    }
    if (type === 'chande-kroll') {
      const atrPeriod = Number(d['atr-period']) || 10,
        stopPeriod = Number(d['stop-period']) || 9,
        multiplier = Number(d['atr-multiplier']) || 1,
        atr = rma(tr, atrPeriod),
        highest = rolling(h, atrPeriod, 'max'),
        lowest = rolling(l, atrPeriod, 'min'),
        rawLong = highest.map((x, i) => (finite(x, atr[i]) ? x - multiplier * atr[i] : NaN)),
        rawShort = lowest.map((x, i) => (finite(x, atr[i]) ? x + multiplier * atr[i] : NaN)),
        longStop = rolling(rawLong, stopPeriod, 'max'),
        shortStop = rolling(rawShort, stopPeriod, 'min');
      for (let i = 1; i < n; i++) {
        bullish[i] = finite(cl[i], longStop[i]) && cl[i] > longStop[i];
        enter[i] =
          finite(cl[i - 1], longStop[i - 1], cl[i], longStop[i]) &&
          cl[i - 1] <= longStop[i - 1] &&
          cl[i] > longStop[i];
        exit[i] =
          finite(cl[i - 1], longStop[i - 1], cl[i], longStop[i]) &&
          cl[i - 1] >= longStop[i - 1] &&
          cl[i] < longStop[i];
      }
      return { ...o, line: longStop, longStop, shortStop, atr };
    }
    if (type === 'ut-bot') {
      const period = Number(d['atr-period']) || 10,
        key = Number(d['key-value']) || 1.5,
        atr = rma(tr, period),
        stop = N(cl);
      for (let i = 0; i < n; i++) {
        if (!finite(atr[i], cl[i])) continue;
        if (i === 0 || !finite(stop[i - 1], cl[i - 1])) {
          stop[i] = cl[i] - key * atr[i];
          continue;
        }
        const loss = key * atr[i],
          previous = stop[i - 1];
        if (cl[i] > previous && cl[i - 1] > previous) stop[i] = Math.max(previous, cl[i] - loss);
        else if (cl[i] < previous && cl[i - 1] < previous)
          stop[i] = Math.min(previous, cl[i] + loss);
        else stop[i] = cl[i] > previous ? cl[i] - loss : cl[i] + loss;
      }
      for (let i = 1; i < n; i++) {
        bullish[i] = finite(cl[i], stop[i]) && cl[i] > stop[i];
        enter[i] =
          finite(cl[i - 1], stop[i - 1], cl[i], stop[i]) &&
          cl[i - 1] <= stop[i - 1] &&
          cl[i] > stop[i];
        exit[i] =
          finite(cl[i - 1], stop[i - 1], cl[i], stop[i]) &&
          cl[i - 1] >= stop[i - 1] &&
          cl[i] < stop[i];
      }
      return { ...o, line: stop, trailingStop: stop, atr };
    }
    if (type === 'alligator') {
      const median = c.map((x) => (x ? (x.high + x.low) / 2 : NaN)),
        smma = (values, period) => {
          const result = N(values);
          for (let i = period - 1; i < values.length; i++) {
            if (i === period - 1) {
              const window = values.slice(0, period);
              if (window.every(finite)) result[i] = window.reduce((a, b) => a + b, 0) / period;
            } else if (finite(result[i - 1], values[i]))
              result[i] = (result[i - 1] * (period - 1) + values[i]) / period;
          }
          return result;
        },
        jaw = smma(median, Number(d['jaw-period']) || 13),
        teeth = smma(median, Number(d['teeth-period']) || 8),
        lips = smma(median, Number(d['lips-period']) || 5);
      for (let i = 1; i < n; i++) {
        bullish[i] = finite(jaw[i], teeth[i], lips[i]) && lips[i] > teeth[i] && teeth[i] > jaw[i];
        enter[i] =
          bullish[i] &&
          !(
            finite(jaw[i - 1], teeth[i - 1], lips[i - 1]) &&
            lips[i - 1] > teeth[i - 1] &&
            teeth[i - 1] > jaw[i - 1]
          );
        exit[i] =
          finite(jaw[i], teeth[i], lips[i]) &&
          !(lips[i] > teeth[i] && teeth[i] > jaw[i]) &&
          finite(jaw[i - 1], teeth[i - 1], lips[i - 1]) &&
          lips[i - 1] > teeth[i - 1] &&
          teeth[i - 1] > jaw[i - 1];
      }
      return {
        ...o,
        line: lips,
        jaw,
        teeth,
        lips,
        plotShift: { jaw: 8, teeth: 5, lips: 3 },
        dataRequirement:
          'Signal memakai garis SMMA raw; display shift hanya visualisasi dan tidak digunakan.',
      };
    }
    if (type === 'stc') {
      const fastEma = ema(cl, Number(d['fast-period']) || 23),
        slowEma = ema(cl, Number(d['slow-period']) || 50),
        cycle = Number(d['cycle-period']) || 10,
        thresholdValue = Number(d.threshold) || 25,
        macd = cl.map((_, i) => (finite(fastEma[i], slowEma[i]) ? fastEma[i] - slowEma[i] : NaN)),
        stochastic = (values, period) => {
          const outValues = N(values);
          for (let i = period - 1; i < values.length; i++) {
            const w = values.slice(i - period + 1, i + 1);
            if (!w.every(finite)) continue;
            const lo = Math.min(...w),
              hi = Math.max(...w);
            outValues[i] = hi === lo ? 0 : (100 * (values[i] - lo)) / (hi - lo);
          }
          return outValues;
        },
        smoothHalf = (values) => {
          const outValues = N(values);
          for (let i = 0; i < values.length; i++)
            if (finite(values[i]))
              outValues[i] = finite(outValues[i - 1])
                ? outValues[i - 1] * 0.5 + values[i] * 0.5
                : values[i];
          return outValues;
        },
        first = smoothHalf(stochastic(macd, cycle)),
        second = smoothHalf(stochastic(first, cycle));
      line = second;
      return stateFrom((i) => finite(line[i]) && line[i] > thresholdValue, {
        line,
        stc: line,
        macd,
      });
    }
    if (type === 'elder-impulse') {
      const emaLine = ema(cl, Number(d['ema-period']) || 13),
        fastEma = ema(cl, Number(d['macd-fast']) || 12),
        slowEma = ema(cl, Number(d['macd-slow']) || 26),
        macd = cl.map((_, i) => (finite(fastEma[i], slowEma[i]) ? fastEma[i] - slowEma[i] : NaN)),
        signal = ema(macd, Number(d['macd-signal']) || 9),
        hist = macd.map((x, i) => (finite(x, signal[i]) ? x - signal[i] : NaN));
      for (let i = 1; i < n; i++) {
        const rise =
            finite(emaLine[i], emaLine[i - 1], hist[i], hist[i - 1]) &&
            emaLine[i] > emaLine[i - 1] &&
            hist[i] > hist[i - 1],
          fall =
            finite(emaLine[i], emaLine[i - 1], hist[i], hist[i - 1]) &&
            emaLine[i] < emaLine[i - 1] &&
            hist[i] < hist[i - 1];
        bullish[i] = rise;
        enter[i] = rise && !bullish[i - 1];
        exit[i] = fall && bullish[i - 1];
      }
      return { ...o, line: hist, ema: emaLine, macdHistogram: hist };
    }
    if (type === 'heikin-ashi') {
      const haOpen = N(cl),
        haClose = N(cl),
        haHigh = N(cl),
        haLow = N(cl);
      for (let i = 0; i < n; i++) {
        if (!c[i]) continue;
        haClose[i] = (c[i].open + c[i].high + c[i].low + c[i].close) / 4;
        haOpen[i] =
          i === 0 || !finite(haOpen[i - 1], haClose[i - 1])
            ? (c[i].open + c[i].close) / 2
            : (haOpen[i - 1] + haClose[i - 1]) / 2;
        haHigh[i] = Math.max(c[i].high, haOpen[i], haClose[i]);
        haLow[i] = Math.min(c[i].low, haOpen[i], haClose[i]);
      }
      for (let i = 1; i < n; i++) {
        bullish[i] = finite(haOpen[i], haClose[i]) && haClose[i] > haOpen[i];
        enter[i] =
          bullish[i] && !(finite(haOpen[i - 1], haClose[i - 1]) && haClose[i - 1] > haOpen[i - 1]);
        exit[i] =
          finite(haOpen[i], haClose[i], haOpen[i - 1], haClose[i - 1]) &&
          haClose[i] <= haOpen[i] &&
          haClose[i - 1] > haOpen[i - 1];
      }
      return {
        ...o,
        line: haClose,
        haOpen,
        haHigh,
        haLow,
        haClose,
        fillPriceSource: 'raw OHLC only',
      };
    }
    if (type === 'efficiency-ratio') {
      const period = Number(d.period) || 10,
        thresholdValue = Number.isFinite(Number(d.threshold)) ? Number(d.threshold) : 0.3,
        er = N(cl);
      for (let i = period; i < n; i++) {
        let path = 0,
          validWindow = finite(cl[i], cl[i - period]);
        for (let j = i - period + 1; j <= i && validWindow; j++) {
          if (!finite(cl[j], cl[j - 1])) validWindow = false;
          else path += Math.abs(cl[j] - cl[j - 1]);
        }
        if (validWindow) er[i] = path === 0 ? 0 : Math.abs(cl[i] - cl[i - period]) / path;
      }
      for (let i = 1; i < n; i++) {
        bullish[i] =
          finite(er[i], cl[i], cl[i - period]) && er[i] >= thresholdValue && cl[i] > cl[i - period];
        enter[i] = bullish[i] && !bullish[i - 1];
        exit[i] = !bullish[i] && bullish[i - 1];
      }
      return { ...o, line: er, efficiencyRatio: er };
    }
    if (type === 'aroon') {
      const period = Number(d.period) || 14,
        up = N(cl),
        down = N(cl);
      for (let i = period - 1; i < n; i++) {
        let high = -Infinity,
          low = Infinity,
          highIndex = -1,
          lowIndex = -1,
          ok = true;
        for (let j = i - period + 1; j <= i; j++) {
          if (!finite(h[j], l[j])) {
            ok = false;
            break;
          }
          if (h[j] >= high) {
            high = h[j];
            highIndex = j;
          }
          if (l[j] <= low) {
            low = l[j];
            lowIndex = j;
          }
        }
        if (ok) {
          up[i] = (100 * (period - (i - highIndex))) / period;
          down[i] = (100 * (period - (i - lowIndex))) / period;
        }
      }
      for (let i = 1; i < n; i++) {
        bullish[i] = finite(up[i], down[i]) && up[i] > down[i];
        enter[i] = crossUp(up[i - 1], down[i - 1], up[i], down[i]);
        exit[i] = crossDown(up[i - 1], down[i - 1], up[i], down[i]);
      }
      return { ...o, line: up, aroonUp: up, aroonDown: down };
    }
    if (type === 'sma' || type === 'ema') line = (type === 'sma' ? sma : ema)(cl, p);
    else if (type === 'cross-sma' || type === 'cross-ema') {
      let fn = type === 'cross-sma' ? sma : ema;
      fast = fn(cl, spec[3][0]);
      slow = fn(cl, spec[3][1]);
    } else if (type === 'vwma') {
      for (let i = p - 1; i < cl.length; i++) {
        let a = 0,
          b = 0,
          ok = true;
        for (let j = i - p + 1; j <= i; j++) {
          if (!finite(cl[j], v[j])) {
            ok = false;
            break;
          }
          a += cl[j] * v[j];
          b += v[j];
        }
        if (ok && b > 0) line[i] = a / b;
      }
    } else if (type === 'gmma') {
      let f = [3, 5, 8, 10, 12, 15].map((x) => ema(cl, x)),
        s = [30, 35, 40, 45, 50, 60].map((x) => ema(cl, x));
      for (let i = 0; i < cl.length; i++)
        if (f.every((x) => finite(x[i])) && s.every((x) => finite(x[i]))) {
          fast[i] = Math.min(...f.map((x) => x[i]));
          slow[i] = Math.max(...s.map((x) => x[i]));
        }
    } else if (type === 'hma') {
      let q = Math.floor(p / 2),
        r = Math.floor(Math.sqrt(p)),
        a = wma(cl, q),
        b = wma(cl, p),
        z = cl.map((_, i) => (finite(a[i], b[i]) ? 2 * a[i] - b[i] : NaN));
      line = wma(z, r);
    } else if (type === 'dema' || type === 'tema') {
      let e1 = ema(cl, p),
        e2 = ema(e1, p),
        e3 = ema(e2, p);
      for (let i = 0; i < cl.length; i++)
        if (finite(e1[i], e2[i]))
          line[i] =
            type === 'dema'
              ? 2 * e1[i] - e2[i]
              : finite(e3[i])
                ? 3 * e1[i] - 3 * e2[i] + e3[i]
                : NaN;
    } else if (type === 'kama') {
      let n = p,
        fastSC = 2 / (2 + 1),
        slowSC = 2 / (30 + 1);
      for (let i = n; i < cl.length; i++) {
        let change = Math.abs(cl[i] - cl[i - n]),
          vol = 0,
          ok = finite(cl[i]);
        for (let j = i - n + 1; j <= i; j++) {
          if (!finite(cl[j], cl[j - 1])) {
            ok = false;
            break;
          }
          vol += Math.abs(cl[j] - cl[j - 1]);
        }
        if (ok) {
          let er = vol ? change / vol : 0,
            sc = (er * (fastSC - slowSC) + slowSC) ** 2;
          line[i] = finite(line[i - 1])
            ? line[i - 1] + sc * (cl[i] - line[i - 1])
            : sma(cl.slice(0, i + 1), n)[i];
        }
      }
    } else if (type === 'alma') {
      let n = 9,
        off = 0.85,
        sigma = 6,
        m = off * (n - 1),
        s = n / sigma,
        weights = Array.from({ length: n }, (_, j) => Math.exp(-((j - m) ** 2) / (2 * s * s))),
        den = weights.reduce((a, b) => a + b, 0);
      for (let i = n - 1; i < cl.length; i++) {
        let z = 0,
          ok = true;
        for (let j = 0; j < n; j++) {
          if (!finite(cl[i - n + 1 + j])) {
            ok = false;
            break;
          }
          z += cl[i - n + 1 + j] * weights[j];
        }
        if (ok) line[i] = z / den;
      }
    } else if (type === 'zlema') {
      let lag = Math.floor((p - 1) / 2),
        z = cl.map((x, i) => (finite(x, cl[i - lag]) ? 2 * x - cl[i - lag] : NaN));
      line = ema(z, p);
    } else if (type === 'mcginley') {
      for (let i = 0; i < cl.length; i++) {
        if (!finite(cl[i])) continue;
        if (i === 0) continue;
        if (finite(line[i - 1]) && line[i - 1] !== 0)
          line[i] = line[i - 1] + (cl[i] - line[i - 1]) / (p * (cl[i] / line[i - 1]) ** 4);
        else if (finite(cl[i - 1])) line[i] = cl[i - 1];
      }
    } else if (type === 'lrc') {
      let per = p || 100,
        dev = d.deviations || 2,
        upper = N(cl),
        lower = N(cl);
      for (let i = per - 1; i < cl.length; i++) {
        let sy = 0,
          sxy = 0,
          ok = true;
        for (let j = 0; j < per; j++) {
          let y = cl[i - per + 1 + j];
          if (!finite(y)) {
            ok = false;
            break;
          }
          sy += y;
          sxy += j * y;
        }
        if (!ok) continue;
        let xb = (per - 1) / 2,
          yb = sy / per,
          den = (per * (per * per - 1)) / 12,
          slope = (sxy - per * xb * yb) / den,
          intercept = yb - slope * xb,
          ss = 0;
        for (let j = 0; j < per; j++) {
          let e = cl[i - per + 1 + j] - (intercept + slope * j);
          ss += e * e;
        }
        let mid = intercept + slope * (per - 1),
          sd = Math.sqrt(ss / per);
        line[i] = mid;
        upper[i] = mid + dev * sd;
        lower[i] = mid - dev * sd;
      }
      for (let i = 1; i < cl.length; i++) {
        bullish[i] = finite(upper[i]) && cl[i] > line[i];
        enter[i] = finite(upper[i], cl[i], cl[i - 1]) && cl[i - 1] <= upper[i] && cl[i] > upper[i];
        exit[i] = finite(line[i], cl[i]) && cl[i] < line[i];
      }
      return {
        ...o,
        center: line,
        mid: line,
        upper,
        lower,
        residualStd: line.map((x, i) => (finite(x, upper[i]) ? (upper[i] - x) / dev : NaN)),
        channel: { center: line, upper, lower },
        signalRule: 'Enter close breaks above upper; exit close falls below center.',
      };
    } else return o;
    for (let i = 1; i < cl.length; i++) {
      if (finite(line[i])) {
        bullish[i] = cl[i] > line[i];
        enter[i] =
          finite(line[i - 1], cl[i], cl[i - 1]) && cl[i - 1] <= line[i - 1] && cl[i] > line[i];
        exit[i] =
          finite(line[i - 1], cl[i], cl[i - 1]) && cl[i - 1] >= line[i - 1] && cl[i] < line[i];
      } else if (finite(fast[i], slow[i])) {
        bullish[i] = fast[i] > slow[i] && cl[i] > slow[i];
        enter[i] = crossUp(fast[i - 1], slow[i - 1], fast[i], slow[i]);
        exit[i] = crossDown(fast[i - 1], slow[i - 1], fast[i], slow[i]);
      }
    }
    return { ...o, line, fast, slow };
  }
  return {
    ...(base || {}),
    definitions: (base?.definitions || []).concat(singleDefinitions),
    singleDefinitions,
    doubleDefinitions,
    getDefinition,
    getDefaultConfig,
    validateConfig,
    requiredWarmup,
    calculateSignals: calc,
  };
});
