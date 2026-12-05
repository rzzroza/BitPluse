'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const apiPath = require.resolve('../api/ai-backtest');
function freshApi() {
  delete require.cache[apiPath];
  return require(apiPath);
}
function makeSnapshot(overrides = {}) {
  return {
    schemaVersion: 1,
    status: 'running',
    updatedAt: '2026-12-03T07:00:00.000Z',
    coverage: {
      symbol: 'BTCUSDT',
      interval: '1d',
      historyYears: 5.2,
      candles: 1900,
      complete: true,
      testStart: '2021-01-01T00:00:00.000Z',
      testEnd: '2026-03-01T00:00:00.000Z',
    },
    search: {
      stage: 'double',
      trialsTested: 240,
      candidatesInStage: 80,
      seed: 'fixed-2026-01',
      availableIndicators: 72,
    },
    leaderboard: [
      {
        rank: 1,
        family: 'double',
        name: 'EMA 50 + RSI 14',
        returnPct: 18.4,
        benchmarkPct: 14.1,
        maxDrawdownPct: 11.2,
        outOfSamplePct: 4.8,
        trades: 42,
        score: 0.72,
        secret: 'must-not-escape',
      },
    ],
    privateCheckpoint: 'must-not-escape',
    ...overrides,
  };
}
function responseRecorder() {
  return {
    headers: {},
    statusCode: 0,
    body: '',
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    end(body) {
      this.body = body || '';
    },
  };
}
async function invoke(handler, request = {}) {
  const res = responseRecorder();
  await handler({ method: 'GET', url: '/api/ai-backtest', ...request }, res);
  return { res, body: res.body ? JSON.parse(res.body) : null };
}

const originalFetch = global.fetch;
test.afterEach(() => {
  global.fetch = originalFetch;
  delete require.cache[apiPath];
});

test('sanitizes public snapshot and only keeps whitelisted summary fields', () => {
  const { validateSnapshot } = freshApi();
  const safe = validateSnapshot(makeSnapshot());
  assert.equal(safe.leaderboard[0].name, 'EMA 50 + RSI 14');
  assert.equal(safe.privateCheckpoint, undefined);
  assert.equal(safe.leaderboard[0].secret, undefined);
  assert.equal(safe.coverage.historyYears, 5.2);
  assert.equal(safe.search.availableIndicators, 72);
  assert.equal(safe.search.stageLimit, null);
  assert.equal(
    validateSnapshot(
      makeSnapshot({ search: { ...makeSnapshot().search, availableIndicators: 501 } }),
    ),
    null,
  );
});

test('accepts scheduled snapshots with validated stage targets', () => {
  const { validateSnapshot } = freshApi();
  const base = makeSnapshot();
  const safe = validateSnapshot({
    ...base,
    status: 'scheduled',
    search: { ...base.search, stageLimit: 512, candidatesInStage: 0 },
  });
  assert.equal(safe.status, 'scheduled');
  assert.equal(safe.search.stageLimit, 512);
  assert.equal(safe.search.candidatesInStage, 0);
  assert.equal(
    validateSnapshot({
      ...base,
      search: { ...base.search, stageLimit: -1 },
    }),
    null,
  );
});

test('rejects a leaderboard unless at least five complete years are available', () => {
  const { validateSnapshot } = freshApi();
  assert.equal(
    validateSnapshot(
      makeSnapshot({ coverage: { ...makeSnapshot().coverage, historyYears: 4.99 } }),
    ),
    null,
  );
  assert.equal(
    validateSnapshot(makeSnapshot({ coverage: { ...makeSnapshot().coverage, complete: false } })),
    null,
  );
  assert.equal(validateSnapshot(makeSnapshot({ coverage: null })), null);
});

test('accepts a not-started empty state without fabricated results', () => {
  const { validateSnapshot, notStarted } = freshApi();
  const state = notStarted();
  assert.equal(state.status, 'not_started');
  assert.deepEqual(state.leaderboard, []);
  assert.equal(validateSnapshot(state).status, 'not_started');
});

test('returns a cached public placeholder when worker has not published a snapshot', async () => {
  global.fetch = async () => ({ status: 404, ok: false });
  const { res, body } = await invoke(freshApi());
  assert.equal(res.statusCode, 200);
  assert.equal(
    res.headers['cache-control'],
    'public, max-age=30, s-maxage=30, stale-while-revalidate=30',
  );
  assert.equal(body.status, 'not_started');
  assert.deepEqual(body.leaderboard, []);
});

test('returns a sanitized snapshot and coalesces concurrent upstream reads', async () => {
  let fetchCount = 0;
  const snapshot = makeSnapshot();
  global.fetch = async () => {
    fetchCount += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { status: 200, ok: true, text: async () => JSON.stringify(snapshot) };
  };
  const handler = freshApi();
  const [first, second] = await Promise.all([invoke(handler), invoke(handler)]);
  assert.equal(fetchCount, 1);
  assert.equal(first.body.leaderboard[0].secret, undefined);
  assert.equal(first.body.privateCheckpoint, undefined);
  assert.equal(second.body.leaderboard[0].name, 'EMA 50 + RSI 14');
});

test('refresh=1 bypasses the in-memory cache for an updated public snapshot', async () => {
  let fetchCount = 0;
  global.fetch = async () => {
    fetchCount += 1;
    const second = String(fetchCount).padStart(2, '0');
    return {
      status: 200,
      ok: true,
      text: async () =>
        JSON.stringify(makeSnapshot({ updatedAt: `2026-12-05T13:41:${second}.000Z` })),
    };
  };
  const handler = freshApi();
  const first = await invoke(handler);
  const refreshed = await invoke(handler, { url: '/api/ai-backtest?refresh=1' });
  assert.equal(fetchCount, 2);
  assert.notEqual(first.body.updatedAt, refreshed.body.updatedAt);
});

test('compresses large public snapshots for clients that accept gzip', async () => {
  const zlib = require('node:zlib');
  const base = makeV2Snapshot();
  const series = Array.from({ length: 600 }, (_, index) => ({
    ...makeV2Snapshot().series[1],
    market: 'spot',
    symbol: `A${index}USDT`,
    pair: `A${index}/USDT`,
  }));
  const snapshot = {
    ...base,
    schemaVersion: 3,
    coverage: undefined,
    universe: {
      totalSeries: series.length,
      spotSeries: series.length,
      futuresSeries: 0,
      completeSeries: 0,
      insufficientHistorySeries: 0,
      pendingSeries: series.length,
    },
    search: { stage: 'single', trialsTested: 0, candidatesInStage: 0, availableIndicators: null },
    series,
    leaderboard: [],
  };
  global.fetch = async () => ({
    status: 200,
    ok: true,
    text: async () => JSON.stringify(snapshot),
  });
  const res = responseRecorder();
  await freshApi()(
    { method: 'GET', url: '/api/ai-backtest', headers: { 'accept-encoding': 'br, gzip' } },
    res,
  );
  assert.equal(res.headers['content-encoding'], 'gzip');
  assert.equal(res.headers.vary, 'Accept-Encoding');
  const decoded = JSON.parse(zlib.gunzipSync(res.body).toString('utf8'));
  assert.equal(decoded.series.length, 600);
});

test('rejects non-GET methods and unsupported query parameters before fetch', async () => {
  global.fetch = async () => {
    throw new Error('must not fetch');
  };
  const handler = freshApi();
  const method = responseRecorder();
  await handler({ method: 'POST', url: '/api/ai-backtest' }, method);
  assert.equal(method.statusCode, 405);
  assert.equal(method.headers.allow, 'GET');
  const query = responseRecorder();
  await handler({ method: 'GET', url: '/api/ai-backtest?token=secret' }, query);
  assert.equal(query.statusCode, 400);
});

test('hides upstream errors and returns a retry hint when there is no cache', async () => {
  global.fetch = async () => ({ status: 502, ok: false });
  const { res, body } = await invoke(freshApi());
  assert.equal(res.statusCode, 503);
  assert.equal(res.headers['retry-after'], '300');
  assert.match(body.error, /coba lagi nanti/i);
  assert.equal(JSON.stringify(body).includes('502'), false);
});

function makeV2Snapshot(overrides = {}) {
  const series = [
    {
      exchange: 'MEXC',
      market: 'spot',
      symbol: 'BTCUSDT',
      pair: 'BTC/USDT',
      interval: '1d',
      status: 'complete',
      historyYears: 5.2,
      candles: 1900,
      historyStart: '2021-01-01T00:00:00.000Z',
      historyEnd: '2026-03-01T00:00:00.000Z',
      complete: true,
      source: 'mexc-spot',
      trialsTested: 100,
      stage: 'single',
      bestCandidate: null,
      candlesSecret: 'hidden',
      strategyConfig: { private: true },
    },
    {
      exchange: 'MEXC',
      market: 'futures',
      symbol: 'ETH_USDT',
      pair: 'ETH/USDT',
      interval: '1d',
      status: 'queued',
      historyYears: null,
      candles: null,
      historyStart: null,
      historyEnd: null,
      complete: false,
      source: 'mexc-futures',
      trialsTested: 0,
      stage: 'single',
      bestCandidate: null,
    },
  ];
  return {
    schemaVersion: 2,
    status: 'running',
    updatedAt: '2026-12-03T07:00:00.000Z',
    universe: {
      totalSeries: 2,
      spotSeries: 1,
      futuresSeries: 1,
      completeSeries: 1,
      insufficientHistorySeries: 0,
      pendingSeries: 1,
    },
    search: {
      stage: 'single',
      trialsTested: 100,
      candidatesInStage: 50,
      availableIndicators: 72,
      seed: 'do-not-forward',
    },
    series,
    leaderboard: [
      {
        rank: 1,
        exchange: 'MEXC',
        market: 'spot',
        symbol: 'BTCUSDT',
        pair: 'BTC/USDT',
        interval: '1d',
        historyStart: '2021-01-01T00:00:00.000Z',
        historyEnd: '2026-03-01T00:00:00.000Z',
        source: 'mexc-spot',
        family: 'single',
        name: 'EMA 50',
        returnPct: 18.4,
        benchmarkPct: 14.1,
        maxDrawdownPct: 11.2,
        outOfSamplePct: 4.8,
        trades: 42,
        score: 0.72,
        tradeDetails: ['private'],
        checkpoint: 'secret',
      },
    ],
    note: 'Coverage underway',
    checkpoint: { seed: 'private' },
    rawError: 'private error',
    ...overrides,
  };
}

test('accepts schema v2 and strips every non-public field while preserving series and candidate metadata', () => {
  const { validateSnapshot } = freshApi();
  const safe = validateSnapshot(makeV2Snapshot());
  assert.equal(safe.schemaVersion, 2);
  assert.equal(safe.series.length, 2);
  assert.equal(safe.series[0].market, 'spot');
  assert.equal(safe.series[0].candles, 1900);
  assert.equal(safe.series[0].candlesSecret, undefined);
  assert.equal(safe.series[0].strategyConfig, undefined);
  assert.equal(safe.search.seed, undefined);
  assert.equal(safe.checkpoint, undefined);
  assert.equal(safe.rawError, undefined);
  assert.equal(safe.leaderboard[0].source, 'mexc-spot');
  assert.equal(safe.leaderboard[0].tradeDetails, undefined);
  assert.equal(safe.leaderboard[0].checkpoint, undefined);
});

test('rejects invalid v2 enums, inconsistent universe counts, and series over hard limit without truncation', () => {
  const api = freshApi();
  const { validateSnapshot } = api;
  const original = makeV2Snapshot();
  assert.equal(
    validateSnapshot(
      makeV2Snapshot({
        series: [{ ...original.series[0], market: 'perpetual' }, original.series[1]],
      }),
    ),
    null,
  );
  assert.equal(
    validateSnapshot(makeV2Snapshot({ universe: { ...original.universe, spotSeries: 0 } })),
    null,
  );
  const tooMany = Array.from({ length: api.MAX_SERIES + 1 }, (_, i) => ({
    ...original.series[0],
    symbol: `A${i}USDT`,
    pair: `A${i}/USDT`,
  }));
  assert.equal(
    validateSnapshot(
      makeV2Snapshot({
        series: tooMany,
        universe: {
          totalSeries: api.MAX_SERIES + 1,
          spotSeries: api.MAX_SERIES + 1,
          futuresSeries: 0,
          completeSeries: api.MAX_SERIES + 1,
          insufficientHistorySeries: 0,
          pendingSeries: 0,
        },
      }),
    ),
    null,
  );
  assert.equal(
    validateSnapshot(
      makeV2Snapshot({
        leaderboard: Array(11)
          .fill(original.leaderboard[0])
          .map((item, i) => ({ ...item, rank: i + 1 })),
      }),
    ),
    null,
  );
});

test('v3 accepts only the four public intervals and retains interval metadata without extra fields', () => {
  const { validateSnapshot } = freshApi();
  const base = makeV2Snapshot();
  const series = ['15m', '1h', '4h', '1d'].map((interval, index) => ({
    ...base.series[0],
    interval,
    symbol: `COIN${index}USDT`,
    pair: `COIN${index}/USDT`,
  }));
  const snapshot = {
    ...base,
    schemaVersion: 3,
    universe: {
      totalSeries: 4,
      spotSeries: 4,
      futuresSeries: 0,
      completeSeries: 4,
      insufficientHistorySeries: 0,
      pendingSeries: 0,
    },
    series,
    leaderboard: [{ ...base.leaderboard[0], interval: '15m' }],
  };
  const safe = validateSnapshot(snapshot);
  assert.equal(safe.schemaVersion, 3);
  assert.deepEqual(
    safe.series.map((item) => item.interval),
    ['15m', '1h', '4h', '1d'],
  );
  assert.equal(safe.leaderboard[0].interval, '15m');
  assert.equal(safe.checkpoint, undefined);
  assert.equal(
    validateSnapshot({
      ...snapshot,
      series: [{ ...series[0], interval: '5m' }, ...series.slice(1)],
    }),
    null,
  );
  assert.equal(
    validateSnapshot({
      ...snapshot,
      leaderboard: [{ ...snapshot.leaderboard[0], interval: '1w' }],
    }),
    null,
  );
  assert.equal(
    validateSnapshot({ ...base, series: [{ ...base.series[0], interval: '15m' }] }),
    null,
  );
  assert.equal(
    validateSnapshot({
      ...snapshot,
      series: [series[0], { ...series[0] }, ...series.slice(2)],
    }),
    null,
  );
  assert.equal(
    validateSnapshot({
      ...snapshot,
      series: [{ ...series[0], historyYears: 4.99 }, ...series.slice(1)],
    }),
    null,
  );
});

test('v3 not-started response includes the complete public schema', () => {
  const { validateSnapshot, notStarted } = freshApi();
  const state = notStarted();
  assert.equal(state.schemaVersion, 3);
  assert.deepEqual(state.universe, {
    totalSeries: 0,
    spotSeries: 0,
    futuresSeries: 0,
    completeSeries: 0,
    insufficientHistorySeries: 0,
    pendingSeries: 0,
  });
  assert.deepEqual(state.series, []);
  assert.deepEqual(state.leaderboard, []);
  assert.equal(validateSnapshot(state).schemaVersion, 3);
});

test('v1 payload remains accepted and normalized without leaking seed or checkpoint fields', () => {
  const { validateSnapshot } = freshApi();
  const safe = validateSnapshot(makeSnapshot());
  assert.equal(safe.schemaVersion, 1);
  assert.equal(safe.leaderboard[0].name, 'EMA 50 + RSI 14');
  assert.equal(safe.search.seed, undefined);
  assert.equal(safe.privateCheckpoint, undefined);
});

test('market, pair, and timeframe filters plus metadata are available and use validated series options', () => {
  const fs = require('node:fs');
  const page = fs.readFileSync(require.resolve('../ai-backtest.html'), 'utf8');
  const script = fs.readFileSync(require.resolve('../src/ai-backtest.js'), 'utf8');
  assert.doesNotMatch(page, /id="ai-refresh"/);
  assert.doesNotMatch(script, /ai-refresh|Perbarui ringkasan/);
  assert.match(script, /^\s+load\(\);\s*$/m);
  assert.match(script, /POLL_INTERVAL_MS = 60_000/);
  assert.match(script, /document\.visibilityState === 'visible'/);
  assert.match(script, /data\.status === 'running' \? 'scheduled'/);
  assert.match(page, /tiap 60 detik/);
  assert.match(page, /ai-stage-progress/);
  assert.match(page, /id="ai-market-filter"/);
  assert.match(page, /id="ai-pair-filter"/);
  assert.match(page, /id="ai-timeframe-filter"/);
  assert.match(page, /href="#ai-archive-title"/);
  assert.match(page, /SUMBER &amp; HISTORI/);
  assert.match(script, /currentData\.leaderboard\.length/);
  assert.match(script, /refreshPairOptions\(v2 \? data\.series : \[\], data\.leaderboard\)/);
  assert.match(script, /refreshTimeframeOptions/);
  assert.match(script, /\.textContent = value/);
});
