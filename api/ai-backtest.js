'use strict';

const SNAPSHOT_URL =
  'https://raw.githubusercontent.com/rzzroza/bitpulse-ai-backtest-worker/main/public/summary.json';
const TIMEOUT_MS = 5_000;
const MAX_BYTES = 256 * 1024;
const CACHE_MS = 5 * 60 * 1000;
const CACHE_HEADER = 'public, max-age=300, s-maxage=21600, stale-while-revalidate=86400';
let memoryCache = null;
let pending = null;

function send(res, status, body, extraHeaders = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', CACHE_HEADER);
  for (const [name, value] of Object.entries(extraHeaders)) res.setHeader(name, value);
  res.end(JSON.stringify(body));
}

function notStarted() {
  return {
    schemaVersion: 1,
    status: 'not_started',
    updatedAt: null,
    coverage: null,
    search: { stage: 'single', trialsTested: 0, candidatesInStage: 0, seed: null },
    leaderboard: [],
    note: 'Worker belum menerbitkan snapshot pertama.',
  };
}

function finiteNumber(value, min = -1e9, max = 1e9) {
  return Number.isFinite(value) && value >= min && value <= max;
}

function validateSnapshot(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.schemaVersion !== 1)
    return null;
  const allowedStatuses = new Set(['running', 'coverage_pending', 'paused', 'not_started']);
  if (!allowedStatuses.has(value.status)) return null;
  if (
    value.updatedAt !== null &&
    (!Number.isFinite(Date.parse(value.updatedAt)) || typeof value.updatedAt !== 'string')
  )
    return null;
  const coverage = value.coverage;
  if (coverage !== null) {
    if (
      !coverage ||
      typeof coverage !== 'object' ||
      coverage.symbol !== 'BTCUSDT' ||
      coverage.interval !== '1d' ||
      !finiteNumber(coverage.historyYears, 0, 20) ||
      !Number.isSafeInteger(coverage.candles) ||
      coverage.candles < 0 ||
      typeof coverage.complete !== 'boolean'
    )
      return null;
  }
  const search = value.search;
  if (
    !search ||
    !['single', 'double', 'triple'].includes(search.stage) ||
    !Number.isSafeInteger(search.trialsTested) ||
    search.trialsTested < 0 ||
    !Number.isSafeInteger(search.candidatesInStage) ||
    search.candidatesInStage < 0 ||
    (search.availableIndicators !== undefined &&
      (!Number.isSafeInteger(search.availableIndicators) ||
        search.availableIndicators < 0 ||
        search.availableIndicators > 500)) ||
    (search.seed !== null && typeof search.seed !== 'string')
  )
    return null;
  if (!Array.isArray(value.leaderboard) || value.leaderboard.length > 10) return null;
  if (
    value.leaderboard.length > 0 &&
    (!coverage || coverage.complete !== true || coverage.historyYears < 5)
  )
    return null;
  const leaderboard = [];
  for (const item of value.leaderboard) {
    if (
      !item ||
      !Number.isSafeInteger(item.rank) ||
      item.rank < 1 ||
      !['single', 'double', 'triple'].includes(item.family) ||
      typeof item.name !== 'string' ||
      item.name.length > 180 ||
      !finiteNumber(item.returnPct, -100, 1e6) ||
      !finiteNumber(item.benchmarkPct, -100, 1e6) ||
      !finiteNumber(item.maxDrawdownPct, 0, 100) ||
      !finiteNumber(item.outOfSamplePct, -100, 1e6) ||
      !Number.isSafeInteger(item.trades) ||
      item.trades < 0 ||
      !finiteNumber(item.score, -1e6, 1e6)
    )
      return null;
    leaderboard.push({
      rank: item.rank,
      family: item.family,
      name: item.name,
      returnPct: item.returnPct,
      benchmarkPct: item.benchmarkPct,
      maxDrawdownPct: item.maxDrawdownPct,
      outOfSamplePct: item.outOfSamplePct,
      trades: item.trades,
      score: item.score,
    });
  }
  return {
    schemaVersion: 1,
    status: value.status,
    updatedAt: value.updatedAt,
    coverage: coverage
      ? {
          symbol: coverage.symbol,
          interval: coverage.interval,
          historyYears: coverage.historyYears,
          candles: coverage.candles,
          complete: coverage.complete,
          testStart:
            typeof coverage.testStart === 'string' ? coverage.testStart.slice(0, 30) : null,
          testEnd: typeof coverage.testEnd === 'string' ? coverage.testEnd.slice(0, 30) : null,
        }
      : null,
    search: {
      stage: search.stage,
      trialsTested: search.trialsTested,
      candidatesInStage: search.candidatesInStage,
      seed: search.seed,
      availableIndicators: Number.isSafeInteger(search.availableIndicators)
        ? search.availableIndicators
        : null,
    },
    leaderboard,
    note: typeof value.note === 'string' ? value.note.slice(0, 240) : null,
  };
}

async function readResponseLimited(response) {
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BYTES) {
        await reader.cancel();
        throw new Error('Snapshot exceeds the public response size cap.');
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, totalBytes).toString('utf8');
  }
  const text = await response.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_BYTES)
    throw new Error('Snapshot exceeds the public response size cap.');
  return text;
}

async function fetchSnapshot() {
  if (pending) return pending;
  pending = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(SNAPSHOT_URL, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (response.status === 404) return notStarted();
      if (!response.ok) throw new Error(`Public snapshot HTTP ${response.status}`);
      const text = await readResponseLimited(response);
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error('Public snapshot JSON is invalid.');
      }
      const safe = validateSnapshot(parsed);
      if (!safe) throw new Error('Public snapshot schema is invalid.');
      return safe;
    } finally {
      clearTimeout(timer);
    }
  })();
  try {
    return await pending;
  } finally {
    pending = null;
  }
}

async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return send(res, 405, { error: 'Method not allowed; GET only.' });
  }
  const params = new URL(req.url, 'http://localhost').searchParams;
  params.delete('_vercel_share');
  if ([...params.keys()].length) return send(res, 400, { error: 'Unsupported query parameter.' });
  if (memoryCache && Date.now() - memoryCache.time < CACHE_MS)
    return send(res, 200, memoryCache.data);
  try {
    const data = await fetchSnapshot();
    memoryCache = { time: Date.now(), data };
    return send(res, 200, data);
  } catch {
    if (memoryCache) return send(res, 200, memoryCache.data, { 'X-BitPulse-Stale': '1' });
    return send(
      res,
      503,
      { error: 'Ringkasan publik sementara tidak dapat diambil; coba lagi nanti.' },
      { 'Retry-After': '300' },
    );
  }
}

module.exports = handler;
module.exports.validateSnapshot = validateSnapshot;
module.exports.notStarted = notStarted;
module.exports.SNAPSHOT_URL = SNAPSHOT_URL;
