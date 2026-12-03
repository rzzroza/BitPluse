'use strict';

(function attachHistoryCore(root, factory) {
  const core = factory();
  if (typeof module === 'object' && module.exports) module.exports = core;
  if (root) root.BitPulseHistory = core;
})(typeof globalThis === 'undefined' ? this : globalThis, function createHistoryCore() {
  function expectedLastOpen(endTime, duration) {
    return Math.floor((endTime + 1) / duration) * duration - duration;
  }

  function lowerBound(candles, timestamp) {
    let low = 0;
    let high = candles.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (candles[mid].time < timestamp) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  function confirmationIndex(candles, duration, decisionTime) {
    let low = 0;
    let high = candles.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (candles[mid].time + duration <= decisionTime) low = mid + 1;
      else high = mid;
    }
    return low - 1;
  }

  function findBacktestStartIndex(
    signalCandles,
    confirmCandles,
    requestedStart,
    signalDuration,
    confirmDuration,
    warmup,
  ) {
    if (!signalCandles.length || !confirmCandles.length) return signalCandles.length;
    const firstRequested = lowerBound(signalCandles, requestedStart);
    let low = Math.max(firstRequested, warmup);
    let high = signalCandles.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      const decisionTime = signalCandles[mid].time + signalDuration;
      if (confirmationIndex(confirmCandles, confirmDuration, decisionTime) >= warmup) high = mid;
      else low = mid + 1;
    }
    return low;
  }

  async function loadCandleRange(options) {
    const {
      symbol,
      interval,
      startTime,
      endTime,
      duration,
      pageSize = 500,
      maxCandles = 200_000,
      maxRequests = 500,
      requestBudget,
      requestPage,
      storage,
      cache,
      onProgress,
      now = () => Date.now(),
    } = options || {};

    if (typeof symbol !== 'string' || !symbol || typeof interval !== 'string' || !interval)
      throw new Error('Pair atau timeframe histori tidak valid.');
    if (
      !Number.isSafeInteger(startTime) ||
      !Number.isSafeInteger(endTime) ||
      startTime <= 0 ||
      endTime <= startTime
    )
      throw new Error('Rentang waktu histori tidak valid.');
    if (!Number.isSafeInteger(duration) || duration <= 0)
      throw new Error('Durasi timeframe histori tidak valid.');
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 500)
      throw new Error('Batas halaman candle harus 1–500.');
    if (
      !Number.isInteger(maxCandles) ||
      maxCandles < 1 ||
      !Number.isInteger(maxRequests) ||
      maxRequests < 1
    )
      throw new Error('Batas akuisisi histori tidak valid.');
    if (typeof requestPage !== 'function')
      throw new Error('Pengambil halaman candle tidak tersedia.');

    const firstOpen = Math.floor(startTime / duration) * duration;
    const lastOpen = expectedLastOpen(endTime, duration);
    if (firstOpen > lastOpen) throw new Error(`Rentang ${interval} tidak memuat candle lengkap.`);
    const cacheKey = `${symbol}:${interval}:${firstOpen}:${lastOpen}`;
    if (cache && cache.has(cacheKey)) return cache.get(cacheKey);

    const promise = (async () => {
      const candles = [];
      let cursor = firstOpen;
      let requests = 0;
      let fetchedAt = null;

      while (cursor <= lastOpen) {
        if (!candles.length && storage && typeof storage.findKnownEmptyEnd === 'function') {
          try {
            const knownEmptyEnd = await storage.findKnownEmptyEnd(symbol, interval, cursor);
            if (Number.isFinite(knownEmptyEnd) && knownEmptyEnd >= cursor) {
              cursor = Math.floor(knownEmptyEnd / duration) * duration + duration;
              continue;
            }
          } catch {
            /* stale or unavailable coverage metadata only costs another safe request */
          }
        }
        const pageEnd = Math.min(endTime, cursor + pageSize * duration - 1);
        const currentTime = now();
        let stored = [];
        if (storage && typeof storage.readRange === 'function') {
          try {
            stored = await storage.readRange(symbol, interval, cursor, pageEnd);
          } catch {
            stored = [];
          }
        }
        stored = (Array.isArray(stored) ? stored : [])
          .filter(
            (candle) =>
              candle &&
              candle.time >= cursor &&
              candle.time <= pageEnd &&
              candle.closeTime < currentTime &&
              candle.time + duration <= currentTime,
          )
          .sort((a, b) => a.time - b.time);
        const expectedCount = Math.floor((pageEnd - cursor) / duration) + 1;
        const storedComplete =
          stored.length === expectedCount &&
          stored.every((candle, index) => candle.time === cursor + index * duration);
        const refreshTail = pageEnd >= lastOpen;
        let page = stored;

        if (!storedComplete || refreshTail) {
          if (requests >= maxRequests)
            throw new Error(
              `Batas ${maxRequests} request candle per rentang tercapai; kurangi periode atau gunakan timeframe lebih tinggi.`,
            );
          if (requestBudget) {
            const count = Number.isInteger(requestBudget.count) ? requestBudget.count : 0;
            if (Number.isInteger(requestBudget.limit) && count >= requestBudget.limit)
              throw new Error(
                `Batas ${requestBudget.limit} request candle per backtest tercapai; kurangi periode atau gunakan timeframe lebih tinggi.`,
              );
            requestBudget.count = count + 1;
          }
          requests += 1;
          const data = await requestPage(cursor, pageEnd, pageSize);
          fetchedAt = data && data.fetchedAt ? data.fetchedAt : fetchedAt;
          if (data && data.symbol && data.symbol !== symbol)
            throw new Error('MEXC mengembalikan pair candle yang berbeda dari permintaan.');
          if (data && data.interval && data.interval !== interval)
            throw new Error('MEXC mengembalikan timeframe candle yang berbeda dari permintaan.');
          if (!data || !Array.isArray(data.candles))
            throw new Error(`Respons candle ${interval} dari MEXC tidak valid.`);
          if (data.candles.length > pageSize)
            throw new Error(`MEXC mengembalikan lebih dari ${pageSize} candle dalam satu halaman.`);
          if (
            data.candles.some(
              (candle) =>
                !candle || !Number.isFinite(candle.time) || !Number.isFinite(candle.closeTime),
            )
          )
            throw new Error(`Waktu candle ${interval} dari MEXC tidak valid.`);
          if (data.candles.some((candle) => candle.time % duration !== 0))
            throw new Error(`Alignment waktu candle ${interval} dari MEXC tidak valid.`);
          const pageByTime = new Map(stored.map((candle) => [candle.time, candle]));
          for (const candle of data.candles) {
            if (
              candle.time >= cursor &&
              candle.time <= pageEnd &&
              candle.closeTime < currentTime &&
              candle.time + duration <= currentTime
            )
              pageByTime.set(candle.time, candle);
          }
          page = [...pageByTime.values()].sort((a, b) => a.time - b.time);
          if (storage && typeof storage.writeCandles === 'function' && data.candles.length) {
            try {
              await storage.writeCandles(symbol, interval, data.candles);
            } catch {
              /* cache quota or private mode must not block the backtest */
            }
          }
          if (typeof onProgress === 'function') onProgress(requests);
        }

        page = page
          .filter(
            (candle) =>
              candle.time >= cursor &&
              candle.time <= lastOpen &&
              candle.closeTime < currentTime &&
              candle.time + duration <= currentTime,
          )
          .sort((a, b) => a.time - b.time);

        if (!page.length) {
          if (!candles.length) {
            if (storage && typeof storage.markEmptyRange === 'function') {
              try {
                await storage.markEmptyRange(symbol, interval, cursor, pageEnd);
              } catch {
                /* best-effort negative cache */
              }
            }
            cursor = pageEnd + 1;
            if (typeof onProgress === 'function') onProgress(requests);
            continue;
          }
          throw new Error(
            `Coverage ${interval} terhenti pada ${new Date(candles.at(-1).time).toLocaleDateString('id-ID')}; candle lengkap terakhir yang diminta ${new Date(lastOpen).toLocaleDateString('id-ID')} tidak tersedia.`,
          );
        }

        for (const candle of page) {
          const previous = candles.at(-1);
          if (previous && candle.time !== previous.time + duration) {
            throw new Error(
              `Gap candle ${interval} antara ${new Date(previous.time).toLocaleString('id-ID')} dan ${new Date(candle.time).toLocaleString('id-ID')}; rentang ditolak.`,
            );
          }
          candles.push(candle);
          if (candles.length > maxCandles)
            throw new Error(
              `Batas ${maxCandles.toLocaleString('id-ID')} candle per rentang tercapai.`,
            );
        }

        const next = candles.at(-1).time + duration;
        if (next <= cursor) throw new Error(`Cursor pagination ${interval} tidak bergerak maju.`);
        cursor = next;
        if (!storedComplete && typeof onProgress === 'function') onProgress(requests);
      }

      if (!candles.length)
        throw new Error(
          `MEXC tidak memiliki candle ${interval} yang lengkap pada seluruh rentang ${new Date(firstOpen).toLocaleDateString('id-ID')}–${new Date(lastOpen).toLocaleDateString('id-ID')}.`,
        );
      if (candles.at(-1).time < lastOpen)
        throw new Error(
          `Coverage ${interval} berakhir ${new Date(candles.at(-1).time).toLocaleDateString('id-ID')}, sebelum candle lengkap terakhir ${new Date(lastOpen).toLocaleDateString('id-ID')}.`,
        );
      return {
        candles,
        source: `MEXC Spot API /api/v3/klines interval=${interval}`,
        fetchedAt,
        interval,
        requests,
        firstOpen: candles[0].time,
        lastOpen: candles.at(-1).time,
      };
    })();

    if (cache) cache.set(cacheKey, promise);
    try {
      return await promise;
    } catch (error) {
      if (cache && cache.get(cacheKey) === promise) cache.delete(cacheKey);
      throw error;
    }
  }

  return Object.freeze({ expectedLastOpen, findBacktestStartIndex, loadCandleRange });
});
