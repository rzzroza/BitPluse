(() => {
  'use strict';
  const $ = (id) => document.getElementById(id),
    Core = window.BitPulseFutures,
    Indicators = window.BitPulseIndicators;
  const strategyId = 'strategy-select',
    paramsId = 'strategy-params';
  const Strategy = window.BitPulseStrategy;
  const duration = { '15m': 900000, '1h': 3600000, '4h': 14400000, '1d': 86400000 };
  const tfRank = { '15m': 0, '1h': 1, '4h': 2, '1d': 3 };
  const labels = { '1h': '60m', '4h': '4h', '1d': '1d', '15m': '15m' };
  let markets = [];
  let marketsPromise = null;
  let runBusy = false;
  const maxCandleRequests = 20,
    maxFundingPages = 10;
  const esc = (s) =>
    String(s).replace(
      /[&<>\"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '\"': '&quot;', "'": '&#39;' })[c],
    );
  const num = (n, d = 2) =>
    Number.isFinite(n)
      ? n.toLocaleString('id-ID', { minimumFractionDigits: d, maximumFractionDigits: d })
      : '—';
  const money = (n) => `${num(n)} USDT`;
  const pct = (n) => (Number.isFinite(n) ? `${n >= 0 ? '+' : ''}${num(n)}%` : '—');
  const dateTime = (t) =>
    Number.isFinite(t)
      ? new Date(t).toLocaleString('id-ID', { timeZone: 'UTC', timeZoneName: 'short' })
      : '—';
  async function api(query) {
    const r = await fetch(`/api/mexc?${new URLSearchParams(query)}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    const raw = await r.text();
    let d = {};
    try {
      d = raw ? JSON.parse(raw) : {};
    } catch {
      /* Hosting gateways can return HTML or an empty body instead of JSON. */
    }
    if (!r.ok) {
      const error = new Error(
        d.error ||
          (r.status === 500
            ? 'API endpoint returned HTTP 500; server-side /api/mexc may be unavailable.'
            : `Permintaan MEXC gagal (HTTP ${r.status}).`),
      );
      error.status = r.status;
      error.retryAfter = r.headers.get('Retry-After');
      throw error;
    }
    if (!raw || !raw.trim() || typeof d !== 'object' || d === null || Array.isArray(d))
      throw Error('Respons API MEXC kosong atau bukan JSON objek yang valid.');
    return d;
  }
  function config() {
    return Object.fromEntries(
      [...$(paramsId).querySelectorAll('[data-param]')].map((e) => [
        e.dataset.param,
        Number(e.value),
      ]),
    );
  }
  function params() {}
  function note(s) {
    $('f-note').textContent = s;
  }
  function loadMarkets() {
    if (marketsPromise) return marketsPromise;
    marketsPromise = (async () => {
      try {
        const d = await api({ kind: 'futures-markets' });
        markets = d.markets || [];
        $('f-pair').replaceChildren(
          new Option('Pilih pasangan', ''),
          ...markets.map((m) => new Option(m.symbol, m.symbol)),
        );
        if (!markets.length) throw Error('Tidak ada kontrak USDT aktif yang tervalidasi.');
        note(`${markets.length} kontrak aktif; data pasar publik, hanya baca.`);
      } catch (e) {
        marketsPromise = null;
        note(`Daftar kontrak tidak tersedia: ${e.message}`);
      } finally {
        window.BitPulseApp?.updateReady?.();
      }
    })();
    return marketsPromise;
  }
  function range(years, tf) {
    const end = Math.floor(Date.now() / duration[tf]) * duration[tf] - duration[tf];
    return {
      start: Math.floor((end - years * 365.2425 * 86400000) / duration[tf]) * duration[tf],
      end: end + duration[tf] - 1,
    };
  }
  async function loadCandles(symbol, tf, bounds) {
    const step = duration[tf],
      start = bounds.start,
      last = Math.floor((bounds.end + 1) / step) * step - step,
      rows = [],
      requestBudget = bounds.requestBudget || { count: 0 };
    let cursor = start,
      requests = 0;
    while (cursor <= last) {
      requests += 1;
      requestBudget.count += 1;
      if (requestBudget.count > maxCandleRequests)
        throw Error(
          `Batas ${maxCandleRequests} request candle futures per run; pilih timeframe/periode lebih pendek.`,
        );
      const segEnd = Math.min(last, cursor + 1998 * step);
      const d = await api({
        kind: 'futures-klines',
        symbol,
        interval: labels[tf],
        startTime: String(cursor),
        endTime: String(segEnd + step - 1),
      });
      const got = Core.parseCandles(d.candles, step);
      if (
        !got.length ||
        got[0].time !== cursor ||
        got.at(-1).time !== segEnd ||
        got.some((c, i) => c.time !== cursor + i * step)
      )
        throw Error(
          `Coverage candle tidak lengkap pada ${new Date(cursor).toISOString()}; data parsial/gap ditolak.`,
        );
      rows.push(...got);
      cursor = segEnd + step;
    }
    return rows;
  }
  async function run(e) {
    e.preventDefault();
    const btn = $('run-button');
    if (!window.BitPulseFuturesUI.ready()) {
      note('Pilih kontrak, strategi valid, dan lengkapi parameter Futures terlebih dahulu.');
      window.BitPulseApp?.updateReady?.();
      return;
    }
    runBusy = true;
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.textContent = 'Mengambil dan memvalidasi data…';
    $('f-note').setAttribute('aria-busy', 'true');
    window.BitPulseApp?.updateReady?.();
    try {
      if (['f-capital', 'f-leverage', 'f-fee', 'f-slip', 'f-mmr'].some((id) => !$(id).value.trim()))
        throw Error('Lengkapi modal, leverage, fee, slippage, dan MMR terlebih dahulu.');
      const symbol = $('f-pair').value,
        tf = $('f-timeframe').value,
        confirmTf = $('f-confirm-tf').value,
        step = duration[tf],
        confirmStep = duration[confirmTf],
        years = Number($('f-years').value),
        period = range(years, tf),
        spec = window.BitPulseApp?.getStrategySpec?.(),
        warmup = window.BitPulseApp?.getStrategyWarmup?.();
      if (!spec || !Number.isInteger(warmup)) throw Error('Konfigurasi strategi tidak tersedia.');
      const valid = Strategy?.validateSpec(spec);
      if (!valid?.valid) throw Error(valid?.message || 'Strategi Futures tidak didukung.');
      if (!confirmStep || !step || tfRank[tf] > tfRank[confirmTf])
        throw Error('Timeframe sinyal harus sama atau lebih rendah daripada timeframe konfirmasi.');
      const bounds = { ...period, requestBudget: { count: 0 } };
      const signalWarmup = Strategy.requiredWarmup(spec),
        confirmWarmup = signalWarmup;
      if (warmup !== signalWarmup)
        throw Error('Warm-up strategi tidak konsisten; simulasi ditolak.');
      bounds.start =
        Math.floor(
          (period.start -
            Math.max(signalWarmup * step, confirmWarmup * confirmStep + confirmStep)) /
            step,
        ) * step;
      if (!symbol) throw Error('Pilih kontrak terlebih dahulu.');
      if (!step || !confirmStep || ![0.25, 0.5, 1].includes(years))
        throw Error('Timeframe atau periode Futures tidak valid.');
      const candles = await loadCandles(symbol, tf, bounds);
      const confirmBounds = {
        start:
          Math.floor((period.start - confirmWarmup * confirmStep - confirmStep) / confirmStep) *
          confirmStep,
        end: period.end,
        requestBudget: bounds.requestBudget,
      };
      const confirmCandles =
        confirmTf === tf ? candles : await loadCandles(symbol, confirmTf, confirmBounds);
      if (candles.length < signalWarmup + 2 || confirmCandles.length < confirmWarmup + 1)
        throw Error('Histori kontrak tidak cukup untuk warm-up indikator.');
      if (
        candles.at(-1).time < Math.floor((period.end + 1) / step) * step - step ||
        confirmCandles.at(-1).time <
          Math.floor((period.end + 1) / confirmStep) * confirmStep - confirmStep
      )
        throw Error('Candle akhir yang diminta tidak tersedia; cakupan tidak lengkap.');
      const rawSignal = Strategy.calculateSignals(candles, spec);
      const confirmation =
        confirmTf === tf ? rawSignal : Strategy.calculateSignals(confirmCandles, spec);
      const signal = {
        enter: Array(candles.length).fill(false),
        exit: Array(candles.length).fill(false),
      };
      let ci = -1;
      for (let i = 0; i < candles.length; i++) {
        while (
          ci + 1 < confirmCandles.length &&
          confirmCandles[ci + 1].closeTime <= candles[i].closeTime
        )
          ci++;
        if (
          i < signalWarmup ||
          candles[i].time < period.start ||
          candles[i].time > period.end ||
          ci < 0
        )
          continue;
        signal.enter[i] = rawSignal.enter[i] && confirmation.bullish[ci] === true;
        signal.exit[i] = rawSignal.exit[i] && confirmation.bullish[ci] !== true;
      }
      if (!signal.enter.some(Boolean) && !signal.exit.some(Boolean))
        throw Error('Strategi tidak menghasilkan sinyal pada rentang ini.');
      const funding = await Core.fetchFundingPages(api, symbol, period.start, {
        maxPages: maxFundingPages,
      });
      const normalized = Core.validateFundingCoverage(funding, symbol, period.start, period.end);
      const capital = Number($('f-capital').value),
        fee = Number($('f-fee').value) / 100,
        slippage = Number($('f-slip').value) / 100,
        leverage = Number($('f-leverage').value),
        mmr = Number($('f-mmr').value) / 100,
        direction = $('f-direction').value;
      const use = direction === 'short' ? { enter: signal.exit, exit: signal.enter } : signal;
      const result = Core.run({
        candles,
        signals: use,
        windowStart: candles.findIndex((c) => c.time >= period.start),
        capital,
        leverage,
        direction,
        fee,
        slippage,
        funding: normalized,
        maintenanceMargin: mmr,
      });
      $('result-period').textContent =
        `${new Date(period.start).toLocaleDateString('id-ID')} – ${new Date(period.end).toLocaleDateString('id-ID')} · sinyal ${tf} / konfirmasi ${confirmTf}`;
      const cls = result.returnPct >= 0 ? 'positive' : 'negative',
        stats = result.tradeStats || {},
        daily = result.daily || [],
        log = result.tradeLog || [];
      const pf = Number.isFinite(stats.profitFactor) ? num(stats.profitFactor) : '—';
      const cards = [
        [
          'TINGKAT MENANG',
          pct(stats.winRate),
          `${stats.wins ?? 0} menang · ${stats.losses ?? 0} rugi`,
        ],
        ['PROFIT FACTOR', pf, 'profit bruto net / rugi bruto net'],
        ['PNL BERSIH', money(stats.netPnl), 'akumulasi trade selesai'],
        ['RENTETAN RUGI MAKS.', num(stats.maxConsecutiveLosses, 0), 'trade rugi berturut-turut'],
      ]
        .map(
          ([label, value, small]) =>
            `<div><span>${label}</span><b>${value}</b><small>${small}</small></div>`,
        )
        .join('');
      const dailyRows = daily
        .map(
          (d) =>
            `<tr><th scope="row">${esc(d.date)}</th><td class="number-cell ${d.percent == null || d.percent >= 0 ? 'positive' : 'negative'}">${pct(d.percent)}</td><td class="number-cell">${money(d.pnl)}</td></tr>`,
        )
        .join('');
      const maxRows = 200,
        visible = log.slice(-maxRows).reverse();
      const tradeRows = visible
        .map(
          (t) =>
            `<tr><td>${dateTime(t.entryTime)}</td><td>${dateTime(t.exitTime)}</td><td>${esc(t.side === 'long' ? 'Long' : 'Short')}</td><td class="number-cell">${money(t.fees)}</td><td class="number-cell">${money(t.funding)}</td><td class="number-cell ${(t.netPnl || 0) >= 0 ? 'positive' : 'negative'}">${money(t.netPnl)}</td><td>${esc(t.exitReason)}</td></tr>`,
        )
        .join('');
      $('results-content').innerHTML =
        `<div class="metric-grid"><div><span>RETURN BERSIH</span><b class="${cls}">${pct(result.returnPct)}</b><small>${money(result.final)} akhir</small></div><div><span>DRAWDOWN MAKS.</span><b class="negative">-${num(result.maxDrawdownPct)}%</b></div><div><span>TRADE SELESAI</span><b>${num(result.trades, 0)}</b></div><div><span>FUNDING</span><b>${num(normalized.length, 0)}</b><small>penyelesaian</small></div></div><section class="report-section"><h3>Analisis trade</h3><div class="report-metrics">${cards}</div></section><section class="report-section"><h3>Performa harian</h3><p class="report-meta">Persentase dan perubahan ekuitas harian; hari pertama dibandingkan dengan modal awal. Tanggal UTC.</p><div class="report-scroll" role="region" aria-label="Tabel performa harian, geser horizontal" tabindex="0"><table class="report-table"><caption class="sr-only">Performa harian Futures dalam UTC</caption><thead><tr><th scope="col">Tanggal UTC</th><th scope="col" class="number-cell">Ekuitas %</th><th scope="col" class="number-cell">Perubahan ekuitas</th></tr></thead><tbody>${dailyRows || '<tr><td colspan="3">Belum ada data harian.</td></tr>'}</tbody></table></div></section><section class="report-section"><h3>Jurnal trade</h3><p class="report-meta">Fee mencakup kedua sisi; funding tercatat selama posisi terbuka. Waktu UTC.</p><div class="report-scroll" role="region" aria-label="Jurnal trade, geser horizontal" tabindex="0"><table class="report-table"><caption class="sr-only">Transaksi Futures, terbaru lebih dulu</caption><thead><tr><th scope="col">Masuk UTC</th><th scope="col">Keluar UTC</th><th scope="col">Arah</th><th scope="col" class="number-cell">Fee</th><th scope="col" class="number-cell">Funding</th><th scope="col" class="number-cell">PnL bersih</th><th scope="col">Alasan keluar</th></tr></thead><tbody>${tradeRows || '<tr><td colspan="7">Tidak ada trade selesai.</td></tr>'}</tbody></table></div>${log.length > maxRows ? `<p class="report-meta">Menampilkan ${maxRows} dari ${num(log.length, 0)} trade terbaru.</p>` : ''}</section><p class="result-source">${esc(result.model)} Kontrak ${esc(symbol)}; periode ${new Date(period.start).toISOString()}–${new Date(period.end).toISOString()}; timeframe sinyal ${esc(tf)}, konfirmasi ${esc(confirmTf)}; strategi ${esc(Strategy.describeSpec(spec).name)} — ${esc(Strategy.describeSpec(spec).rule)}; funding histori settlement, open candle berikutnya sebagai proxy harga; leverage ${num(leverage, 0)}×; fee ${esc($('f-fee').value)}%/sisi, slippage ${esc($('f-slip').value)}%/sisi, MMR ${esc($('f-mmr').value)}% asumsi untuk likuidasi isolated (aproksimasi tanpa tier bursa). Funding historis mengikuti timestamp settlement; harga untuk menghitung nominalnya memakai open candle berikutnya sebagai proksi. Drawdown dihitung dari nilai penutupan candle, bukan seluruh pergerakan intrabar. ${direction === 'auto' ? 'Auto: posisi tunggal, satu pool modal, sinyal lawan membalik di open candle berikutnya.' : `Arah ${direction === 'long' ? 'Long saja' : 'Short saja'} dipilih.`}</p>`;
      note(
        direction === 'auto'
          ? 'Backtest selesai. Auto membalik posisi pada open candle berikutnya dengan satu posisi dan satu pool modal. Angka tetap simulasi berdasarkan data publik dan asumsi yang ditampilkan.'
          : 'Backtest selesai. Angka hanya simulasi berdasarkan data publik dan asumsi yang ditampilkan.',
      );
    } catch (err) {
      const retrySeconds = Number(err.retryAfter);
      const retryNote =
        Number.isFinite(retrySeconds) && retrySeconds > 0
          ? ` MEXC meminta jeda sekitar ${Math.ceil(retrySeconds)} detik sebelum mencoba lagi.`
          : '';
      const errorMessage = `${err.message}${retryNote}`;
      note(`Simulasi ditolak: ${errorMessage}`);
      $('results-content').innerHTML =
        `<div class="result-error" role="alert">${String(errorMessage).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])}</div>`;
      $('result-period').textContent = 'RUN DITOLAK';
    } finally {
      runBusy = false;
      $('f-note').removeAttribute('aria-busy');
      btn.removeAttribute('aria-busy');
      btn.disabled = false;
      btn.textContent = 'Jalankan backtest';
      window.BitPulseApp?.updateReady?.();
    }
  }
  $(strategyId).addEventListener('change', params);
  params();
  window.BitPulseFuturesUI = {
    run,
    loadMarkets,
    ready() {
      const symbol = $('f-pair').value,
        capital = Number($('f-capital').value),
        lev = Number($('f-leverage').value),
        fee = Number($('f-fee').value),
        slip = Number($('f-slip').value),
        mmr = Number($('f-mmr').value),
        strategyReady = window.BitPulseApp?.strategyReady?.() === true;
      return (
        !runBusy &&
        markets.some((market) => market.symbol === symbol) &&
        strategyReady &&
        ['f-capital', 'f-leverage', 'f-fee', 'f-slip', 'f-mmr'].every(
          (id) => $(id).value.trim() !== '',
        ) &&
        Number.isFinite(capital) &&
        capital >= 10 &&
        Number.isFinite(lev) &&
        lev >= 1 &&
        lev <= 5 &&
        Number.isFinite(fee) &&
        fee >= 0 &&
        fee <= 5 &&
        Number.isFinite(slip) &&
        slip >= 0 &&
        slip <= 5 &&
        Number.isFinite(mmr) &&
        mmr >= 0 &&
        mmr <= 5 &&
        ['auto', 'long', 'short'].includes($('f-direction').value) &&
        !!duration[$('f-timeframe').value] &&
        [0.25, 0.5, 1].includes(Number($('f-years').value))
      );
    },
  };
})();
