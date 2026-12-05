'use strict';

const { gzipSync } = require('node:zlib');
const SNAPSHOT_URL =
  'https://raw.githubusercontent.com/rzzroza/bitpulse-ai-backtest-worker/main/public/summary.json';
const TIMEOUT_MS = 5_000;
const MAX_BYTES = 12 * 1024 * 1024;
const MAX_SERIES = 16_000;
const CACHE_MS = 30 * 1000;
const CACHE_HEADER = 'public, max-age=30, s-maxage=30, stale-while-revalidate=30';
let memoryCache = null;
let pending = null;

function send(res, status, body, extraHeaders = {}, acceptsGzip = false) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', CACHE_HEADER);
  res.setHeader('Vary', 'Accept-Encoding');
  for (const [name, value] of Object.entries(extraHeaders)) res.setHeader(name, value);
  const json = Buffer.from(JSON.stringify(body), 'utf8');
  if (acceptsGzip && json.byteLength > 64 * 1024) {
    res.setHeader('Content-Encoding', 'gzip');
    res.end(gzipSync(json, { level: 6 }));
  } else res.end(json);
}

function notStarted() {
  return {
    schemaVersion: 3,
    status: 'not_started',
    updatedAt: null,
    universe: {
      totalSeries: 0,
      spotSeries: 0,
      futuresSeries: 0,
      completeSeries: 0,
      insufficientHistorySeries: 0,
      pendingSeries: 0,
    },
    search: { stage: 'single', trialsTested: 0, candidatesInStage: 0, availableIndicators: null },
    series: [],
    leaderboard: [],
    note: 'Worker belum menerbitkan snapshot pertama.',
  };
}

const stages = ['single', 'double', 'triple'];
const V3_INTERVALS = ['15m', '1h', '4h', '1d'];
const statuses = ['running', 'scheduled', 'coverage_pending', 'paused', 'not_started'];
const seriesStatuses = [
  'queued',
  'backfilling',
  'insufficient_history',
  'running',
  'complete',
  'paused',
  'unavailable',
];
const finiteNumber = (v, min = -1e9, max = 1e9) => Number.isFinite(v) && v >= min && v <= max;
const safeInt = (v, max = 1e9) => Number.isSafeInteger(v) && v >= 0 && v <= max;
const validDate = (v) =>
  v === null ||
  (typeof v === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(v) &&
    Number.isFinite(Date.parse(v)));
const validMarketPair = (market, symbol, pair) =>
  typeof symbol === 'string' &&
  typeof pair === 'string' &&
  (market === 'spot'
    ? /^[A-Z0-9]{2,20}USDT$/.test(symbol) && pair === `${symbol.slice(0, -4)}/USDT`
    : /^[A-Z0-9]{2,20}_USDT$/.test(symbol) && pair === `${symbol.slice(0, -5)}/USDT`);
const nullableNumber = (v, min, max) => v === null || finiteNumber(v, min, max);
const nullableInt = (v, max) => v === null || safeInt(v, max);
const shortString = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;

function validateCandidate(item, metadata, intervals = ['1d']) {
  if (
    !item ||
    !stages.includes(item.family) ||
    !shortString(item.name, 180) ||
    !finiteNumber(item.returnPct, -100, 1e6) ||
    !finiteNumber(item.benchmarkPct, -100, 1e6) ||
    !finiteNumber(item.maxDrawdownPct, 0, 100) ||
    !finiteNumber(item.outOfSamplePct, -100, 1e6) ||
    !safeInt(item.trades, 1e7) ||
    !finiteNumber(item.score, -1e6, 1e6)
  )
    return null;
  if (
    metadata &&
    (!['MEXC'].includes(item.exchange) ||
      !['spot', 'futures'].includes(item.market) ||
      !validMarketPair(item.market, item.symbol, item.pair) ||
      !intervals.includes(item.interval) ||
      !validDate(item.historyStart) ||
      !validDate(item.historyEnd) ||
      !shortString(item.source, 120))
  )
    return null;
  const candidate = {
    family: item.family,
    name: item.name,
    returnPct: item.returnPct,
    benchmarkPct: item.benchmarkPct,
    maxDrawdownPct: item.maxDrawdownPct,
    outOfSamplePct: item.outOfSamplePct,
    trades: item.trades,
    score: item.score,
  };
  if (metadata)
    Object.assign(candidate, {
      exchange: item.exchange,
      market: item.market,
      symbol: item.symbol,
      pair: item.pair,
      interval: item.interval,
      historyStart: item.historyStart,
      historyEnd: item.historyEnd,
      source: item.source,
    });
  return candidate;
}

function validateMarketSnapshot(value, schemaVersion, intervals) {
  if (!['MEXC'].includes(value.series?.[0]?.exchange ?? 'MEXC')) return null;
  const universe = value.universe;
  if (
    !universe ||
    !safeInt(universe.totalSeries, MAX_SERIES) ||
    !safeInt(universe.spotSeries, MAX_SERIES) ||
    !safeInt(universe.futuresSeries, MAX_SERIES) ||
    !safeInt(universe.completeSeries, MAX_SERIES) ||
    !safeInt(universe.insufficientHistorySeries, MAX_SERIES) ||
    !safeInt(universe.pendingSeries, MAX_SERIES) ||
    universe.spotSeries + universe.futuresSeries !== universe.totalSeries ||
    universe.completeSeries + universe.insufficientHistorySeries + universe.pendingSeries >
      universe.totalSeries
  )
    return null;
  const search = value.search;
  if (
    !search ||
    !stages.includes(search.stage) ||
    !safeInt(search.trialsTested) ||
    !safeInt(search.candidatesInStage) ||
    (search.stageLimit !== undefined &&
      search.stageLimit !== null &&
      !safeInt(search.stageLimit, 100000)) ||
    !(search.availableIndicators === null || safeInt(search.availableIndicators, 500))
  )
    return null;
  if (
    !Array.isArray(value.series) ||
    value.series.length > MAX_SERIES ||
    !Array.isArray(value.leaderboard) ||
    value.leaderboard.length > 10
  )
    return null;
  const series = [];
  const seriesKeys = new Set();
  for (const item of value.series) {
    if (
      !item ||
      item.exchange !== 'MEXC' ||
      !['spot', 'futures'].includes(item.market) ||
      !validMarketPair(item.market, item.symbol, item.pair) ||
      !intervals.includes(item.interval) ||
      !seriesStatuses.includes(item.status) ||
      !nullableNumber(item.historyYears, 0, 100) ||
      !nullableInt(item.candles, 1e8) ||
      !validDate(item.historyStart) ||
      !validDate(item.historyEnd) ||
      (item.historyStart !== null &&
        item.historyEnd !== null &&
        Date.parse(item.historyStart) > Date.parse(item.historyEnd)) ||
      (item.complete === true &&
        (!Number.isFinite(item.historyYears) ||
          item.historyYears < 5 ||
          !safeInt(item.candles, 1e8) ||
          item.candles < 2 ||
          item.historyStart === null ||
          item.historyEnd === null)) ||
      typeof item.complete !== 'boolean' ||
      !shortString(item.source, 120) ||
      !safeInt(item.trialsTested) ||
      !stages.includes(item.stage)
    )
      return null;
    const seriesKey = `${item.market}:${item.symbol}:${item.interval}`;
    if (seriesKeys.has(seriesKey)) return null;
    seriesKeys.add(seriesKey);
    let bestCandidate = null;
    if (item.bestCandidate !== null) {
      bestCandidate = validateCandidate(item.bestCandidate, false);
      if (!bestCandidate) return null;
    }
    series.push({
      exchange: 'MEXC',
      market: item.market,
      symbol: item.symbol,
      pair: item.pair,
      interval: item.interval,
      status: item.status,
      historyYears: item.historyYears,
      candles: item.candles,
      historyStart: item.historyStart,
      historyEnd: item.historyEnd,
      complete: item.complete,
      source: item.source,
      trialsTested: item.trialsTested,
      stage: item.stage,
      bestCandidate,
    });
  }
  if (
    series.length !== universe.totalSeries ||
    series.filter((item) => item.market === 'spot').length !== universe.spotSeries ||
    series.filter((item) => item.market === 'futures').length !== universe.futuresSeries
  )
    return null;
  const leaderboard = [];
  for (const [index, item] of value.leaderboard.entries()) {
    const candidate = validateCandidate(item, true, intervals);
    if (!candidate || !safeInt(item.rank, 10) || item.rank !== index + 1) return null;
    leaderboard.push({ rank: item.rank, ...candidate });
  }
  if (typeof value.updatedAt !== 'string' && value.updatedAt !== null) return null;
  if (value.updatedAt !== null && !validDate(value.updatedAt)) return null;
  return {
    schemaVersion,
    status: value.status,
    updatedAt: value.updatedAt,
    universe: {
      totalSeries: universe.totalSeries,
      spotSeries: universe.spotSeries,
      futuresSeries: universe.futuresSeries,
      completeSeries: universe.completeSeries,
      insufficientHistorySeries: universe.insufficientHistorySeries,
      pendingSeries: universe.pendingSeries,
    },
    search: {
      stage: search.stage,
      trialsTested: search.trialsTested,
      candidatesInStage: search.candidatesInStage,
      stageLimit: Number.isSafeInteger(search.stageLimit) ? search.stageLimit : null,
      availableIndicators: Number.isSafeInteger(search.availableIndicators)
        ? search.availableIndicators
        : null,
    },
    series,
    leaderboard,
    note: typeof value.note === 'string' ? value.note.slice(0, 240) : null,
  };
}

function validateV1(value) {
  const coverage = value.coverage;
  if (
    coverage !== null &&
    (!coverage ||
      typeof coverage !== 'object' ||
      coverage.symbol !== 'BTCUSDT' ||
      coverage.interval !== '1d' ||
      !finiteNumber(coverage.historyYears, 0, 20) ||
      !safeInt(coverage.candles) ||
      typeof coverage.complete !== 'boolean')
  )
    return null;
  const search = value.search;
  if (
    !search ||
    !stages.includes(search.stage) ||
    !safeInt(search.trialsTested) ||
    !safeInt(search.candidatesInStage) ||
    (search.stageLimit !== undefined &&
      search.stageLimit !== null &&
      !safeInt(search.stageLimit, 100000)) ||
    (search.availableIndicators !== undefined && !safeInt(search.availableIndicators, 500)) ||
    (search.seed !== null && typeof search.seed !== 'string')
  )
    return null;
  if (
    !Array.isArray(value.leaderboard) ||
    value.leaderboard.length > 10 ||
    (value.leaderboard.length > 0 &&
      (!coverage || coverage.complete !== true || coverage.historyYears < 5))
  )
    return null;
  const leaderboard = [];
  for (const item of value.leaderboard) {
    const candidate = validateCandidate(item, false);
    if (!candidate || !safeInt(item.rank, 10) || item.rank < 1) return null;
    leaderboard.push({ rank: item.rank, ...candidate });
  }
  return {
    schemaVersion: 1,
    status: value.status,
    updatedAt: value.updatedAt,
    coverage: coverage
      ? {
          symbol: 'BTCUSDT',
          interval: '1d',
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
      stageLimit: Number.isSafeInteger(search.stageLimit) ? search.stageLimit : null,
      availableIndicators: Number.isSafeInteger(search.availableIndicators)
        ? search.availableIndicators
        : null,
    },
    leaderboard,
    note: typeof value.note === 'string' ? value.note.slice(0, 240) : null,
  };
}

function validateSnapshot(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !statuses.includes(value.status) ||
    (value.updatedAt !== null &&
      (typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt))))
  )
    return null;
  if (value.schemaVersion === 2) return validateMarketSnapshot(value, 2, ['1d']);
  if (value.schemaVersion === 3) return validateMarketSnapshot(value, 3, V3_INTERVALS);
  if (value.schemaVersion === 1) return validateV1(value);
  return null;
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
async function fetchSnapshot(forceRefresh = false) {
  if (pending) return pending;
  pending = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const url = forceRefresh ? `${SNAPSHOT_URL}?_=${Date.now()}` : SNAPSHOT_URL;
      const response = await fetch(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (response.status === 404) return notStarted();
      if (!response.ok) throw new Error(`Public snapshot HTTP ${response.status}`);
      let parsed;
      try {
        parsed = JSON.parse(await readResponseLimited(response));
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
  const acceptsGzip = /(?:^|,)\s*gzip\b/i.test(req.headers?.['accept-encoding'] || '');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return send(res, 405, { error: 'Method not allowed; GET only.' }, {}, acceptsGzip);
  }
  const params = new URL(req.url, 'http://localhost').searchParams;
  params.delete('_vercel_share');
  const forceRefresh = params.get('refresh') === '1';
  params.delete('refresh');
  if ([...params.keys()].length)
    return send(res, 400, { error: 'Unsupported query parameter.' }, {}, acceptsGzip);
  if (!forceRefresh && memoryCache && Date.now() - memoryCache.time < CACHE_MS)
    return send(res, 200, memoryCache.data, {}, acceptsGzip);
  try {
    const data = await fetchSnapshot(forceRefresh);
    memoryCache = { time: Date.now(), data };
    return send(res, 200, data, {}, acceptsGzip);
  } catch {
    if (memoryCache)
      return send(res, 200, memoryCache.data, { 'X-BitPulse-Stale': '1' }, acceptsGzip);
    return send(
      res,
      503,
      {
        error:
          'Ringkasan publik tidak tersedia atau tidak valid. Snapshot dibatasi 16.000 seri dan 12 MiB; batas terlampaui menyebabkan penolakan, bukan pemotongan. Coba lagi nanti.',
      },
      { 'Retry-After': '300' },
      acceptsGzip,
    );
  }
}
module.exports = handler;
module.exports.validateSnapshot = validateSnapshot;
module.exports.notStarted = notStarted;
module.exports.SNAPSHOT_URL = SNAPSHOT_URL;
module.exports.MAX_BYTES = MAX_BYTES;
module.exports.MAX_SERIES = MAX_SERIES;
