'use strict';

(() => {
  const endpoint = '/api/ai-backtest';
  const stageOrder = ['single', 'double', 'triple'];
  const PAGE_SIZE = 50;
  let inFlight = false;
  let currentData = null;
  let pageIndex = 0;
  let lastLoadTime = 0;
  const POLL_INTERVAL_MS = 60_000;
  const byId = (id) => document.getElementById(id);
  const setText = (id, value) => {
    const element = byId(id);
    if (element) element.textContent = value;
  };
  const count = (number) =>
    new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(number);
  const pct = (number) => `${number < 0 ? '−' : ''}${Math.abs(number).toFixed(2)}%`;
  const date = (value, includeTime = false) => {
    if (!value || !Number.isFinite(Date.parse(value))) return '—';
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: '2-digit',
      ...(includeTime ? { hour: '2-digit', minute: '2-digit', timeZoneName: 'short' } : {}),
      timeZone: 'UTC',
    }).format(new Date(value));
  };
  const filteredCandidates = () => {
    const market = byId('ai-market-filter')?.value || 'all';
    const pair = byId('ai-pair-filter')?.value || 'all';
    const timeframe = byId('ai-timeframe-filter')?.value || 'all';
    const candidates =
      currentData?.schemaVersion === 3 && Array.isArray(currentData.series)
        ? Array.isArray(currentData.leaderboard) && currentData.leaderboard.length
          ? currentData.leaderboard
          : currentData.series.flatMap((series) =>
              series.bestCandidate ? [{ ...series.bestCandidate, ...series }] : [],
            )
        : currentData?.leaderboard || [];
    return candidates
      .filter(
        (item) =>
          (market === 'all' || (item.market || 'spot') === market) &&
          (pair === 'all' || (item.pair || 'BTC/USDT') === pair) &&
          (timeframe === 'all' || (item.interval || '1d') === timeframe),
      )
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.market.localeCompare(b.market) ||
          a.symbol.localeCompare(b.symbol) ||
          a.interval.localeCompare(b.interval),
      );
  };
  const setEmpty = (title, note) => {
    const body = byId('ai-leaderboard-body');
    if (!body) return;
    pageIndex = 0;
    if (byId('ai-page-prev')) byId('ai-page-prev').disabled = true;
    if (byId('ai-page-next')) byId('ai-page-next').disabled = true;
    setText('ai-page-status', '0–0 dari 0');
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    const strong = document.createElement('strong');
    const span = document.createElement('span');
    cell.colSpan = 9;
    cell.className = 'ai-empty-cell';
    strong.textContent = title;
    span.textContent = note;
    cell.append(strong, span);
    row.append(cell);
    body.replaceChildren(row);
  };
  const updateStages = (stage, status) => {
    const currentIndex = stageOrder.indexOf(stage);
    document.querySelectorAll('.ai-stage-item[data-stage]').forEach((item) => {
      const index = stageOrder.indexOf(item.dataset.stage);
      const state = item.querySelector('.ai-stage-state');
      item.classList.toggle('is-current', status !== 'not_started' && index === currentIndex);
      if (!state) return;
      if (status === 'not_started') state.textContent = 'BELUM MULAI';
      else if (status === 'paused' && index === currentIndex) state.textContent = 'DIJEDA';
      else if (index < currentIndex) state.textContent = 'SELESAI';
      else if (index === currentIndex)
        state.textContent =
          status === 'coverage_pending'
            ? 'VALIDASI DATA'
            : status === 'scheduled'
              ? 'MENUNGGU JADWAL'
              : 'AKTIF';
      else state.textContent = 'ANTREAN';
    });
  };
  const refreshPairOptions = (series, leaderboard) => {
    const select = byId('ai-pair-filter');
    if (!select) return;
    const chosen = select.value;
    const pairs = [
      ...new Set(
        [...series.map((s) => s.pair), ...leaderboard.map((s) => s.pair || 'BTC/USDT')].filter(
          Boolean,
        ),
      ),
    ].sort();
    select.replaceChildren(new Option('Semua pasangan', 'all'));
    for (const pair of pairs) select.add(new Option(pair, pair));
    if (pairs.includes(chosen)) select.value = chosen;
  };
  const refreshTimeframeOptions = (series, leaderboard) => {
    const select = byId('ai-timeframe-filter');
    if (!select) return;
    const chosen = select.value;
    const intervals = [
      ...new Set([...series, ...leaderboard].map((item) => item.interval).filter(Boolean)),
    ].sort((a, b) => ['15m', '1h', '4h', '1d'].indexOf(a) - ['15m', '1h', '4h', '1d'].indexOf(b));
    select.replaceChildren(new Option('Semua timeframe', 'all'));
    for (const interval of intervals) select.add(new Option(interval, interval));
    if (intervals.includes(chosen)) select.value = chosen;
  };
  const renderLeaderboard = () => {
    const body = byId('ai-leaderboard-body');
    if (!body) return;
    const items = filteredCandidates();
    if (!items.length) {
      setEmpty(
        'Tidak ada kandidat untuk filter ini.',
        'Pilih pasar atau pasangan lain, atau tunggu hasil tervalidasi.',
      );
      return;
    }
    const pageCount = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
    pageIndex = Math.min(pageIndex, pageCount - 1);
    const visibleItems = items.slice(pageIndex * PAGE_SIZE, (pageIndex + 1) * PAGE_SIZE);
    const fragment = document.createDocumentFragment();
    for (const [pageOffset, item] of visibleItems.entries()) {
      const row = document.createElement('tr');
      const metadata = item.exchange
        ? `${item.exchange} · ${item.market.toUpperCase()} · ${item.pair} · ${item.interval} · ${date(item.historyStart)}—${date(item.historyEnd)} · ${item.source}`
        : `MEXC · SPOT · BTC/USDT · 1d · ${date(currentData.coverage?.testStart)}—${date(currentData.coverage?.testEnd)} · sumber v1`;
      const values = [
        String(item.rank ?? pageIndex * PAGE_SIZE + pageOffset + 1),
        `${item.name} · ${item.family.toUpperCase()}`,
        metadata,
        pct(item.returnPct),
        pct(item.benchmarkPct),
        pct(item.maxDrawdownPct),
        pct(item.outOfSamplePct),
        item.score.toFixed(3),
        count(item.trades),
      ];
      for (const [index, value] of values.entries()) {
        const cell = document.createElement('td');
        cell.textContent = value;
        if (index === 1) cell.className = 'ai-candidate-cell';
        if ([3, 4, 6].includes(index))
          cell.className = value.startsWith('−') ? 'negative' : 'positive';
        row.append(cell);
      }
      fragment.append(row);
    }
    body.replaceChildren(fragment);
    const previous = byId('ai-page-prev');
    const next = byId('ai-page-next');
    if (previous) previous.disabled = pageIndex <= 0;
    if (next) next.disabled = pageIndex >= pageCount - 1;
    setText(
      'ai-page-status',
      `${pageIndex * PAGE_SIZE + 1}–${Math.min((pageIndex + 1) * PAGE_SIZE, items.length)} dari ${count(items.length)}`,
    );
  };
  const render = (data, isStale) => {
    currentData = data;
    const status = data.status === 'running' ? 'scheduled' : data.status;
    const v2 = data.schemaVersion >= 2;
    const updated = date(data.updatedAt, true);
    const history = data.coverage?.historyYears;
    const availableIndicators = data.search?.availableIndicators;
    const historyValid =
      data.coverage?.complete === true && Number.isFinite(history) && history >= 5;
    const candidate = data.leaderboard[0] || null;
    const statusCopy = {
      scheduled: [
        'Batch selesai; menunggu jadwal berikutnya.',
        'Worker tidak berjalan terus-menerus. Halaman memeriksa snapshot tiap 60 detik saat terbuka; itu hanya memperbarui tampilan.',
      ],
      coverage_pending: [
        'Cakupan data sedang diverifikasi.',
        'Performa hanya ditampilkan setelah cakupan historis lolos pemeriksaan.',
      ],
      paused: [
        'Worker sedang dijeda.',
        'Ringkasan terakhir tetap tersedia; tidak ada pencarian baru saat worker dijeda.',
      ],
      not_started: [
        'Worker belum menerbitkan snapshot.',
        'Belum ada data performa untuk ditampilkan.',
      ],
    };
    const [title, note] = statusCopy[status] || statusCopy.not_started;
    setText(
      'ai-overview-status',
      status === 'scheduled'
        ? 'MENUNGGU JADWAL'
        : data.status === 'paused'
          ? 'DIJEDA'
          : data.status === 'coverage_pending'
            ? 'VALIDASI'
            : 'BELUM AKTIF',
    );
    setText('ai-overview-updated', updated);
    setText(
      'ai-overview-coverage',
      v2
        ? `${count(data.universe.completeSeries)} / ${count(data.universe.totalSeries)} SERI`
        : historyValid
          ? `${history.toFixed(1)} TAHUN`
          : 'BELUM LULUS',
    );
    setText('ai-overview-candidate', candidate ? candidate.name : '—');
    setText(
      'ai-indicator-note',
      Number.isSafeInteger(availableIndicators)
        ? `${count(availableIndicators)} definisi indikator OHLCV tervalidasi.`
        : 'Katalog mengikuti definisi indikator OHLCV yang didukung runtime.',
    );
    setText('ai-status-title', isStale ? 'Menampilkan ringkasan tersimpan.' : title);
    setText(
      'ai-status-note',
      isStale ? 'Koneksi snapshot gagal; menampilkan salinan terakhir yang tersedia.' : note,
    );
    setText('ai-updated', `PEMBARUAN TERAKHIR · ${updated}${isStale ? ' · SALINAN CACHE' : ''}`);
    setText(
      'ai-history-years',
      v2
        ? `${count(data.universe.totalSeries)} SERI`
        : historyValid
          ? `${history.toFixed(1)} th`
          : '—',
    );
    setText(
      'ai-history-note',
      v2
        ? `${count(data.universe.spotSeries)} Spot · ${count(data.universe.futuresSeries)} Futures · ${count(data.universe.pendingSeries)} menunggu`
        : historyValid
          ? `${count(data.coverage.candles)} candle · ${date(data.coverage.testStart)}—${date(data.coverage.testEnd)}`
          : 'Menunggu validasi minimal 5 tahun',
    );
    setText('ai-trials', count(data.search.trialsTested));
    const stageLimit = Number.isSafeInteger(data.search.stageLimit)
      ? data.search.stageLimit
      : data.search.stage === 'double'
        ? 512
        : data.search.stage === 'triple'
          ? 1024
          : data.search.availableIndicators;
    setText(
      'ai-trials-note',
      `${count(data.search.trialsTested)} uji total · ${count(data.search.candidatesInStage)} / ${Number.isSafeInteger(stageLimit) ? count(stageLimit) : '—'} uji tahap ${data.search.stage}`,
    );
    setText(
      'ai-stage-progress',
      `Progres tahap ${data.search.stage}: ${count(data.search.candidatesInStage)} / ${Number.isSafeInteger(stageLimit) ? count(stageLimit) : 'target belum tercatat'} uji. Total seluruh tahap: ${count(data.search.trialsTested)}.`,
    );
    setText('ai-best-candidate', candidate ? candidate.name : '—');
    setText(
      'ai-cycle-chip',
      status === 'scheduled'
        ? `TAHAP ${data.search.stage.toUpperCase()}`
        : data.status === 'coverage_pending'
          ? 'VALIDASI DATA'
          : data.status === 'paused'
            ? 'DIJEDA'
            : 'BELUM AKTIF',
    );
    updateStages(data.search.stage, status);
    refreshPairOptions(v2 ? data.series : [], data.leaderboard);
    refreshTimeframeOptions(v2 ? data.series : [], data.leaderboard);
    renderLeaderboard();
  };
  const renderFailure = () => {
    setText('ai-overview-status', 'TIDAK TERSEDIA');
    setText('ai-status-title', 'Snapshot sementara tidak dapat dibaca.');
    setText(
      'ai-status-note',
      'Periksa koneksi lalu buka kembali halaman untuk mengambil snapshot terbaru. Tidak ada data performa yang dibuat atau diperkirakan.',
    );
    setText('ai-cycle-chip', 'KONEKSI GAGAL');
    setEmpty('Ringkasan belum dapat dimuat.', 'Periksa koneksi lalu buka kembali halaman.');
  };
  const renderAnalysis = (analysis) => {
    const section = document.querySelector('.ai-report');
    const content = byId('ai-report-content');
    if (!section || !content) return;
    section.setAttribute('aria-busy', 'false');
    if (analysis.status !== 'ready') {
      setText(
        'ai-report-state',
        'Laporan pertama menunggu hasil worker tervalidasi. Laporan akan dibuat otomatis pada siklus terjadwal.',
      );
      return;
    }
    content.hidden = false;
    byId('ai-report-state')?.setAttribute('hidden', '');
    setText(
      'ai-report-time',
      `DIBUAT ${date(analysis.generatedAt)} · DATA ${date(analysis.basedOnUpdatedAt)}`,
    );
    setText('ai-report-summary', analysis.summary);
    setText('ai-report-caution', analysis.caution);
    for (const [id, values] of [
      ['ai-report-observations', analysis.observations],
      ['ai-report-experiments', analysis.nextExperiments],
    ]) {
      const list = byId(id);
      if (!list) continue;
      const fragment = document.createDocumentFragment();
      for (const value of values) {
        const item = document.createElement('li');
        item.textContent = value;
        fragment.append(item);
      }
      list.replaceChildren(fragment);
    }
  };
  const loadAnalysis = async () => {
    try {
      const response = await fetch('/api/ai-backtest-analysis?v=3', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      const payload = await response.json();
      if (
        !response.ok ||
        payload?.schemaVersion !== 1 ||
        !['ready', 'pending'].includes(payload.status)
      )
        throw new Error('Laporan tidak valid.');
      if (
        payload.status === 'ready' &&
        (!Array.isArray(payload.observations) ||
          !Array.isArray(payload.nextExperiments) ||
          typeof payload.summary !== 'string' ||
          typeof payload.caution !== 'string')
      )
        throw new Error('Struktur laporan tidak lengkap.');
      renderAnalysis(payload);
    } catch {
      document.querySelector('.ai-report')?.setAttribute('aria-busy', 'false');
      setText(
        'ai-report-state',
        'Laporan otomatis sementara tidak dapat dimuat. Ringkasan pencarian tetap tersedia jika snapshot berhasil dimuat.',
      );
    }
  };
  const load = async (isPoll = false) => {
    if (inFlight) return;
    inFlight = true;
    try {
      const response = await fetch(isPoll ? `${endpoint}?refresh=1` : endpoint, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      const payload = await response.json();
      if (
        !response.ok ||
        !payload ||
        ![1, 2, 3].includes(payload.schemaVersion) ||
        !Array.isArray(payload.leaderboard)
      )
        throw new Error('Snapshot tidak valid.');
      render(payload, response.headers.get('X-BitPulse-Stale') === '1');
      lastLoadTime = Date.now();
    } catch {
      if (isPoll && currentData) {
        setText('ai-status-title', 'Pembaruan snapshot gagal sementara.');
        setText(
          'ai-status-note',
          'Tetap menampilkan snapshot terakhir yang berhasil dimuat; pemeriksaan akan dicoba lagi pada siklus berikutnya.',
        );
      } else renderFailure();
    } finally {
      inFlight = false;
    }
  };
  for (const id of ['ai-market-filter', 'ai-pair-filter', 'ai-timeframe-filter'])
    byId(id)?.addEventListener('change', () => {
      pageIndex = 0;
      renderLeaderboard();
    });
  byId('ai-page-prev')?.addEventListener('click', () => {
    pageIndex = Math.max(0, pageIndex - 1);
    renderLeaderboard();
  });
  byId('ai-page-next')?.addEventListener('click', () => {
    pageIndex += 1;
    renderLeaderboard();
  });
  load();
  loadAnalysis();
  window.setInterval(() => {
    if (document.visibilityState === 'visible') load(true);
  }, POLL_INTERVAL_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastLoadTime >= POLL_INTERVAL_MS)
      load(true);
  });
})();
