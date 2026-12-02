'use strict';

const BASE = 'https://api.mexc.com';
const TIMEOUT_MS = 12000;
const MAX_RANGE_MS = 6 * 366 * 24 * 60 * 60 * 1000;
const INTERVALS = new Set(['1m', '5m', '15m', '30m', '60m', '4h', '1d']);

function send(res, status, body, headers = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.end(JSON.stringify(body));
}

function validSymbol(value) {
  return typeof value === 'string' && /^[A-Z0-9]{2,20}USDT$/.test(value);
}

function parseTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{1,16}$/.test(value)) return null;
  const timestamp = Number(value);
  return Number.isSafeInteger(timestamp) && timestamp > 0 ? timestamp : null;
}

async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return send(res, 405, { error: 'Method not allowed; GET only.' });
  }

  const params = new URL(req.url, 'http://localhost').searchParams;
  params.delete('_vercel_share');
  const kind = params.get('kind');
  let upstream;
  if (kind === 'markets') {
    if ([...params.keys()].some((key) => key !== 'kind')) return send(res, 400, { error: 'markets accepts only kind=markets.' });
    upstream = '/api/v3/ticker/24hr';
  } else if (kind === 'klines') {
    const allowed = new Set(['kind', 'symbol', 'interval', 'limit', 'startTime', 'endTime']);
    if ([...params.keys()].some((key) => !allowed.has(key))) return send(res, 400, { error: 'Unsupported query parameter.' });
    const symbol = params.get('symbol');
    const interval = params.get('interval') || '1d';
    const limitText = params.get('limit') || '500';
    const limit = Number(limitText);
    if (!validSymbol(symbol)) return send(res, 400, { error: 'Invalid symbol; expected an uppercase USDT pair.' });
    if (!INTERVALS.has(interval)) return send(res, 400, { error: 'Unsupported interval. Use 1m, 5m, 15m, 30m, 60m, 4h, or 1d.' });
    if (!/^\d+$/.test(limitText) || !Number.isInteger(limit) || limit < 1 || limit > 500) return send(res, 400, { error: 'limit must be an integer from 1 to 500.' });

    const startText = params.get('startTime');
    const endText = params.get('endTime');
    if ((startText == null) !== (endText == null)) return send(res, 400, { error: 'startTime and endTime must be provided together.' });
    const query = new URLSearchParams({ symbol, interval, limit: String(limit) });
    if (startText != null) {
      const startTime = parseTimestamp(startText);
      const endTime = parseTimestamp(endText);
      if (!startTime || !endTime || startTime >= endTime) return send(res, 400, { error: 'Invalid startTime/endTime range.' });
      if (endTime - startTime > MAX_RANGE_MS) return send(res, 400, { error: 'A single candle request cannot span more than six years.' });
      if (startTime > Date.now() || endTime > Date.now() + 86_400_000) return send(res, 400, { error: 'Candle range cannot be substantially in the future.' });
      query.set('startTime', String(startTime));
      query.set('endTime', String(endTime));
    }
    upstream = `/api/v3/klines?${query.toString()}`;
  } else {
    return send(res, 400, { error: 'Unsupported operation. Use kind=markets or kind=klines.' });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${BASE}${upstream}`, { method: 'GET', signal: controller.signal, headers: { Accept: 'application/json' } });
    const text = await response.text();
    if (!response.ok) {
      if (response.status === 429) {
        const retryAfter = response.headers.get('retry-after');
        return send(res, 429, { error: 'MEXC rate limit reached. Pause requests, then retry.' }, retryAfter ? { 'Retry-After': retryAfter } : {});
      }
      return send(res, 502, { error: `MEXC public API returned HTTP ${response.status}.` });
    }
    let data;
    try { data = JSON.parse(text); } catch { return send(res, 502, { error: 'MEXC returned invalid JSON.' }); }
    if (kind === 'markets') {
      if (!Array.isArray(data)) return send(res, 502, { error: 'Unexpected MEXC ticker response.' });
      const markets = data.filter((row) => row && typeof row.symbol === 'string' && /^[A-Z0-9]+USDT$/.test(row.symbol) && Number.isFinite(Number(row.lastPrice)) && Number.isFinite(Number(row.quoteVolume)))
        .map((row) => ({ symbol: row.symbol, priceChangePercent: Number(row.priceChangePercent) * 100, lastPrice: Number(row.lastPrice), quoteVolume: Number(row.quoteVolume) }))
        .filter((row) => row.quoteVolume > 0 && Number.isFinite(row.priceChangePercent))
        .sort((a, b) => b.quoteVolume - a.quoteVolume).slice(0, 50);
      return send(res, 200, { markets, source: 'MEXC Spot API /api/v3/ticker/24hr', fetchedAt: new Date().toISOString() });
    }
    if (!Array.isArray(data)) return send(res, 502, { error: 'Unexpected MEXC kline response.' });
    const candles = data.filter((row) => Array.isArray(row) && row.length >= 7).map((row) => ({ time: Number(row[0]), open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]), closeTime: Number(row[6]) })).filter((c) => [c.time, c.open, c.high, c.low, c.close, c.closeTime].every(Number.isFinite));
    return send(res, 200, { symbol: params.get('symbol'), interval: params.get('interval') || '1d', candles, source: `MEXC Spot API /api/v3/klines interval=${params.get('interval') || '1d'}`, fetchedAt: new Date().toISOString() });
  } catch (error) {
    const timedOut = error && error.name === 'AbortError';
    return send(res, timedOut ? 504 : 502, { error: timedOut ? 'MEXC request timed out after 12 seconds.' : 'Unable to reach MEXC public API.' });
  } finally {
    clearTimeout(timer);
  }
}

module.exports = handler;
module.exports.validSymbol = validSymbol;
module.exports.INTERVALS = INTERVALS;
module.exports.parseTimestamp = parseTimestamp;
