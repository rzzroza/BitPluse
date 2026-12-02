'use strict';

const BASE = 'https://api.mexc.com';
const TIMEOUT_MS = 8_000;
const MAX_RANGE_MS = 6 * 366 * 24 * 60 * 60 * 1000;
const DEFAULT_RETRY_AFTER_SECONDS = 60;
const MAX_RETRY_AFTER_SECONDS = 3 * 24 * 60 * 60;
const UPSTREAM_REQUEST_GAP_MS = 100;
const MAX_QUEUE_WAIT_MS = 1_000;
const INTERVALS = new Set(['1m', '5m', '15m', '30m', '60m', '4h', '1d']);
const FUTURE_INTERVALS = new Set(['1m','5m','15m','30m','60m','4h','8h','1d','1w','1M']);

// Best-effort pacing within one warm serverless instance; no shared database is required.
let nextUpstreamAt = 0;
let upstreamQueue = Promise.resolve();
let upstreamCooldownUntil = 0;
let upstreamCooldownStatus = 429;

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

function retryAfterSeconds(value) {
  if (value == null || !String(value).trim()) return DEFAULT_RETRY_AFTER_SECONDS;
  const text = String(value).trim();
  const seconds = Number(text);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(MAX_RETRY_AFTER_SECONDS, Math.max(1, Math.ceil(seconds)));
  const timestamp = Date.parse(text);
  if (Number.isFinite(timestamp)) return Math.min(MAX_RETRY_AFTER_SECONDS, Math.max(1, Math.ceil((timestamp - Date.now()) / 1000)));
  return DEFAULT_RETRY_AFTER_SECONDS;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withUpstreamSlot(task) {
  const previous = upstreamQueue;
  let release;
  upstreamQueue = new Promise((resolve) => { release = resolve; });
  let timeout;
  const acquired = await Promise.race([
    previous.then(() => true),
    new Promise((resolve) => { timeout = setTimeout(() => resolve(false), MAX_QUEUE_WAIT_MS); })
  ]);
  clearTimeout(timeout);
  if (!acquired) {
    previous.then(release);
    return { busy: true, retryAfter: '1' };
  }
  try {
    const remainingCooldown = upstreamCooldownUntil - Date.now();
    if (remainingCooldown > 0) {
      return {
        blocked: true,
        status: upstreamCooldownStatus,
        retryAfter: String(Math.max(1, Math.ceil(remainingCooldown / 1000)))
      };
    }
    upstreamCooldownUntil = 0;
    const delay = Math.max(0, nextUpstreamAt - Date.now());
    if (delay) await sleep(delay);
    nextUpstreamAt = Date.now() + UPSTREAM_REQUEST_GAP_MS;
    return { blocked: false, value: await task() };
  } finally {
    release();
  }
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
  } else if (kind === 'futures-markets') {
    if ([...params.keys()].some(key => key !== 'kind')) return send(res,400,{error:'futures-markets accepts only kind.'});
    upstream='/api/v1/contract/detail/country';
  } else if (kind === 'futures-klines') {
    const allowed=new Set(['kind','symbol','interval','startTime','endTime']); if ([...params.keys()].some(key=>!allowed.has(key))) return send(res,400,{error:'Unsupported query parameter.'});
    const symbol=params.get('symbol'), interval=params.get('interval')||'15m'; const start=parseTimestamp(params.get('startTime')), end=parseTimestamp(params.get('endTime'));
    if (!/^[A-Z0-9]{2,20}_USDT$/.test(symbol||'')) return send(res,400,{error:'Invalid futures symbol; expected BASE_USDT.'});
    if (!FUTURE_INTERVALS.has(interval)||!start||!end||start>=end||end-start>6*366*86400000) return send(res,400,{error:'Invalid futures interval/range (maximum six years).'});
    const name=({ '1m':'Min1','5m':'Min5','15m':'Min15','30m':'Min30','60m':'Min60','4h':'Hour4','8h':'Hour8','1d':'Day1','1w':'Week1','1M':'Month1'})[interval];
    upstream=`/api/v1/contract/kline/${encodeURIComponent(symbol)}?${new URLSearchParams({interval:name,start:String(Math.floor(start/1000)),end:String(Math.floor(end/1000))})}`;
  } else if (kind === 'funding') {
    const allowed=new Set(['kind','symbol','pageNum','pageSize']); if ([...params.keys()].some(key=>!allowed.has(key))) return send(res,400,{error:'Unsupported query parameter.'});
    const symbol=params.get('symbol'), pageNum=Number(params.get('pageNum')||1), pageSize=Number(params.get('pageSize')||1000);
    if(!/^[A-Z0-9]{2,20}_USDT$/.test(symbol||'')||!Number.isInteger(pageNum)||pageNum<1||!Number.isInteger(pageSize)||pageSize<1||pageSize>1000) return send(res,400,{error:'Invalid funding query; pageSize max 1000.'});
    upstream=`/api/v1/contract/funding_rate/history?${new URLSearchParams({symbol,page_num:String(pageNum),page_size:String(pageSize)})}`;
  } else {
    return send(res, 400, { error: 'Unsupported operation.' });
  }

  try {
    const scheduled = await withUpstreamSlot(async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const response = await fetch(`${BASE}${upstream}`, { method: 'GET', signal: controller.signal, headers: { Accept: 'application/json' } });
        const text = await response.text();
        if (response.status === 418 || response.status === 429) {
          const retryAfter = retryAfterSeconds(response.headers.get('retry-after'));
          upstreamCooldownUntil = Date.now() + retryAfter * 1000;
          upstreamCooldownStatus = response.status;
          return { response, text, retryAfter: String(retryAfter) };
        }
        return { response, text, retryAfter: null };
      } finally {
        clearTimeout(timer);
      }
    });

    if (scheduled.blocked) {
      return send(res, scheduled.status, { error: 'MEXC rate-limit cooldown is active; upstream request was not sent.' }, { 'Retry-After': scheduled.retryAfter });
    }
    if (scheduled.busy) {
      return send(res, 503, { error: 'MEXC proxy is busy; no upstream request was sent. Retry after Retry-After.' }, { 'Retry-After': scheduled.retryAfter });
    }

    const { response, text, retryAfter } = scheduled.value;
    if (!response.ok) {
      if (response.status === 418 || response.status === 429) {
        const error = response.status === 418
          ? 'MEXC temporarily blocked this IP. Stop requests and wait for Retry-After.'
          : 'MEXC rate limit reached. Stop requests and wait for Retry-After.';
        return send(res, response.status, { error }, { 'Retry-After': retryAfter });
      }
      return send(res, 502, { error: `MEXC public API returned HTTP ${response.status}.` });
    }
    let data;
    try { data = JSON.parse(text); } catch { return send(res, 502, { error: 'MEXC returned invalid JSON.' }); }
    if (kind === 'futures-markets') {
      const rows=Array.isArray(data)?data:(data.data||[]);
      const markets=rows.filter(x=>x&&typeof x.symbol==='string'&&/^[A-Z0-9]+_USDT$/.test(x.symbol)&&Number(x.state)===0).sort((a,b)=>a.symbol.localeCompare(b.symbol)).slice(0,100).map(x=>({symbol:x.symbol,contractSize:Number(x.contractSize),makerFeeRate:Number(x.makerFeeRate),takerFeeRate:Number(x.takerFeeRate),settleCoin:x.settleCoin,futureType:x.futureType,state:Number(x.state)})).filter(x=>x.contractSize>0&&Number.isFinite(x.takerFeeRate));
      return send(res,200,{markets,source:'MEXC Contract API /api/v1/contract/detail/country',fetchedAt:new Date().toISOString()});
    }
    if (kind === 'funding') { const meta=data?.data||data; const list=meta?.resultList; if(!Array.isArray(list)) return send(res,502,{error:'Unexpected MEXC funding response.'}); return send(res,200,{funding:list,totalCount:Number(meta.totalCount),totalPage:Number(meta.totalPage),currentPage:Number(meta.currentPage),source:'MEXC Contract funding history',fetchedAt:new Date().toISOString()}); }
    if (kind === 'futures-klines') { const d=data?.data||data; const times=d?.time, opens=d?.open, highs=d?.high, lows=d?.low, closes=d?.close, vols=d?.vol; if(![times,opens,highs,lows,closes,vols].every(Array.isArray)||![opens,highs,lows,closes,vols].every(x=>x.length===times.length)||times.length>2000) return send(res,502,{error:'Unexpected or oversized MEXC contract kline response.'}); const candles=times.map((t,i)=>({time:Number(t)*1000,open:Number(opens[i]),high:Number(highs[i]),low:Number(lows[i]),close:Number(closes[i]),volume:Number(vols[i]),closeTime:Number(t)*1000+({Min1:60000,Min5:300000,Min15:900000,Min30:1800000,Min60:3600000,Hour4:14400000,Hour8:28800000,Day1:86400000,Week1:604800000,Month1:2592000000}[({ '1m':'Min1','5m':'Min5','15m':'Min15','30m':'Min30','60m':'Min60','4h':'Hour4','8h':'Hour8','1d':'Day1','1w':'Week1','1M':'Month1'})[params.get('interval')||'15m']]-1)})); return send(res,200,{symbol:params.get('symbol'),interval:params.get('interval'),candles,source:'MEXC Contract API /api/v1/contract/kline',fetchedAt:new Date().toISOString()}); }
    if (kind === 'markets') {
      if (!Array.isArray(data)) return send(res, 502, { error: 'Unexpected MEXC ticker response.' });
      const markets = data.filter((row) => row && typeof row.symbol === 'string' && /^[A-Z0-9]+USDT$/.test(row.symbol) && Number.isFinite(Number(row.lastPrice)) && Number.isFinite(Number(row.quoteVolume)))
        .map((row) => ({ symbol: row.symbol, priceChangePercent: Number(row.priceChangePercent) * 100, lastPrice: Number(row.lastPrice), quoteVolume: Number(row.quoteVolume) }))
        .filter((row) => row.quoteVolume > 0 && Number.isFinite(row.priceChangePercent))
        .sort((a, b) => b.quoteVolume - a.quoteVolume).slice(0, 100);
      return send(res, 200, { markets, source: 'MEXC Spot API /api/v3/ticker/24hr', fetchedAt: new Date().toISOString() });
    }
    if (!Array.isArray(data)) return send(res, 502, { error: 'Unexpected MEXC kline response.' });
    const candles = data.filter((row) => Array.isArray(row) && row.length >= 7).map((row) => ({ time: Number(row[0]), open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]), closeTime: Number(row[6]) })).filter((c) => [c.time, c.open, c.high, c.low, c.close, c.closeTime].every(Number.isFinite));
    return send(res, 200, { symbol: params.get('symbol'), interval: params.get('interval') || '1d', candles, source: `MEXC Spot API /api/v3/klines interval=${params.get('interval') || '1d'}`, fetchedAt: new Date().toISOString() });
  } catch (error) {
    const timedOut = error && error.name === 'AbortError';
    return send(res, timedOut ? 504 : 502, { error: timedOut ? 'MEXC request timed out after 8 seconds.' : 'Unable to reach MEXC public API.' });
  }
}

module.exports = handler;
module.exports.validSymbol = validSymbol;
module.exports.INTERVALS = INTERVALS;
module.exports.parseTimestamp = parseTimestamp;
