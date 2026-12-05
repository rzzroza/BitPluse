'use strict';

const zlib = require('node:zlib');
const INDEX_URL =
  'https://raw.githubusercontent.com/rzzroza/bitpulse-ai-backtest-worker/main/public/trials/index.json';
const RAW_ROOT =
  'https://raw.githubusercontent.com/rzzroza/bitpulse-ai-backtest-worker/main/public/';
const CACHE_MS = 30_000;
const TIMEOUT_MS = 8_000;
const MAX_INDEX_BYTES = 4 * 1024 * 1024;
const MAX_BATCH_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
const MAX_BATCHES = 10_000;
const MAX_CANDIDATES = 2_000_000;
let cache = null;
const pending = new Map();

const integer = (n, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(n) && n >= 0 && n <= max;
const finiteOrNull = (n, min = -1e9, max = 1e9) =>
  n === null || (typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max);
const validDate = (s) => typeof s === 'string' && s.length <= 40 && Number.isFinite(Date.parse(s));
const simpleText = (s, max) =>
  typeof s === 'string' && s.length > 0 && s.length <= max && !/[\u0000-\u001f\u007f]/.test(s);
const families = new Set(['single', 'double', 'triple']);
const statuses = new Set(['qualified', 'below_minimum_trades', 'not_computable']);
const intervals = new Set(['15m', '1h', '4h', '1d']);

function safeCandidate(c) {
  if (
    !c ||
    typeof c !== 'object' ||
    Array.isArray(c) ||
    !/^[a-f0-9]{64}$/.test(c.id || '') ||
    !families.has(c.family) ||
    (c.interval !== undefined && !intervals.has(c.interval)) ||
    !simpleText(c.name, 160) ||
    !c.configuration ||
    typeof c.configuration !== 'object' ||
    Array.isArray(c.configuration) ||
    !statuses.has(c.status) ||
    !(c.reason === null || simpleText(c.reason, 500)) ||
    !finiteOrNull(c.returnPct, -1e6, 1e6) ||
    !finiteOrNull(c.benchmarkPct, -1e6, 1e6) ||
    !finiteOrNull(c.maxDrawdownPct, 0, 1e6) ||
    !finiteOrNull(c.outOfSamplePct, -1e6, 1e6) ||
    !finiteOrNull(c.score, -1e9, 1e9) ||
    !(c.trades === null || integer(c.trades, 1e8))
  )
    return null;
  const configuration = validateConfig(c.configuration);
  if (!configuration) return null;
  return {
    id: c.id,
    interval: c.interval ?? '1d',
    family: c.family,
    name: c.name,
    configuration,
    status: c.status,
    reason: c.reason,
    returnPct: c.returnPct,
    benchmarkPct: c.benchmarkPct,
    maxDrawdownPct: c.maxDrawdownPct,
    outOfSamplePct: c.outOfSamplePct,
    score: c.score,
    trades: c.trades,
  };
}
function validateConfig(value, depth = 0) {
  if (depth > 5) return null;
  if (
    value === null ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    (typeof value === 'string' && value.length <= 200 && !/[\u0000-\u001f]/.test(value))
  )
    return value;
  if (Array.isArray(value))
    return value.length <= 100
      ? value.map((v) => validateConfig(v, depth + 1)).every((v) => v !== null && v !== undefined)
        ? value.map((v) => validateConfig(v, depth + 1))
        : null
      : null;
  if (typeof value !== 'object') return null;
  const keys = Object.keys(value);
  if (
    !keys.length ||
    keys.length > 100 ||
    keys.some((k) => !/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(k))
  )
    return null;
  const out = {};
  for (const key of keys) {
    const v = validateConfig(value[key], depth + 1);
    if (v === null && value[key] !== null) return null;
    out[key] = v;
  }
  return out;
}
function safeIndex(v) {
  if (
    !v ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    v.schemaVersion !== 1 ||
    !validDate(v.updatedAt) ||
    !integer(v.totalCandidates, MAX_CANDIDATES) ||
    !Array.isArray(v.batches) ||
    v.batches.length > MAX_BATCHES
  )
    return null;
  let sum = 0;
  const seen = new Set();
  const batches = [];
  for (const b of v.batches) {
    const file =
      typeof b?.file === 'string' && b.file.startsWith('trials/')
        ? b.file
        : `trials/${b?.file ?? ''}`;
    if (
      !b ||
      typeof b !== 'object' ||
      !simpleText(b.batchId, 100) ||
      !/^[a-zA-Z0-9_-]+$/.test(b.batchId) ||
      seen.has(b.batchId) ||
      !/^trials\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.json$/.test(file) ||
      !validDate(b.createdAt) ||
      !families.has(b.stage) ||
      (b.interval !== undefined && !intervals.has(b.interval)) ||
      !integer(b.candidateCount, MAX_CANDIDATES) ||
      !integer(b.qualifiedCount, b.candidateCount)
    )
      return null;
    seen.add(b.batchId);
    sum += b.candidateCount;
    if (!Number.isSafeInteger(sum) || sum > MAX_CANDIDATES) return null;
    batches.push({
      batchId: b.batchId,
      file,
      createdAt: b.createdAt,
      stage: b.stage,
      interval: b.interval ?? '1d',
      candidateCount: b.candidateCount,
      qualifiedCount: b.qualifiedCount,
    });
  }
  if (sum !== v.totalCandidates) return null;
  batches.sort(
    (a, b) =>
      Date.parse(b.createdAt) - Date.parse(a.createdAt) || b.batchId.localeCompare(a.batchId),
  );
  return { schemaVersion: 1, updatedAt: v.updatedAt, totalCandidates: v.totalCandidates, batches };
}
function safeBatch(v, meta) {
  if (
    !v ||
    typeof v !== 'object' ||
    v.schemaVersion !== 1 ||
    v.batchId !== meta.batchId ||
    v.createdAt !== meta.createdAt ||
    v.stage !== meta.stage ||
    (v.interval !== undefined && v.interval !== meta.interval) ||
    v.candidateCount !== meta.candidateCount ||
    v.qualifiedCount !== meta.qualifiedCount ||
    !Array.isArray(v.candidates) ||
    v.candidates.length !== meta.candidateCount
  )
    return null;
  const ids = new Set();
  const candidates = [];
  for (const c of v.candidates) {
    const safe = safeCandidate(c);
    if (
      !safe ||
      safe.interval !== meta.interval ||
      ids.has(safe.id) ||
      (safe.status === 'qualified' &&
        [
          safe.returnPct,
          safe.benchmarkPct,
          safe.maxDrawdownPct,
          safe.outOfSamplePct,
          safe.score,
          safe.trades,
        ].some((n) => n === null))
    )
      return null;
    ids.add(safe.id);
    candidates.push(safe);
  }
  if (candidates.filter((c) => c.status === 'qualified').length !== meta.qualifiedCount)
    return null;
  return candidates;
}
async function readLimited(response, max, counter) {
  const chunks = [];
  let bytes = 0;
  if (response.body?.getReader) {
    const reader = response.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      counter.value += value.byteLength;
      if (bytes > max || counter.value > MAX_TOTAL_BYTES) {
        await reader.cancel();
        throw new Error('size');
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, bytes).toString('utf8');
  }
  const text = await response.text();
  bytes = Buffer.byteLength(text);
  counter.value += bytes;
  if (bytes > max || counter.value > MAX_TOTAL_BYTES) throw new Error('size');
  return text;
}
async function getJSON(url, signal, max, counter) {
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal });
  if (!res.ok) throw new Error('upstream');
  try {
    return JSON.parse(await readLimited(res, max, counter));
  } catch (error) {
    if (error.message === 'size') throw error;
    throw new Error('invalid-json');
  }
}
async function buildPage(offset, limit, interval, signal) {
  const counter = { value: 0 };
  const index = safeIndex(await getJSON(INDEX_URL, signal, MAX_INDEX_BYTES, counter));
  if (!index) throw new Error('invalid-index');
  const found = [];
  let cursor = 0;
  let filterCursor = 0;
  const totalCandidates =
    interval === 'all'
      ? index.totalCandidates
      : index.batches.reduce(
          (total, batch) => total + (batch.interval === interval ? batch.candidateCount : 0),
          0,
        );
  for (const batch of index.batches) {
    const batchStart = cursor;
    const batchEnd = cursor + batch.candidateCount;
    cursor = batchEnd;
    const selectedStart =
      interval === 'all' ? batchStart : batch.interval === interval ? filterCursor : null;
    const selectedEnd =
      interval === 'all'
        ? batchEnd
        : selectedStart === null
          ? null
          : selectedStart + batch.candidateCount;
    if (interval !== 'all' && batch.interval === interval) filterCursor = selectedEnd;
    if (selectedStart === null || selectedEnd <= offset || selectedStart >= offset + limit)
      continue;
    const payload = await getJSON(new URL(batch.file, RAW_ROOT), signal, MAX_BATCH_BYTES, counter);
    const candidates = safeBatch(payload, batch);
    if (!candidates) throw new Error('invalid-batch');
    for (const [candidateIndex, candidate] of candidates.entries()) {
      const position = selectedStart + candidateIndex;
      if (position >= offset && position < offset + limit)
        found.push({
          ...candidate,
          batchId: batch.batchId,
          createdAt: batch.createdAt,
          stage: batch.stage,
        });
    }
  }
  const end = Math.min(totalCandidates, offset + limit);
  if (found.length !== end - Math.min(offset, totalCandidates)) throw new Error('incomplete-page');
  return {
    schemaVersion: 1,
    updatedAt: index.updatedAt,
    totalCandidates,
    offset,
    limit,
    returned: found.length,
    hasPrevious: offset > 0,
    hasNext: end < totalCandidates,
    candidates: found,
    notice:
      'Arsip mencakup semua pengujian dalam indeks yang diterbitkan; histori sebelum arsip tersedia tidak dapat direkonstruksi.',
  };
}
function send(res, status, body, headers = {}, gzip = false) {
  const raw = Buffer.from(JSON.stringify(body));
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=30, s-maxage=30, stale-while-revalidate=30');
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  if (gzip) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    return res.end(zlib.gzipSync(raw));
  }
  return res.end(raw);
}
async function handler(req, res) {
  const gzip = /(?:^|,)\s*gzip\b/i.test(req.headers?.['accept-encoding'] || '');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return send(res, 405, { error: 'Metode tidak diizinkan; gunakan GET.' }, {}, gzip);
  }
  const params = new URL(req.url, 'http://localhost').searchParams;
  params.delete('_vercel_share');
  const allowed = new Set(['limit', 'offset', 'interval']);
  if (
    [...params.keys()].some((key) => !allowed.has(key)) ||
    [...params.keys()].some((key) => params.getAll(key).length !== 1)
  )
    return send(res, 400, { error: 'Parameter tidak didukung atau berulang.' }, {}, gzip);
  const rawLimit = params.get('limit') ?? '50';
  const rawOffset = params.get('offset') ?? '0';
  const interval = params.get('interval') ?? 'all';
  if (interval !== 'all' && !intervals.has(interval))
    return send(res, 400, { error: 'interval harus all, 15m, 1h, 4h, atau 1d.' }, {}, gzip);
  if (!/^\d+$/.test(rawLimit) || !/^\d+$/.test(rawOffset))
    return send(res, 400, { error: 'limit harus 1–100 dan offset bilangan bulat ≥ 0.' }, {}, gzip);
  const limit = Number(rawLimit),
    offset = Number(rawOffset);
  if (!integer(limit, 100) || limit < 1 || !integer(offset, MAX_CANDIDATES))
    return send(res, 400, { error: 'limit harus 1–100 dan offset bilangan bulat ≥ 0.' }, {}, gzip);
  const key = `${interval}:${offset}:${limit}`;
  if (cache?.key === key && Date.now() - cache.time < CACHE_MS)
    return send(res, 200, cache.data, {}, gzip);
  try {
    if (!pending.has(key)) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      const request = buildPage(offset, limit, interval, controller.signal).finally(() => {
        clearTimeout(timer);
        pending.delete(key);
      });
      pending.set(key, request);
    }
    const data = await pending.get(key);
    cache = { key, time: Date.now(), data };
    return send(res, 200, data, {}, gzip);
  } catch {
    if (cache?.key === key) return send(res, 200, cache.data, { 'X-BitPulse-Stale': '1' }, gzip);
    return send(
      res,
      503,
      {
        error:
          'Arsip pengujian sementara tidak tersedia atau tidak valid. Ukuran dibatasi; data tidak dipotong diam-diam. Coba lagi nanti.',
      },
      { 'Retry-After': '300' },
      gzip,
    );
  }
}
module.exports = handler;
module.exports.safeIndex = safeIndex;
module.exports.safeBatch = safeBatch;
module.exports.safeCandidate = safeCandidate;
module.exports.limits = {
  MAX_INDEX_BYTES,
  MAX_BATCH_BYTES,
  MAX_TOTAL_BYTES,
  TIMEOUT_MS,
  MAX_BATCHES,
  MAX_CANDIDATES,
};
