'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const apiPath = require.resolve('../api/ai-backtest-analysis');
function freshApi() {
  delete require.cache[apiPath];
  return require(apiPath);
}
function makeAnalysis(overrides = {}) {
  return {
    schemaVersion: 1,
    status: 'ready',
    generatedAt: '2026-12-04T03:00:00.000Z',
    basedOnUpdatedAt: '2026-12-04T02:45:00.000Z',
    model: 'Qwen3-0.6B',
    summary: 'BTC buy and hold mengungguli kandidat teratas pada rentang ini.',
    observations: ['Kandidat menghasilkan return di bawah benchmark.'],
    nextExperiments: ['Uji ulang pada jendela waktu terpisah.'],
    caution: 'Hasil historis tidak menjamin hasil mendatang.',
    checkpoint: { private: true },
    ...overrides,
  };
}
function recorder() {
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
  const res = recorder();
  await handler({ method: 'GET', url: '/api/ai-backtest-analysis', ...request }, res);
  return { res, body: res.body ? JSON.parse(res.body) : null };
}
const originalFetch = global.fetch;
test.afterEach(() => {
  global.fetch = originalFetch;
  delete require.cache[apiPath];
});

test('accepts only bounded public report fields and strips private extras', () => {
  const { validateAnalysis } = freshApi();
  const safe = validateAnalysis(makeAnalysis());
  assert.equal(safe.summary, makeAnalysis().summary);
  assert.equal(safe.checkpoint, undefined);
  assert.equal(safe.model, 'Qwen3-0.6B');
  assert.equal(validateAnalysis(makeAnalysis({ model: 'unknown' })), null);
  assert.equal(validateAnalysis(makeAnalysis({ summary: 'x'.repeat(1601) })), null);
  assert.equal(validateAnalysis(makeAnalysis({ observations: ['ok', '<x>'.repeat(200)] })), null);
  assert.equal(validateAnalysis(makeAnalysis({ basedOnUpdatedAt: 'no-date' })), null);
});

test('returns an honest pending state before the first LLM report exists', async () => {
  global.fetch = async () => ({ status: 404, ok: false });
  const { body, res } = await invoke(freshApi());
  assert.equal(res.statusCode, 200);
  assert.equal(body.status, 'pending');
  assert.equal(body.generatedAt, null);
});

test('fetches one validated report and coalesces concurrent reads', async () => {
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { status: 200, ok: true, text: async () => JSON.stringify(makeAnalysis()) };
  };
  const handler = freshApi();
  const [first, second] = await Promise.all([invoke(handler), invoke(handler)]);
  assert.equal(calls, 1);
  assert.equal(first.body.status, 'ready');
  assert.equal(first.body.checkpoint, undefined);
  assert.deepEqual(second.body.observations, makeAnalysis().observations);
});

test('report version v=3 bypasses cache while unsupported versions stay rejected', async () => {
  let calls = 0;
  let refreshRequest;
  global.fetch = async (input, options) => {
    calls += 1;
    if (calls === 2) refreshRequest = { url: new URL(input), options };
    const report = makeAnalysis({ generatedAt: `2026-12-04T03:00:0${calls}.000Z` });
    return { status: 200, ok: true, text: async () => JSON.stringify(report) };
  };
  const handler = freshApi();
  const first = await invoke(handler);
  const refreshed = await invoke(handler, { url: '/api/ai-backtest-analysis?v=3' });
  const unsupported = await invoke(handler, { url: '/api/ai-backtest-analysis?v=4' });
  assert.equal(first.body.generatedAt, '2026-12-04T03:00:01.000Z');
  assert.equal(refreshed.body.generatedAt, '2026-12-04T03:00:02.000Z');
  assert.equal(refreshed.res.headers['cache-control'], 'no-store');
  assert.equal(refreshRequest.url.searchParams.has('refresh'), true);
  assert.equal(refreshRequest.options.cache, 'no-store');
  assert.equal(refreshRequest.options.headers['Cache-Control'], 'no-cache');
  assert.equal(unsupported.res.statusCode, 400);
  assert.equal(calls, 2);
});

test('rejects methods, parameters, oversized content, and invalid upstream schema', async () => {
  global.fetch = async () => ({
    status: 200,
    ok: true,
    text: async () => JSON.stringify(makeAnalysis()),
  });
  const handler = freshApi();
  const method = await invoke(handler, { method: 'POST' });
  assert.equal(method.res.statusCode, 405);
  const query = await invoke(handler, { url: '/api/ai-backtest-analysis?token=secret' });
  assert.equal(query.res.statusCode, 400);
  freshApi();
  global.fetch = async () => ({
    status: 200,
    ok: true,
    text: async () => ' '.repeat(33 * 1024),
  });
  const { res, body } = await invoke(freshApi());
  assert.equal(res.statusCode, 503);
  assert.equal(res.headers['retry-after'], '300');
  assert.equal(body.checkpoint, undefined);
});

test('AI report is exposed as a public accessible region and client renders model text as text', () => {
  const fs = require('node:fs');
  const page = fs.readFileSync(require.resolve('../ai-backtest.html'), 'utf8');
  const script = fs.readFileSync(require.resolve('../src/ai-backtest.js'), 'utf8');
  assert.match(page, /id="ai-report-title"/);
  assert.match(page, /role="status" aria-live="polite"/);
  assert.match(page, /bukan rekomendasi investasi/i);
  assert.match(script, /fetch\('\/api\/ai-backtest-analysis\?v=3'/);
  assert.match(script, /item\.textContent = value/);
  assert.doesNotMatch(script, /innerHTML\s*=/);
  assert.match(page, /BTCUSDT · SPOT · 1D/);
});
