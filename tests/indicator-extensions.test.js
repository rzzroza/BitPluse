'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const extend = require('../src/indicator-extensions.js');
const base = require('../src/indicator-core.js');
const api = extend(base);
function bars(n = 350) {
  return Array.from({ length: n }, (_, i) => {
    let close = 100 + i * 0.04 + Math.sin(i / 5) * 3;
    return {
      time: Date.UTC(2024, 0, 1) + i * 86400000,
      open: close - 0.2,
      high: close + 1,
      low: close - 1,
      close,
      volume: 100 + (i % 11),
    };
  });
}
test('catalog contains 19 extension Singles and 38 Doubles without replacing prior API', () => {
  assert.equal(api.singleDefinitions.length, 19);
  assert.equal(api.doubleDefinitions.length, 38);
  assert.equal(api.getDefinition('ema'), base.getDefinition('ema'));
  assert.equal(api.singleDefinitions.filter((x) => !x.supported).length, 1);
});
test('supported indicator contracts, warmup, and array lengths', () => {
  for (const def of [...api.singleDefinitions, ...api.doubleDefinitions]) {
    let cfg = api.getDefaultConfig(def.id);
    assert.equal(api.validateConfig(def.id, cfg).valid, def.supported, def.id);
    assert.ok(api.requiredWarmup(def.id, cfg) > 0);
    let s = api.calculateSignals(bars(), def.id, cfg);
    for (const key of ['enter', 'exit', 'bullish'])
      assert.equal(s[key].length, 350, `${def.id} ${key}`);
    assert.equal(s.warmup, api.requiredWarmup(def.id, cfg));
  }
});
test('MFI, CCI, Williams %R, and ROC use explicit manual values', () => {
  let c = Array.from({ length: 25 }, (_, i) => ({
    time: i,
    open: 10,
    high: 11,
    low: 9,
    close: 10,
    volume: 10,
  }));
  let m = api.calculateSignals(c, 's-mfi', { period: 2 });
  assert.equal(m.bullish[2], false);
  assert.ok(!m.enter.some(Boolean));
  let flat = c.map((x) => ({ ...x }));
  let cci = api.calculateSignals(flat, 's-cci', { period: 2 });
  assert.equal(cci.enter.some(Boolean), false, 'zero mean deviation has no signal');
  let rising = c.map((x, i) => ({ ...x, open: 10 + i, high: 12 + i, low: 9, close: 11 + i }));
  let cfg = { period: 2 };
  let w = api.calculateSignals(rising, 's-williams-r', cfg);
  assert.equal(w.bullish[2], true);
  assert.equal(w.enter.some(Boolean), false);
  let roc = api.calculateSignals(rising, 's-roc', cfg);
  assert.equal(roc.bullish[2], true);
  assert.equal(roc.enter[2], false, 'crossover requires a prior finite ROC');
});
test('Fibonacci excludes current candle from swing; pivot uses prior completed UTC session', () => {
  const f = bars(24);
  f[23] = { ...f[23], open: 899.9, high: 1000, close: 900, low: 899 };
  let fib = api.calculateSignals(f, 's-fibonacci-retracement', { lookback: 20 });
  assert.equal(fib.bullish[23], true, 'current high does not contaminate prior swing level');
  const day = [];
  for (let d = 0; d < 3; d++)
    day.push({
      time: Date.UTC(2024, 0, 1 + d),
      open: 10,
      high: d === 0 ? 20 : 12,
      low: d === 0 ? 5 : 9,
      close: d === 0 ? 15 : 10,
      volume: 1,
    });
  let pivot = api.calculateSignals(day, 's-pivot-points');
  assert.equal(pivot.bullish[1], false);
  assert.equal(pivot.warmup, 2);
});
test('unsupported metrics fail closed; funding indicator has been removed', () => {
  assert.equal(api.getDefinition('s-funding-rate-open-interest'), null);
  for (const id of ['s-mvrv-z-score']) {
    assert.equal(api.validateConfig(id, {}).valid, false);
    let s = api.calculateSignals(bars(20), id);
    assert.ok(!s.enter.some(Boolean) && !s.exit.some(Boolean) && !s.bullish.some(Boolean));
  }
});
test('prefix invariance for all added calculators', () => {
  const a = bars(260),
    b = bars(300);
  b.splice(0, 260, ...a);
  b[260] = { ...b[260], close: 99999, high: 100000 };
  for (const def of [...api.singleDefinitions, ...api.doubleDefinitions]) {
    const x = api.calculateSignals(a, def.id, api.getDefaultConfig(def.id)),
      y = api.calculateSignals(b, def.id, api.getDefaultConfig(def.id));
    for (const k of ['enter', 'exit', 'bullish'])
      assert.deepEqual(y[k].slice(0, a.length), x[k], `${def.id} ${k}`);
  }
});
test('warmup boundary and malformed/zero-denominator bars never create NaN signals', () => {
  const c = bars(1500);
  for (const d of [...api.singleDefinitions, ...api.doubleDefinitions]) {
    if (!d.supported) continue;
    let w = api.requiredWarmup(d.id, api.getDefaultConfig(d.id));
    let short = api.calculateSignals(
      c.slice(0, Math.max(0, w - 1)),
      d.id,
      api.getDefaultConfig(d.id),
    );
    assert.equal(short.enter.length, Math.max(0, w - 1));
  }
  const bad = bars(80);
  bad[40] = { time: 40, open: NaN, high: 0, low: 1, close: 0, volume: 0 };
  for (const d of [...api.singleDefinitions, ...api.doubleDefinitions]) {
    if (!d.supported) continue;
    let s = api.calculateSignals(bad, d.id, api.getDefaultConfig(d.id));
    assert.ok([...s.enter, ...s.exit, ...s.bullish].every((x) => typeof x === 'boolean'));
  }
});
test('hand-computed causal MA formulas expose numeric series', () => {
  const cs = Array.from({ length: 90 }, (_, i) => {
    let x = i + 1;
    return {
      time: Date.UTC(2020, 0, 1) + i * 86400000,
      open: x,
      high: x,
      low: x,
      close: x,
      volume: 1,
    };
  });
  const series = (id) => api.calculateSignals(cs, id).line;
  assert.equal(series('d-sma-20')[19], 10.5);
  assert.equal(series('d-ema-9')[8], 5);
  assert.equal(series('d-vwma-20')[19], 10.5);
  assert.equal(series('d-dema-21')[40], 41);
  assert.equal(series('d-tema-21')[60], 61);
  assert.equal(
    series('d-zlema-21')[30],
    31,
    'ZLEMA has a 10-bar lag-adjustment warm-up plus EMA seed',
  );
  assert.equal(
    series('d-mcginley-14')[1],
    1,
    'McGinley initializes from the prior close before recursive updates',
  );
  let h = api.calculateSignals(cs, 'd-hma-21').line;
  assert.ok(Number.isFinite(h[24]));
  let a = api.calculateSignals(cs, 'd-alma').line;
  assert.ok(Math.abs(a[8] - 7.442764782255829) < 1e-8);
  let k = api.calculateSignals(cs, 'd-kama').line;
  assert.ok(Number.isFinite(k[10]));
});
test('Fibonacci exposes all causal retracement arrays and pivot daily/weekly previous session', () => {
  let c = bars(30);
  let f = api.calculateSignals(c, 's-fibonacci-retracement', { lookback: 10 });
  for (let r of ['0.382', '0.5', '0.618']) assert.equal(f.levels[r].length, 30);
  let seq = [];
  for (let day = 0; day < 22; day++)
    seq.push({
      time: Date.UTC(2024, 0, 1 + day),
      open: 10,
      high: 30 + day,
      low: 5,
      close: 15 + day,
      volume: 1,
    });
  let p = api.calculateSignals(seq, 's-pivot-points', { period: 'weekly' });
  assert.ok(Number.isNaN(p.pivot[6]));
  assert.ok(Number.isFinite(p.pivot[7]));
  assert.ok(Number.isFinite(p.pivot[15]));
  assert.equal(api.validateConfig('s-pivot-points', { period: 'monthly' }).valid, false);
});
test('LRC channel uses rolling population residual deviation and weekly series does not leak current week', () => {
  let c = Array.from({ length: 220 }, (_, i) => {
    let x = 100 + i * 0.5 + (i % 2 ? 1 : -1);
    return {
      time: Date.UTC(2020, 0, 1) + i * 86400000,
      open: x,
      high: x + 1,
      low: x - 1,
      close: x,
      volume: 1,
    };
  });
  let r = api.calculateSignals(c, 'd-linear-regression-channel-100');
  assert.equal(r.center.length, c.length);
  assert.ok(r.upper[99] > r.center[99] && r.lower[99] < r.center[99]);
  assert.equal(r.signalRule, 'Enter close breaks above upper; exit close falls below center.');
  let w = api.calculateSignals(c, 'd-200-week-ma');
  assert.ok(w.reason);
  assert.ok(w.dataRequirement.includes('completed'));
  assert.ok(w.line.every(Number.isNaN));
});

test('weekly moving averages are prefix-invariant and never use an unfinished UTC week', () => {
  const c = bars(1800),
    id = 'd-bull-market-support-band';
  const full = api.calculateSignals(c, id);
  for (const end of [1400, 1500, 1799]) {
    const prefix = api.calculateSignals(c.slice(0, end), id);
    for (const k of ['weeklySMA20', 'weeklyEMA21', 'enter', 'exit', 'bullish'])
      assert.deepEqual(full[k].slice(0, end), prefix[k], `${k} prefix ${end}`);
  }
  const cut = c.slice(0, 1400),
    before = api.calculateSignals(cut, id);
  const future = c.slice(0, 1400);
  future.push({
    ...bars(1)[0],
    time: Date.UTC(2028, 0, 3),
    close: 1e6,
    open: 1e6,
    high: 1e6,
    low: 1e6,
  });
  const after = api.calculateSignals(future, id);
  assert.deepEqual(after.weeklySMA20.slice(0, cut.length), before.weeklySMA20);
  assert.deepEqual(after.weeklyEMA21.slice(0, cut.length), before.weeklyEMA21);
  const intraday = bars(100);
  intraday.forEach((x, i) => (x.time = Date.UTC(2024, 0, 1) + i * 3600000));
  const blocked = api.calculateSignals(intraday, 'd-200-week-ma');
  assert.ok(blocked.reason);
  assert.ok(blocked.line.every(Number.isNaN));
});

test('new trend formulas return causal numeric series and use explicit warm-up', () => {
  const c = Array.from({ length: 180 }, (_, i) => {
    const close = 100 + i;
    return {
      time: Date.UTC(2020, 0, 1) + i * 86400000,
      open: close,
      high: close + 1,
      low: close - 1,
      close,
      volume: 100,
    };
  });
  const get = (id) => api.calculateSignals(c, id, api.getDefaultConfig(id));
  const vortex = get('s-vortex');
  assert.equal(vortex.plus[14], 1.5);
  assert.equal(vortex.minus[14], 0.5);
  assert.ok(Number.isFinite(get('s-choppiness').choppiness[13]));
  assert.ok(Number.isFinite(get('s-chandelier').longStop[21]));
  assert.ok(Number.isFinite(get('s-chande-kroll').longStop[18]));
  assert.ok(Number.isFinite(get('s-ut-bot').trailingStop[9]));
  assert.ok(Number.isFinite(get('s-alligator').jaw[12]));
  assert.ok(Number.isFinite(get('s-stc').stc[70]));
  assert.ok(Number.isFinite(get('s-elder-impulse').macdHistogram[35]));
  const ha = get('s-heikin-ashi');
  assert.equal(ha.haClose[0], (c[0].open + c[0].high + c[0].low + c[0].close) / 4);
  assert.equal(ha.haOpen[0], (c[0].open + c[0].close) / 2);
  assert.equal(get('s-efficiency-ratio').efficiencyRatio[10], 1);
  assert.ok(Number.isFinite(get('d-aroon').aroonUp[13]));
});

test('new trend indicators expose one implementation for Single and Double and ignore future suffix', () => {
  const input = bars(260),
    future = bars(300);
  future.splice(0, input.length, ...input);
  future[260] = { ...future[260], high: 1e9, close: 1e9 };
  for (const name of [
    'vortex',
    'choppiness',
    'chandelier',
    'chande-kroll',
    'ut-bot',
    'alligator',
    'stc',
    'elder-impulse',
    'heikin-ashi',
    'efficiency-ratio',
  ]) {
    const singleId = `s-${name}`,
      doubleId = `d-${name}`,
      config = api.getDefaultConfig(singleId),
      single = api.calculateSignals(input, singleId, config),
      double = api.calculateSignals(input, doubleId, api.getDefaultConfig(doubleId)),
      extended = api.calculateSignals(future, singleId, config);
    assert.deepEqual(single.bullish, double.bullish, `${name} Single/Double parity`);
    for (const key of ['enter', 'exit', 'bullish'])
      assert.deepEqual(extended[key].slice(0, input.length), single[key], `${name} ${key} prefix`);
  }
});
