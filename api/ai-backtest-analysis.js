'use strict';

const SOURCE_URL =
  'https://raw.githubusercontent.com/rzzroza/bitpulse-ai-backtest-worker/main/public/ai-analysis.json';
const TIMEOUT_MS = 5_000;
const MAX_BYTES = 32 * 1024;
const CACHE_MS = 5 * 60 * 1000;
const CACHE_HEADER = 'public, max-age=60, s-maxage=60, stale-while-revalidate=300';
let memoryCache = null;
let pending = null;

const validDate = (value) =>
  typeof value === 'string' && Number.isFinite(Date.parse(value)) && value.length <= 40;
const boundedText = (value, max) =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const textList = (value, maxItems, maxText) =>
  Array.isArray(value) &&
  value.length >= 1 &&
  value.length <= maxItems &&
  value.every((item) => boundedText(item, maxText));

function validateAnalysis(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    value.schemaVersion !== 1 ||
    value.status !== 'ready' ||
    !validDate(value.generatedAt) ||
    !validDate(value.basedOnUpdatedAt) ||
    value.model !== 'Qwen3-0.6B' ||
    !boundedText(value.summary, 1600) ||
    !textList(value.observations, 4, 360) ||
    !textList(value.nextExperiments, 4, 360) ||
    !boundedText(value.caution, 800)
  )
    return null;
  return {
    schemaVersion: 1,
    status: 'ready',
    generatedAt: value.generatedAt,
    basedOnUpdatedAt: value.basedOnUpdatedAt,
    model: 'Qwen3-0.6B',
    summary: value.summary.trim(),
    observations: value.observations.map((item) => item.trim()),
    nextExperiments: value.nextExperiments.map((item) => item.trim()),
    caution: value.caution.trim(),
  };
}

function pendingAnalysis() {
  return { schemaVersion: 1, status: 'pending', generatedAt: null, basedOnUpdatedAt: null };
}

function send(res, status, body, headers = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', CACHE_HEADER);
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.end(JSON.stringify(body));
}

async function fetchAnalysis(forceRefresh = false) {
  if (pending) return pending;
  pending = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const sourceUrl = new URL(SOURCE_URL);
      if (forceRefresh) sourceUrl.searchParams.set('refresh', String(Date.now()));
      const response = await fetch(sourceUrl, {
        cache: forceRefresh ? 'no-store' : 'default',
        headers: { Accept: 'application/json', ...(forceRefresh ? { 'Cache-Control': 'no-cache' } : {}) },
        signal: controller.signal,
      });
      if (response.status === 404) return pendingAnalysis();
      if (!response.ok) throw new Error('Public AI analysis unavailable.');
      const text = await response.text();
      if (Buffer.byteLength(text, 'utf8') > MAX_BYTES)
        throw new Error('AI analysis size limit exceeded.');
      let value;
      try {
        value = JSON.parse(text);
      } catch {
        throw new Error('AI analysis JSON is invalid.');
      }
      const safe = validateAnalysis(value);
      if (!safe) throw new Error('AI analysis schema is invalid.');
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
  const versions = params.getAll('v');
  if (versions.length > 1 || (versions.length === 1 && !['2', '3'].includes(versions[0])))
    return send(res, 400, { error: 'Unsupported report version.' });
  const forceRefresh = versions.length === 1;
  params.delete('v');
  if ([...params.keys()].length) return send(res, 400, { error: 'Unsupported query parameter.' });
  if (forceRefresh) memoryCache = null;
  if (!forceRefresh && memoryCache && Date.now() - memoryCache.time < CACHE_MS)
    return send(res, 200, memoryCache.data);
  try {
    const data = await fetchAnalysis(forceRefresh);
    memoryCache = { time: Date.now(), data };
    return send(
      res,
      200,
      data,
      forceRefresh ? { 'Cache-Control': 'no-store', 'Vercel-CDN-Cache-Control': 'no-store' } : {},
    );
  } catch {
    if (memoryCache) return send(res, 200, memoryCache.data, { 'X-BitPulse-Stale': '1' });
    return send(
      res,
      503,
      { error: 'Laporan AI otomatis belum dapat dimuat. Coba buka kembali nanti.' },
      { 'Retry-After': '300' },
    );
  }
}

module.exports = handler;
module.exports.validateAnalysis = validateAnalysis;
module.exports.pendingAnalysis = pendingAnalysis;
module.exports.SOURCE_URL = SOURCE_URL;
module.exports.MAX_BYTES = MAX_BYTES;
