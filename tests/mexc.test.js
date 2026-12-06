'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const modulePath = require.resolve('../api/mexc.js');
function freshHandler() {
  delete require.cache[modulePath];
  return require(modulePath);
}

function makeResponse(status, body, headers = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    text: async () => body,
  };
}

function makeSink() {
  return {
    headers: {},
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value;
    },
    end(body) {
      this.body = body;
    },
  };
}

async function call(handler, url, method = 'GET') {
  const res = makeSink();
  await handler({ method, url }, res);
  return { status: res.statusCode, headers: res.headers, body: JSON.parse(res.body) };
}

const validKlineUrl =
  '/api/mexc?kind=klines&symbol=BTCUSDT&interval=15m&limit=2&startTime=1700000000000&endTime=1700005400000';

test('menolak limit di atas 500 dan pasangan waktu yang tidak lengkap tanpa memanggil upstream', async () => {
  const handler = freshHandler();
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    return makeResponse(200, '[]');
  };
  try {
    const tooMany = await call(handler, validKlineUrl.replace('limit=2', 'limit=501'));
    const oneBound = await call(
      handler,
      '/api/mexc?kind=klines&symbol=BTCUSDT&interval=15m&startTime=1700000000000',
    );
    assert.equal(tooMany.status, 400);
    assert.equal(oneBound.status, 400);
    assert.equal(calls, 0);
  } finally {
    global.fetch = originalFetch;
  }
});

test('serializes upstream requests within a warm function instance', async () => {
  const handler = freshHandler();
  const originalFetch = global.fetch;
  let active = 0;
  let maxActive = 0;
  global.fetch = async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await new Promise((resolve) => setTimeout(resolve, 15));
    active -= 1;
    return makeResponse(200, '[]');
  };
  try {
    const [first, second] = await Promise.all([
      call(handler, '/api/mexc?kind=markets'),
      call(handler, validKlineUrl),
    ]);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(maxActive, 1);
  } finally {
    global.fetch = originalFetch;
  }
});

test('meneruskan HTTP 418/429 dan Retry-After tanpa melakukan retry cepat', async () => {
  const handler = freshHandler();
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    return makeResponse(429, '{"code":429}', { 'retry-after': '5' });
  };
  try {
    const limited = await call(handler, validKlineUrl);
    const blocked = await call(handler, '/api/mexc?kind=markets');
    assert.equal(limited.status, 429);
    assert.equal(limited.headers['retry-after'], '5');
    assert.match(limited.body.error, /Stop requests/i);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers['retry-after'], '5');
    assert.equal(calls, 1);
  } finally {
    global.fetch = originalFetch;
  }
});

test('meneruskan HTTP 418 dengan Retry-After sebagai penghentian sementara', async () => {
  const handler = freshHandler();
  const originalFetch = global.fetch;
  global.fetch = async () => makeResponse(418, '{}', { 'retry-after': '7' });
  try {
    const result = await call(handler, validKlineUrl);
    assert.equal(result.status, 418);
    assert.equal(result.headers['retry-after'], '7');
    assert.match(result.body.error, /blocked this IP/i);
  } finally {
    global.fetch = originalFetch;
  }
});

test('mengembalikan gateway timeout saat upstream mengirim AbortError', async () => {
  const handler = freshHandler();
  const originalFetch = global.fetch;
  global.fetch = async () => {
    throw Object.assign(new Error('aborted'), { name: 'AbortError' });
  };
  try {
    const result = await call(handler, validKlineUrl);
    assert.equal(result.status, 504);
    assert.match(result.body.error, /8 seconds/i);
  } finally {
    global.fetch = originalFetch;
  }
});

test('futures endpoints validate symbol and interval, and funding route is unsupported', async () => {
  const handler = freshHandler();
  const original = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls++;
    return makeResponse(200, '{}');
  };
  try {
    const badSymbol = await call(
      handler,
      '/api/mexc?kind=futures-klines&symbol=BTCUSDT&interval=Min15&startTime=1700000000000&endTime=1700001000000',
    );
    const badInterval = await call(
      handler,
      '/api/mexc?kind=futures-klines&symbol=BTC_USDT&interval=2m&startTime=1700000000000&endTime=1700001000000',
    );
    const unsupportedFunding = await call(handler, '/api/mexc?kind=funding&symbol=BTC_USDT');
    assert.equal(badSymbol.status, 400);
    assert.equal(badInterval.status, 400);
    assert.equal(unsupportedFunding.status, 400);
    assert.match(unsupportedFunding.body.error, /Unsupported operation/);
    assert.equal(calls, 0);
  } finally {
    global.fetch = original;
  }
});

test('futures candle proxy requests official contract endpoint and parses parallel arrays', async () => {
  const handler = freshHandler();
  const original = global.fetch;
  let url = '';
  global.fetch = async (u) => {
    url = u;
    return makeResponse(
      200,
      JSON.stringify({
        success: true,
        data: {
          time: [1700000000],
          open: ['10'],
          high: ['12'],
          low: ['9'],
          close: ['11'],
          vol: ['4'],
        },
      }),
    );
  };
  try {
    const result = await call(
      handler,
      '/api/mexc?kind=futures-klines&symbol=BTC_USDT&interval=15m&startTime=1700000000000&endTime=1700000900000',
    );
    assert.equal(result.status, 200);
    assert.equal(result.body.candles[0].time, 1700000000000);
    assert.match(url, /api\/v1\/contract\/kline\/BTC_USDT/);
    assert.match(url, /interval=Min15/);
  } finally {
    global.fetch = original;
  }
});

test('futures candle proxy rejects missing volume series instead of substituting zero', async () => {
  const handler = freshHandler();
  const original = global.fetch;
  global.fetch = async () =>
    makeResponse(
      200,
      JSON.stringify({
        success: true,
        data: { time: [1700000000], open: ['10'], high: ['12'], low: ['9'], close: ['11'] },
      }),
    );
  try {
    const result = await call(
      handler,
      '/api/mexc?kind=futures-klines&symbol=BTC_USDT&interval=15m&startTime=1700000000000&endTime=1700000900000',
    );
    assert.equal(result.status, 502);
    assert.match(result.body.error, /kline response/);
  } finally {
    global.fetch = original;
  }
});

test('futures market list retains active BTC and ETH contracts beyond the first 100 alphabetical symbols', async () => {
  const handler = freshHandler();
  const original = global.fetch;
  const rows = Array.from({ length: 101 }, (_, i) => ({
    symbol: `AAA${String(i).padStart(3, '0')}_USDT`,
    state: 0,
    contractSize: 1,
    takerFeeRate: 0.0002,
  }));
  rows.push(
    { symbol: 'BTC_USDT', state: 0, contractSize: 1, takerFeeRate: 0.0002 },
    { symbol: 'ETH_USDT', state: 0, contractSize: 1, takerFeeRate: 0.0002 },
  );
  global.fetch = async () => makeResponse(200, JSON.stringify({ success: true, data: rows }));
  try {
    const result = await call(handler, '/api/mexc?kind=futures-markets');
    const symbols = result.body.markets.map((x) => x.symbol);
    assert.equal(result.status, 200);
    assert.equal(symbols.length, 103);
    assert.ok(symbols.includes('BTC_USDT'));
    assert.ok(symbols.includes('ETH_USDT'));
  } finally {
    global.fetch = original;
  }
});
