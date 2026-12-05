'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const apiPath = require.resolve('../api/ai-backtest-trials');
const originalFetch = global.fetch;
function fresh() {
  delete require.cache[apiPath];
  return require(apiPath);
}
function responseRecorder() {
  return {
    headers: {},
    statusCode: 0,
    body: '',
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(body) {
      this.body = body || '';
    },
  };
}
async function invoke(handler, url = '/api/ai-backtest-trials') {
  const res = responseRecorder();
  await handler({ method: 'GET', url, headers: {} }, res);
  return { res, body: res.body ? JSON.parse(res.body) : null };
}
const cand = (id, status = 'qualified') => ({
  id: String(id).padStart(64, '0'),
  family: 'single',
  name: `Trial ${id}`,
  configuration: { indicator: 'EMA', period: id },
  status,
  reason: status === 'qualified' ? null : 'Kandidat tidak memenuhi syarat.',
  returnPct: status === 'qualified' ? 2 : null,
  benchmarkPct: status === 'qualified' ? 1 : null,
  maxDrawdownPct: status === 'qualified' ? 3 : null,
  outOfSamplePct: status === 'qualified' ? 0.5 : null,
  score: status === 'qualified' ? 1 : null,
  trades: status === 'qualified' ? 10 : null,
});
const batch = {
  schemaVersion: 1,
  batchId: '2026-12-05T00-00-00-000Z-deadbeef01',
  createdAt: '2026-12-05T00:00:00.000Z',
  stage: 'single',
  candidateCount: 2,
  qualifiedCount: 1,
  candidates: [cand(1), cand(2, 'not_computable')],
};
const index = {
  schemaVersion: 1,
  updatedAt: '2026-12-06T00:00:00.000Z',
  totalCandidates: 2,
  batches: [
    {
      batchId: batch.batchId,
      file: '2026-12-05T00-00-00-000Z.json',
      createdAt: batch.createdAt,
      stage: batch.stage,
      candidateCount: 2,
      qualifiedCount: 1,
    },
  ],
};
function mockFetch(indexValue = index, batchValue = batch) {
  const calls = [];
  global.fetch = async (url) => {
    calls.push(String(url));
    const isIndex = String(url).endsWith('/public/trials/index.json');
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify(isIndex ? indexValue : batchValue),
    };
  };
  return calls;
}
test.afterEach(() => {
  global.fetch = originalFetch;
  delete require.cache[apiPath];
});

test('validates schema, strips unexpected fields, and returns page metadata in newest batch order', async () => {
  const calls = mockFetch();
  const { res, body } = await invoke(fresh());
  assert.equal(res.statusCode, 200);
  assert.equal(body.totalCandidates, 2);
  assert.equal(body.candidates[1].status, 'not_computable');
  assert.equal(body.candidates[1].secret, undefined);
  assert.equal(body.candidates[0].batchId, batch.batchId);
  assert.equal(calls.length, 2);
  assert.match(calls[1], /\/main\/public\/trials\/2026-12-05T00-00-00-000Z\.json$/);
});

test('supports full integer pagination, defaults to 50, and rejects invalid bounds before upstream fetch', async () => {
  const calls = mockFetch();
  const handler = fresh();
  assert.equal((await invoke(handler)).body.limit, 50);
  assert.equal((await invoke(handler, '/api/ai-backtest-trials?limit=0')).res.statusCode, 400);
  assert.equal((await invoke(handler, '/api/ai-backtest-trials?limit=101')).res.statusCode, 400);
  assert.equal((await invoke(handler, '/api/ai-backtest-trials?offset=-1')).res.statusCode, 400);
  assert.equal((await invoke(handler, '/api/ai-backtest-trials?limit=2.5')).res.statusCode, 400);
  assert.equal(
    (await invoke(handler, '/api/ai-backtest-trials?offset=1&limit=1')).body.hasPrevious,
    true,
  );
  const beyondEnd = await invoke(handler, '/api/ai-backtest-trials?offset=10&limit=1');
  assert.equal(beyondEnd.res.statusCode, 200);
  assert.equal(beyondEnd.body.returned, 0);
  assert.equal(
    calls.length,
    5,
    'invalid parameters never fetch and each distinct offset has its own cache key',
  );
});

test('rejects traversal/outside paths and schema count mismatches without fetching a batch', async () => {
  const hostile = {
    ...index,
    batches: [{ ...index.batches[0], file: 'trials/../../secrets.json' }],
  };
  const calls = mockFetch(hostile);
  const { res } = await invoke(fresh());
  assert.equal(res.statusCode, 503);
  assert.equal(calls.length, 1);
  const { safeIndex } = fresh();
  assert.equal(safeIndex({ ...index, totalCandidates: 4 }), null);
  assert.equal(
    safeIndex({ ...index, batches: [{ ...index.batches[0], file: '../trials/batch-a.json' }] }),
    null,
  );
});

test('rejects oversized upstream payload without truncating and keeps errors generic', async () => {
  global.fetch = async (url) => ({
    ok: true,
    status: 200,
    text: async () =>
      String(url).endsWith('index.json') ? JSON.stringify(index) : ' '.repeat(4 * 1024 * 1024 + 1),
  });
  const { res, body } = await invoke(fresh());
  assert.equal(res.statusCode, 503);
  assert.match(body.error, /tidak dipotong/i);
  assert.doesNotMatch(JSON.stringify(body), /4 MiB|batch-a/);
});

test('caches successful responses for 30 seconds and falls back to stale page when refresh fails', async () => {
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  let calls = 0;
  global.fetch = async (url) => {
    calls += 1;
    if (calls > 2) throw new Error('private upstream error');
    const isIndex = String(url).endsWith('index.json');
    return { ok: true, status: 200, text: async () => JSON.stringify(isIndex ? index : batch) };
  };
  const handler = fresh();
  await invoke(handler);
  await invoke(handler);
  assert.equal(calls, 2);
  now += 30_001;
  const { res, body } = await invoke(handler);
  assert.equal(res.statusCode, 200);
  assert.equal(body.totalCandidates, 2);
  assert.equal(res.headers['x-bitpulse-stale'], '1');
  Date.now = originalNow;
});

test('gzip response and UI use safe text rendering, accessible previous/next, and visible-only polling', async () => {
  const zlib = require('node:zlib');
  mockFetch();
  const handler = fresh();
  const res = responseRecorder();
  await handler(
    { method: 'GET', url: '/api/ai-backtest-trials', headers: { 'accept-encoding': 'gzip' } },
    res,
  );
  assert.equal(res.headers['content-encoding'], 'gzip');
  assert.equal(JSON.parse(zlib.gunzipSync(res.body).toString()).returned, 2);
  const html = fs.readFileSync(path.join(__dirname, '../ai-backtest.html'), 'utf8');
  const script = fs.readFileSync(path.join(__dirname, '../src/ai-backtest-trials.js'), 'utf8');
  assert.match(html, /aria-label="Navigasi arsip pengujian"/);
  assert.match(html, /id="ai-archive-prev"/);
  assert.match(html, /id="ai-archive-next"/);
  assert.match(html, /Histori lama.*tidak dapat direkonstruksi/);
  assert.match(script, /\.textContent =/);
  assert.match(script, /document\.visibilityState === 'visible'/);
  assert.match(script, /setInterval\([\s\S]*60_000/);
});

test('projects timeframe safely, defaults legacy records to 1d, and rejects invalid explicit values', () => {
  const { safeCandidate } = fresh();
  assert.equal(safeCandidate(cand(12)).interval, '1d');
  for (const interval of ['15m', '1h', '4h', '1d'])
    assert.equal(safeCandidate({ ...cand(13), interval }).interval, interval);
  assert.equal(safeCandidate({ ...cand(14), interval: '1w' }), null);
  assert.equal(safeCandidate({ ...cand(15), interval: null }), null);
});

test('timeframe archive filter validates input and paginates matching rows at the server', async () => {
  const items = [
    { ...cand(21), interval: '15m' },
    { ...cand(22), interval: '15m' },
  ];
  const filteredBatch = {
    ...batch,
    interval: '15m',
    candidateCount: 2,
    qualifiedCount: 2,
    candidates: items,
  };
  const filteredIndex = {
    ...index,
    totalCandidates: 2,
    batches: [{ ...index.batches[0], interval: '15m', candidateCount: 2, qualifiedCount: 2 }],
  };
  mockFetch(filteredIndex, filteredBatch);
  const handler = fresh();
  assert.equal((await invoke(handler, '/api/ai-backtest-trials?interval=bad')).res.statusCode, 400);
  const first = await invoke(handler, '/api/ai-backtest-trials?interval=15m&limit=1&offset=0');
  assert.equal(first.body.totalCandidates, 2);
  assert.equal(first.body.candidates[0].interval, '15m');
  assert.equal(first.body.hasNext, true);
  assert.equal(first.body.returned, 1);
});
