'use strict';

(() => {
  const limit = 50;
  let offset = 0;
  let total = 0;
  let busy = false;
  let lastLoadedAt = 0;
  const byId = (id) => document.getElementById(id);
  const count = (n) => new Intl.NumberFormat('id-ID').format(n);
  const pct = (n) => (n === null ? '—' : `${n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`);
  const date = (value) => {
    if (!value || !Number.isFinite(Date.parse(value))) return '—';
    return new Intl.DateTimeFormat('id-ID', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(new Date(value));
  };
  const cell = (row, text, className = '') => {
    const td = document.createElement('td');
    td.textContent = text;
    if (className) td.className = className;
    row.append(td);
  };
  const render = (data, stale) => {
    total = data.totalCandidates;
    byId('ai-archive-total').textContent = `${count(total)} PENGUJIAN TERCATAT`;
    byId('ai-archive-note').textContent =
      `${data.notice}${stale ? ' Menampilkan salinan cache.' : ''}`;
    const body = byId('ai-archive-body');
    const fragment = document.createDocumentFragment();
    if (!data.candidates.length) {
      const row = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 10;
      td.className = 'ai-empty-cell';
      td.textContent = 'Belum ada pengujian di arsip.';
      row.append(td);
      fragment.append(row);
    }
    for (const item of data.candidates) {
      const row = document.createElement('tr');
      cell(row, date(item.createdAt));
      cell(row, item.interval || '1d');
      cell(
        row,
        `${item.name} · ${item.family.toUpperCase()} · ${JSON.stringify(item.configuration)}`,
        'ai-archive-config',
      );
      cell(
        row,
        item.status === 'qualified'
          ? 'LOLOS'
          : item.status === 'below_minimum_trades'
            ? 'DI BAWAH MINIMUM TRADE'
            : 'TIDAK DAPAT DIHITUNG',
        'ai-archive-status',
      );
      cell(row, pct(item.returnPct));
      cell(row, pct(item.benchmarkPct));
      cell(row, pct(item.maxDrawdownPct));
      cell(row, pct(item.outOfSamplePct));
      cell(row, item.score === null ? '—' : item.score.toFixed(3));
      cell(row, item.trades === null ? '—' : count(item.trades));
      fragment.append(row);
    }
    body.replaceChildren(fragment);
    const end = Math.min(offset + data.returned, total);
    byId('ai-archive-page').textContent = total
      ? `${count(offset + 1)}–${count(end)} dari ${count(total)}`
      : '0–0 dari 0';
    byId('ai-archive-prev').disabled = offset === 0;
    byId('ai-archive-next').disabled = !data.hasNext;
  };
  const load = async () => {
    if (busy || document.visibilityState !== 'visible') return;
    busy = true;
    try {
      const interval = byId('ai-archive-timeframe-filter')?.value || 'all';
      const response = await fetch(
        `/api/ai-backtest-trials?limit=${limit}&offset=${offset}&interval=${encodeURIComponent(interval)}`,
        {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
        },
      );
      const data = await response.json();
      if (
        !response.ok ||
        data.schemaVersion !== 1 ||
        !Array.isArray(data.candidates) ||
        !Number.isSafeInteger(data.totalCandidates) ||
        data.offset !== offset ||
        data.returned !== data.candidates.length ||
        data.returned > limit
      )
        throw new Error('invalid archive');
      render(data, response.headers.get('X-BitPulse-Stale') === '1');
      lastLoadedAt = Date.now();
    } catch {
      byId('ai-archive-total').textContent = 'ARSIP SEMENTARA TIDAK TERSEDIA';
      byId('ai-archive-note').textContent =
        'Arsip tidak dapat dimuat sekarang. Tidak ada hasil yang dipotong atau direka; coba lagi pada siklus berikutnya.';
      if (total === 0) {
        const td = document.createElement('td');
        td.colSpan = 10;
        td.className = 'ai-empty-cell';
        td.textContent = 'Arsip pengujian belum dapat dimuat.';
        const row = document.createElement('tr');
        row.append(td);
        byId('ai-archive-body').replaceChildren(row);
      }
    } finally {
      busy = false;
    }
  };
  byId('ai-archive-prev')?.addEventListener('click', () => {
    offset = Math.max(0, offset - limit);
    load();
  });
  byId('ai-archive-next')?.addEventListener('click', () => {
    offset = Math.min(Math.max(0, total - 1), offset + limit);
    load();
  });
  byId('ai-archive-timeframe-filter')?.addEventListener('change', () => {
    offset = 0;
    total = 0;
    load();
  });
  load();
  window.setInterval(() => {
    if (document.visibilityState === 'visible') load();
  }, 60_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastLoadedAt >= 60_000) load();
  });
})();
