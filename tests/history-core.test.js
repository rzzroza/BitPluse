'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadCandleRange, findBacktestStartIndex } = require('../src/history-core.js');

function candle(time, duration) {
  return { time, open: 100, high: 102, low: 99, close: 101, closeTime: time + duration - 1 };
}

function makeRequestPage(candles, calls = []) {
  return async (startTime, endTime, limit) => {
    calls.push({ startTime, endTime, limit });
    return {
      candles: candles
        .filter((item) => item.time >= startTime && item.time <= endTime)
        .slice(0, limit),
      fetchedAt: '2026-12-02T00:00:00.000Z',
    };
  };
}

function rangeOptions({
  candles,
  calls = [],
  startTime = 1_000,
  endTime = 5_999,
  duration = 1_000,
  pageSize = 2,
  extra = {},
}) {
  return {
    symbol: 'TESTUSDT',
    interval: '1s',
    startTime,
    endTime,
    duration,
    pageSize,
    maxCandles: 10_000,
    maxRequests: 20,
    requestPage: makeRequestPage(candles, calls),
    now: () => Number.MAX_SAFE_INTEGER,
    ...extra,
  };
}

test('melewati prefix tanpa candle saat masih ada candle pada rentang yang diminta', async () => {
  const calls = [];
  const candles = [2_000, 3_000, 4_000, 5_000].map((time) => candle(time, 1_000));
  const result = await loadCandleRange(rangeOptions({ candles, calls }));
  assert.equal(result.candles[0].time, 2_000);
  assert.equal(result.candles.at(-1).time, 5_000);
  assert.equal(result.requests, 3);
  assert.deepEqual(
    calls.map((call) => call.startTime),
    [1_000, 3_000, 5_000],
  );
  assert.ok(calls.every((call) => call.endTime <= call.startTime + call.limit * 1_000 - 1));
});

test('melompati halaman prefix kosong sebelum data tertua yang tersedia', async () => {
  const calls = [];
  const candles = [4_000, 5_000, 6_000, 7_000].map((time) => candle(time, 1_000));
  const result = await loadCandleRange(
    rangeOptions({ candles, calls, endTime: 7_999, pageSize: 2 }),
  );
  assert.equal(result.candles[0].time, 4_000);
  assert.equal(result.requests, 4);
  assert.deepEqual(
    calls.map((call) => call.startTime),
    [1_000, 3_000, 5_000, 7_000],
  );
});

test('memakai metadata prefix kosong lokal sebelum histori mulai tanpa melewati candle awal', async () => {
  const calls = [];
  const candles = [4_000, 5_000, 6_000].map((time) => candle(time, 1_000));
  const skipped = [];
  const storage = {
    async findKnownEmptyEnd(symbol, interval, time) {
      return time <= 2_999 ? 2_999 : null;
    },
    async markEmptyRange(symbol, interval, start, end) {
      skipped.push([start, end]);
    },
  };
  const result = await loadCandleRange(
    rangeOptions({
      candles,
      calls,
      endTime: 6_999,
      pageSize: 2,
      extra: { storage },
    }),
  );
  assert.equal(result.candles[0].time, 4_000);
  assert.equal(result.requests, 2);
  assert.deepEqual(
    calls.map((call) => call.startTime),
    [3_000, 5_000],
  );
  assert.deepEqual(skipped, []);
});

test('menjelaskan dengan jelas jika seluruh rentang tidak memiliki candle', async () => {
  await assert.rejects(
    loadCandleRange(rangeOptions({ candles: [] })),
    /tidak memiliki candle 1s yang lengkap pada seluruh rentang/i,
  );
});

test('menolak gap internal dan tidak melompat melewati candle yang hilang', async () => {
  const candles = [1_000, 2_000, 4_000, 5_000].map((time) => candle(time, 1_000));
  await assert.rejects(loadCandleRange(rangeOptions({ candles })), /Gap candle 1s/i);
});

test('menolak histori yang berhenti sebelum candle lengkap terakhir yang diminta', async () => {
  const candles = [1_000, 2_000, 3_000].map((time) => candle(time, 1_000));
  await assert.rejects(loadCandleRange(rangeOptions({ candles })), /Coverage 1s terhenti/i);
});

test('mematuhi batas halaman 500 dan mengambil halaman berikutnya dari cursor yang maju', async () => {
  const duration = 60_000;
  const startTime = 60_000;
  const count = 501;
  const candles = Array.from({ length: count }, (_, index) =>
    candle(startTime + index * duration, duration),
  );
  const endTime = startTime + count * duration - 1;
  const calls = [];
  const result = await loadCandleRange(
    rangeOptions({
      candles,
      calls,
      startTime,
      endTime,
      duration,
      pageSize: 500,
      extra: { maxCandles: 600, maxRequests: 2 },
    }),
  );
  assert.equal(result.candles.length, 501);
  assert.equal(result.requests, 2);
  assert.deepEqual(
    calls.map((call) => call.startTime),
    [startTime, startTime + 500 * duration],
  );
  assert.ok(calls.every((call) => call.limit === 500));
  assert.ok(calls.every((call) => call.endTime <= call.startTime + 500 * duration - 1));
});

test('memakai histori lokal pada run berikutnya dan hanya menyegarkan halaman terbaru', async () => {
  const duration = 1_000;
  const startTime = 1_000;
  const candles = Array.from({ length: 501 }, (_, index) =>
    candle(startTime + index * duration, duration),
  );
  const endTime = startTime + candles.length * duration - 1;
  const local = new Map();
  const storage = {
    async readRange(symbol, interval, start, end) {
      return [...local.values()].filter((item) => item.time >= start && item.time <= end);
    },
    async writeCandles(symbol, interval, items) {
      for (const item of items) local.set(item.time, item);
      return true;
    },
  };
  const firstCalls = [];
  const first = await loadCandleRange(
    rangeOptions({
      candles,
      calls: firstCalls,
      startTime,
      endTime,
      duration,
      pageSize: 500,
      extra: { storage, maxCandles: 600 },
    }),
  );
  assert.equal(first.requests, 2);
  const secondCalls = [];
  const second = await loadCandleRange(
    rangeOptions({
      candles,
      calls: secondCalls,
      startTime,
      endTime,
      duration,
      pageSize: 500,
      extra: { storage, maxCandles: 600 },
    }),
  );
  assert.equal(second.requests, 1);
  assert.equal(second.candles.length, 501);
  assert.equal(secondCalls.length, 1);
  assert.equal(secondCalls[0].startTime, startTime + 500 * duration);
});

test('menghormati batas request total untuk mencegah pagination ekstrem', async () => {
  const candles = [1_000, 2_000].map((time) => candle(time, 1_000));
  await assert.rejects(
    loadCandleRange(
      rangeOptions({ candles, pageSize: 1, extra: { requestBudget: { count: 0, limit: 1 } } }),
    ),
    /Batas 1 request candle per backtest tercapai/i,
  );
});

test('meneruskan 429 tanpa retry internal agar lapisan request menghormati Retry-After', async () => {
  let requests = 0;
  const error = Object.assign(new Error('rate limited'), { status: 429, retryAfter: '4' });
  await assert.rejects(
    loadCandleRange(
      rangeOptions({
        candles: [],
        extra: {
          requestPage: async () => {
            requests += 1;
            throw error;
          },
        },
      }),
    ),
    (received) => received === error,
  );
  assert.equal(requests, 1);
});

test('memulai pengujian hanya setelah warm-up signal dan konfirmasi tersedia', () => {
  const signal = Array.from({ length: 20 }, (_, index) => candle(index * 1_000, 1_000));
  const confirm = [0, 4_000, 8_000, 12_000, 16_000].map((time) => candle(time, 4_000));
  assert.equal(findBacktestStartIndex(signal, confirm, 0, 1_000, 4_000, 2), 11);
  assert.equal(findBacktestStartIndex(signal, confirm, 13_000, 1_000, 4_000, 2), 13);
});

test('menolak run implisit bila histori konfirmasi tidak cukup untuk warm-up', () => {
  const signal = Array.from({ length: 8 }, (_, index) => candle(index * 1_000, 1_000));
  const confirm = [0, 4_000].map((time) => candle(time, 4_000));
  assert.equal(findBacktestStartIndex(signal, confirm, 0, 1_000, 4_000, 3), signal.length);
});
