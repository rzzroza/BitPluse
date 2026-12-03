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
  assert.equal(
    validateSnapshot(
      makeSnapshot({ search: { ...makeSnapshot().search, availableIndicators: 501 } }),
    ),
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
    'public, max-age=300, s-maxage=21600, stale-while-revalidate=86400',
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
