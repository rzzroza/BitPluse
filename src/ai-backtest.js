'use strict';

(() => {
  const endpoint = '/api/ai-backtest';
  const refreshButton = document.getElementById('ai-refresh');
  const stageOrder = ['single', 'double', 'triple'];
  let lastRequestAt = 0;
  let inFlight = false;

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
      ...(includeTime
        ? { hour: '2-digit', minute: '2-digit', timeZone: 'UTC', timeZoneName: 'short' }
        : {}),
      timeZone: 'UTC',
    }).format(new Date(value));
  };
  const setEmpty = (title, note) => {
    const body = byId('ai-leaderboard-body');
    if (!body) return;
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    const strong = document.createElement('strong');
    const span = document.createElement('span');
    cell.colSpan = 8;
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
        state.textContent = status === 'coverage_pending' ? 'VALIDASI DATA' : 'AKTIF';
      else state.textContent = 'ANTREAN';
    });
  };
  const renderLeaderboard = (items) => {
    const body = byId('ai-leaderboard-body');
    if (!body) return;
    if (!items.length) {
      setEmpty(
        'Belum ada kandidat tervalidasi.',
        'Leaderboard akan menampilkan hasil hanya setelah cakupan historis dan metrik melewati pemeriksaan.',
      );
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const item of items) {
      const row = document.createElement('tr');
      const values = [
        String(item.rank),
        `${item.name} · ${item.family.toUpperCase()}`,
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
        if ([2, 3, 5].includes(index))
          cell.className = value.startsWith('−') ? 'negative' : 'positive';
        row.append(cell);
      }
      fragment.append(row);
    }
    body.replaceChildren(fragment);
  };
  const render = (data, isStale) => {
    const updated = date(data.updatedAt, true);
    const history = data.coverage?.historyYears;
    const availableIndicators = data.search?.availableIndicators;
    const historyValid =
      data.coverage?.complete === true && Number.isFinite(history) && history >= 5;
    const candidate = data.leaderboard[0] || null;
    const statusCopy = {
      running: [
        'Pencarian berjalan di latar.',
        'Halaman ini tidak menjalankan komputasi; snapshot diperbarui oleh worker terpisah.',
      ],
      coverage_pending: [
        'Cakupan data sedang diverifikasi.',
        'Belum ada performa yang dipublikasikan sebelum histori minimal 5 tahun dan kelengkapan data lolos validasi.',
      ],
      paused: [
        'Worker sedang dijeda.',
        'Ringkasan terakhir tetap tersedia; tidak ada pencarian baru saat worker dijeda.',
      ],
      not_started: [
        'Worker belum menerbitkan snapshot.',
        'Halaman situs sudah tersedia, tetapi pencarian latar belum diaktifkan. Belum ada data performa untuk ditampilkan.',
      ],
    };
    const [title, note] = statusCopy[data.status] || statusCopy.not_started;
    setText(
      'ai-overview-status',
      data.status === 'running'
        ? 'BERJALAN'
        : data.status === 'paused'
          ? 'DIJEDA'
          : data.status === 'coverage_pending'
            ? 'VALIDASI'
            : 'BELUM AKTIF',
    );
    setText('ai-overview-updated', updated);
    setText('ai-overview-coverage', historyValid ? `${history.toFixed(1)} TAHUN` : 'BELUM LULUS');
    setText('ai-overview-candidate', candidate ? candidate.name : '—');
    setText(
      'ai-indicator-note',
      Number.isSafeInteger(availableIndicators)
        ? `${count(availableIndicators)} definisi indikator OHLCV tervalidasi; setiap indikator diuji sekali pada baseline Single sebelum pencarian kombinasi. Funding/OI dan MVRV dikecualikan karena histori input point-in-time belum tersedia.`
        : 'Katalog mengikuti seluruh definisi indikator OHLCV yang didukung runtime; input eksternal point-in-time yang belum tersedia dikecualikan.',
    );
    setText('ai-status-title', isStale ? 'Menampilkan ringkasan tersimpan.' : title);
    setText(
      'ai-status-note',
      isStale ? 'Koneksi snapshot gagal; menampilkan salinan terakhir yang tersedia.' : note,
    );
    setText('ai-updated', `PEMBARUAN TERAKHIR · ${updated}${isStale ? ' · SALINAN CACHE' : ''}`);
    setText('ai-history-years', historyValid ? `${history.toFixed(1)} th` : '—');
    setText(
      'ai-history-note',
      historyValid
        ? `${count(data.coverage.candles)} candle lengkap · ${date(data.coverage.testStart)}—${date(data.coverage.testEnd)}`
        : 'Menunggu validasi minimal 5 tahun',
    );
    setText('ai-trials', count(data.search.trialsTested));
    setText(
      'ai-trials-note',
      `${data.search.candidatesInStage} kandidat di tahap ${data.search.stage}`,
    );
    setText('ai-best-candidate', candidate ? candidate.name : '—');
    setText(
      'ai-cycle-chip',
      data.status === 'running'
        ? `TAHAP ${data.search.stage.toUpperCase()}`
        : data.status === 'coverage_pending'
          ? 'VALIDASI DATA'
          : data.status === 'paused'
            ? 'DIJEDA'
            : 'BELUM AKTIF',
    );
    updateStages(data.search.stage, data.status);
    renderLeaderboard(data.leaderboard);
  };
  const renderFailure = () => {
    setText('ai-overview-status', 'TIDAK TERSEDIA');
    setText('ai-status-title', 'Snapshot sementara tidak dapat dibaca.');
    setText(
      'ai-status-note',
      'Coba perbarui beberapa saat lagi. Tidak ada data performa yang dibuat atau diperkirakan.',
    );
    setText('ai-cycle-chip', 'KONEKSI GAGAL');
    setEmpty('Ringkasan belum dapat dimuat.', 'Periksa koneksi lalu gunakan Perbarui ringkasan.');
  };
  const load = async (manual = false) => {
    if (inFlight) return;
    if (manual && Date.now() - lastRequestAt < 4_000) {
      setText('ai-status-note', 'Tunggu beberapa detik sebelum meminta snapshot lagi.');
      return;
    }
    inFlight = true;
    lastRequestAt = Date.now();
    if (refreshButton) {
      refreshButton.disabled = true;
      refreshButton.setAttribute('aria-busy', 'true');
      refreshButton.textContent = 'Memuat…';
    }
    try {
      const response = await fetch(endpoint, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      const payload = await response.json();
      if (
        !response.ok ||
        !payload ||
        payload.schemaVersion !== 1 ||
        !Array.isArray(payload.leaderboard)
      )
        throw new Error('Snapshot tidak valid.');
      render(payload, response.headers.get('X-BitPulse-Stale') === '1');
    } catch {
      renderFailure();
    } finally {
      inFlight = false;
      if (refreshButton) {
        refreshButton.disabled = false;
        refreshButton.removeAttribute('aria-busy');
        refreshButton.textContent = 'Perbarui ringkasan';
      }
    }
  };

  if (refreshButton) refreshButton.addEventListener('click', () => load(true));
  load(false);
})();
