(() => {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const byId = (id) => document.getElementById(id);
  const STORAGE_KEY = 'bitpulse.research.v1';
  const TF_MS = {
    '1m': 60_000,
    '5m': 300_000,
    '15m': 900_000,
    '30m': 1_800_000,
    '60m': 3_600_000,
    '4h': 14_400_000,
    '1d': 86_400_000,
  };
  const TF_LABEL = { '60m': '1h' };
  const History = window.BitPulseHistory;
  const Indicators = window.BitPulseIndicators;
  const StrategyRuntime = window.BitPulseStrategy;
  const BacktestEngine = window.BitPulseBacktestEngine;
  const PAGE_SIZE = 500;
  const MAX_HISTORY_CANDLES = 200_000;
  const MAX_CANDLE_REQUESTS_PER_RANGE = 500;
  const MAX_CANDLE_REQUESTS_PER_RUN = 500;
  const STRATEGY_REQUEST_RESERVE = 20;
  const DAY_MS = 86_400_000;
  const REQUEST_GAP_MS = 100;
  const DEFAULT_RETRY_AFTER_MS = 60_000;
  const MAX_RETRY_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
  const inputIds = ['capital-input', 'lookback-years', 'fee-input', 'slippage-input'];
  const els = {
    stamp: $('#as-of'),
    body: $('#universe-body'),
    note: $('#refresh-note'),
    count: $('#pair-count'),
    pair: $('#pair-select'),
    family: $('#strategy-family'),
    strategy: $('#strategy-select'),
    params: $('#strategy-params'),
    signalTF: $('#signal-tf'),
    confirmTF: $('#confirm-tf'),
    lookback: $('#lookback-years'),
    periodNote: $('#period-note'),
    form: $('.research-form'),
    run: $('#run-button'),
    results: $('#results-content'),
    period: $('#result-period'),
    toast: $('#toast'),
    signal: $('#signal-note'),
  };

  let markets = [];
  let marketFetchedAt = null;
  let marketBusy = false;
  let backtestBusy = false;
  let toastTimer;
  let signalRequestId = 0;
  let nextApiRequestAt = 0;
  let apiRequestQueue = Promise.resolve();
  let apiBlockedUntil = 0;
  let apiBlockedStatus = 429;
  const candleCache = new Map();
  const saved = readSaved();

  function readSaved() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    } catch {
      return {};
    }
  }
  function persistInput(id, value) {
    saved[id] = value;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch {
      /* Storage unavailable. */
    }
  }
  function announce(message) {
    els.toast.textContent = message;
    els.toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      els.toast.hidden = true;
    }, 5000);
  }
  function escapeHTML(value) {
    const node = document.createElement('span');
    node.textContent = String(value);
    return node.innerHTML;
  }
  function formatPrice(value) {
    return new Intl.NumberFormat('en-US', { maximumSignificantDigits: 8 }).format(value);
  }
  function formatUSDT(value) {
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value);
  }
  function formatVolume(value) {
    return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(
      value,
    );
  }
  function labelTF(tf) {
    return TF_LABEL[tf] || tf;
  }
  function sleep(ms) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
  }
  function retryAfterMs(value) {
    if (value == null || !String(value).trim()) return DEFAULT_RETRY_AFTER_MS;
    const text = String(value).trim();
    const seconds = Number(text);
    if (Number.isFinite(seconds) && seconds >= 0)
      return Math.min(MAX_RETRY_AFTER_MS, Math.max(1000, Math.ceil(seconds * 1000)));
    const timestamp = Date.parse(text);
    if (Number.isFinite(timestamp))
      return Math.min(MAX_RETRY_AFTER_MS, Math.max(1000, timestamp - Date.now()));
    return DEFAULT_RETRY_AFTER_MS;
  }
  function rateLimitError(
    status = apiBlockedStatus,
    retryAfter = null,
    cooldownUntil = apiBlockedUntil,
  ) {
    const error = new Error('MEXC rate limit cooldown is active.');
    error.status = status;
    error.retryAfter = retryAfter;
    error.cooldownUntil = cooldownUntil;
    return error;
  }
  async function scheduleApiRequest(request) {
    const previous = apiRequestQueue;
    let release;
    apiRequestQueue = new Promise((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      if (apiBlockedUntil > Date.now()) throw rateLimitError();
      if (apiBlockedUntil) apiBlockedUntil = 0;
      const delay = Math.max(0, nextApiRequestAt - Date.now());
      if (delay) await sleep(delay);
      if (apiBlockedUntil > Date.now()) throw rateLimitError();
      nextApiRequestAt = Date.now() + REQUEST_GAP_MS;
      return await request();
    } finally {
      release();
    }
  }

  function setMarketState(state, message) {
    els.body.setAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
    els.note.setAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
    els.note.textContent = message;
  }
  function showTableMessage(title, detail = '') {
    const row = document.createElement('tr');
    row.className = 'empty-data-row';
    const cell = document.createElement('td');
    cell.colSpan = 6;
    const heading = document.createElement('strong');
    heading.textContent = title;
    cell.append(heading);
    if (detail) {
      const text = document.createElement('span');
      text.textContent = detail;
      cell.append(text);
    }
    row.append(cell);
    els.body.replaceChildren(row);
  }

  function apiFailureMessage(error) {
    if (error.status === 500)
      return 'Endpoint data tidak aktif pada hosting ini (HTTP 500). Deployment harus menjalankan fungsi server-side /api/mexc.';
    if (error.status === 418 || error.status === 429) {
      const until = Number(error.cooldownUntil || apiBlockedUntil) || Date.now();
      const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      const wait = seconds >= 60 ? `sekitar ${Math.ceil(seconds / 60)} menit` : `${seconds} detik`;
      const reason =
        error.status === 418 ? 'MEXC menahan sementara IP ini' : 'Batas request MEXC tercapai';
      return `${reason} (HTTP ${error.status}). Semua request dihentikan; coba lagi setelah ${new Date(until).toLocaleTimeString('id-ID')} (${wait}).`;
    }
    return error.message || 'Permintaan data MEXC gagal.';
  }

  function renderMarkets() {
    if (!markets.length) {
      showTableMessage('Data pasar tidak tersedia');
      els.count.textContent = '0 PAIR';
      return;
    }
    const rows = markets.map((market, index) => {
      const row = document.createElement('tr');
      row.className = 'market-row';
      const values = [
        String(index + 1),
        market.symbol.replace(/USDT$/, ' / USDT'),
        formatPrice(market.lastPrice),
        `${market.priceChangePercent >= 0 ? '+' : ''}${market.priceChangePercent.toFixed(2)}%`,
        `${formatVolume(market.quoteVolume)} USDT`,
      ];
      values.forEach((value, cellIndex) => {
        const cell = document.createElement('td');
        cell.textContent = value;
        if (cellIndex === 0) cell.className = 'rank-cell';
        if (cellIndex >= 2) cell.classList.add('number-cell');
        if (cellIndex === 3)
          cell.classList.add(market.priceChangePercent >= 0 ? 'positive' : 'negative');
        row.append(cell);
      });
      const actionCell = document.createElement('td');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'select-pair';
      button.textContent = els.pair.value === market.symbol ? 'Dipilih' : 'Pilih';
      button.setAttribute('aria-label', `Pilih ${market.symbol} untuk riset`);
      button.addEventListener('click', () => selectPair(market.symbol));
      actionCell.append(button);
      row.append(actionCell);
      return row;
    });
    els.body.replaceChildren(...rows);
    els.count.textContent = `${markets.length} PAIR`;
  }

  function selectPair(symbol) {
    els.pair.value = symbol;
    renderMarkets();
    updateReady();
    els.signal.textContent = `${symbol} dipilih untuk pengujian ${labelTF(els.signalTF.value)} / ${labelTF(els.confirmTF.value)}.`;
    updateSelectedSignal();
  }

  async function fetchJSON(url) {
    return scheduleApiRequest(async () => {
      const response = await fetch(url, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      const raw = await response.text();
      let data = {};
      try {
        data = raw ? JSON.parse(raw) : {};
      } catch {
        /* Non-JSON hosting error. */
      }
      if (!response.ok) {
        if (response.status === 418 || response.status === 429) {
          const retryAfter = response.headers.get('Retry-After');
          apiBlockedUntil = Date.now() + retryAfterMs(retryAfter);
          apiBlockedStatus = response.status;
          throw rateLimitError(response.status, retryAfter, apiBlockedUntil);
        }
        const error = new Error(
          data.error ||
            (response.status === 500
              ? 'API endpoint returned HTTP 500.'
              : `HTTP ${response.status}`),
        );
        error.status = response.status;
        error.retryAfter = response.headers.get('Retry-After');
        throw error;
      }
      return data;
    });
  }

  async function fetchPagedJSON(url) {
    return fetchJSON(url);
  }

  async function loadMarkets() {
    if (marketBusy) return;
    marketBusy = true;
    if (!markets.length) {
      setMarketState('loading', 'Mengambil ticker Spot MEXC…');
      showTableMessage('Mengambil data pasar', 'Menunggu respons MEXC.');
    } else setMarketState('loading', 'Memperbarui snapshot ticker MEXC…');
    try {
      const data = await fetchJSON('/api/mexc?kind=markets');
      markets = Array.isArray(data.markets) ? data.markets : [];
      marketFetchedAt = data.fetchedAt;
      renderMarkets();
      const currentPair = els.pair.value;
      els.pair.replaceChildren(
        new Option('Pilih pair', ''),
        ...markets.map((market) => new Option(market.symbol, market.symbol)),
      );
      els.pair.disabled = markets.length === 0;
      if (currentPair && markets.some((market) => market.symbol === currentPair))
        els.pair.value = currentPair;
      else if (currentPair) {
        els.pair.value = '';
        els.signal.textContent = 'Pair tidak lagi berada dalam universe top-50 terkini.';
      }
      if (!markets.length)
        setMarketState(
          'empty',
          'MEXC tidak mengembalikan pair USDT yang memenuhi kriteria volume.',
        );
      else {
        const time = new Date(data.fetchedAt).toLocaleString('id-ID');
        setMarketState(
          'ready',
          `Sumber: ${data.source}. Snapshot ${time}; diurutkan berdasarkan quote volume USDT.`,
        );
        els.stamp.textContent = `MEXC · ${time}`;
      }
      renderMarkets();
    } catch (error) {
      const detail = apiFailureMessage(error);
      setMarketState('error', `Gagal mengambil MEXC: ${detail}`);
      if (!markets.length) showTableMessage('Endpoint data tidak tersedia', detail);
      announce(`MEXC: ${detail}`);
    } finally {
      marketBusy = false;
      updateReady();
    }
  }

  function currentFamily() {
    return byId('strategy-family')?.value || 'single';
  }
  function singleDefinitions() {
    const combined = [...(Indicators.definitions || []), ...(Indicators.singleDefinitions || [])];
    const seen = new Set();
    return combined.filter(
      (item) => item && item.family !== 'double' && !seen.has(item.id) && seen.add(item.id),
    );
  }
  function componentDefinitions() {
    return StrategyRuntime?.availableDefinitions?.() || singleDefinitions();
  }
  function configFrom(container) {
    return Object.fromEntries(
      [...container.querySelectorAll('[data-param]')].map((input) => [
        input.dataset.param,
        input.tagName === 'SELECT' ? input.value : Number(input.value),
      ]),
    );
  }
  function selectedStrategyConfig() {
    return configFrom(els.params);
  }
  function buildStrategySpec() {
    const family = currentFamily();
    if (family === 'single')
      return { family, id: els.strategy.value, config: selectedStrategyConfig() };
    const components = [...byId('composition-components').querySelectorAll('[data-component]')].map(
      (select) => ({
        id: select.value,
        config: configFrom(byId(`component-${select.dataset.component}-params`)),
      }),
    );
    return { family, operator: byId('composition-operator').value, components };
  }
  function renderSelectField(container, field, id, storageKey, defaultValue) {
    const wrap = document.createElement('div');
    const label = document.createElement('label');
    label.className = 'field-label';
    label.htmlFor = id;
    label.textContent = field.label;
    let input;
    if (field.type === 'select' && Array.isArray(field.options)) {
      input = document.createElement('select');
      for (const option of field.options) {
        const value = typeof option === 'object' ? option.value : option;
        const text = typeof option === 'object' ? option.label : option;
        input.add(new Option(text, String(value)));
      }
      input.value = String(saved[storageKey] ?? defaultValue);
    } else {
      input = document.createElement('input');
      input.type = 'number';
      input.min = String(field.min);
      input.max = String(field.max);
      input.step = String(field.step);
      input.required = true;
      input.value = String(saved[storageKey] ?? defaultValue);
    }
    input.id = id;
    input.dataset.param = field.id;
    input.addEventListener('input', () => {
      persistInput(storageKey, input.value);
      syncStrategyRule();
      updateReady();
    });
    input.addEventListener('change', () => {
      persistInput(storageKey, input.value);
      syncStrategyRule();
      updateReady();
      updateSelectedSignal();
    });
    wrap.append(label, input);
    container.append(wrap);
  }
  function renderComponentControls() {
    const target = byId('composition-components');
    const count = currentFamily() === 'double' ? 2 : 3;
    const choices = componentDefinitions();
    const available = choices.filter((item) => item.supported !== false);
    const fragment = document.createDocumentFragment();
    for (let index = 0; index < count; index += 1) {
      const card = document.createElement('div');
      card.className = 'component-config';
      const label = document.createElement('label');
      label.className = 'field-label';
      label.htmlFor = `component-${index}`;
      label.textContent = `Indikator ${index + 1}`;
      const select = document.createElement('select');
      select.id = `component-${index}`;
      select.dataset.component = String(index);
      select.add(new Option('Pilih indikator', ''));
      for (const item of available) select.add(new Option(item.name, item.id));
      const savedId = saved[`composition-${currentFamily()}-${index}`];
      const defaultId = available[Math.min(index, available.length - 1)]?.id || '';
      select.value = savedId && available.some((item) => item.id === savedId) ? savedId : defaultId;
      select.addEventListener('change', () => {
        persistInput(`composition-${currentFamily()}-${index}`, select.value);
        renderComponentControls();
        syncStrategyRule();
        updateReady();
        updateSelectedSignal();
      });
      const params = document.createElement('div');
      params.id = `component-${index}-params`;
      params.className = 'component-params';
      const definition = Indicators.getDefinition(select.value);
      if (definition) {
        for (const field of definition.fields) {
          const key = `param-composition-${index}-${definition.id}-${field.id}`;
          renderSelectField(
            params,
            field,
            `component-${index}-param-${field.id}`,
            key,
            field.value,
          );
        }
      }
      card.append(label, select, params);
      fragment.append(card);
    }
    target.replaceChildren(fragment);
    const operator = byId('composition-operator');
    operator.value = saved[`composition-${currentFamily()}-operator`] || 'and';
  }
  function renderSingleOptions() {
    const current = els.strategy.value || saved.strategy;
    const select = els.strategy;
    select.replaceChildren(new Option('Pilih satu indikator', ''));
    const groups = [
      ['Single · sinyal OHLCV', singleDefinitions()],
      ['Double · tren & moving average', Indicators.doubleDefinitions || []],
    ];
    for (const [name, definitions] of groups) {
      if (!definitions.length) continue;
      const group = document.createElement('optgroup');
      group.label = name;
      for (const item of definitions) {
        const option = new Option(
          item.supported === false ? `${item.name} · data tidak tersedia` : item.name,
          item.id,
        );
        option.disabled = item.supported === false;
        group.append(option);
      }
      select.append(group);
    }
    select.value = current && Indicators.getDefinition(current) ? current : '';
  }
  function renderStrategyParams() {
    const isSingle = currentFamily() === 'single';
    const label = byId('strategy-label');
    const composition = byId('composition-controls');
    label.hidden = !isSingle;
    els.strategy.hidden = !isSingle;
    els.strategy.disabled = !isSingle;
    els.strategy.required = isSingle;
    els.params.hidden = !isSingle;
    composition.hidden = isSingle;
    if (!isSingle) {
      els.params.replaceChildren();
      renderComponentControls();
      byId('strategy-family-note').textContent =
        'Pilih indikator dan AND/OR. Entry/exit diturunkan dari perubahan status bullish; timeframe konfirmasi memakai status gabungan yang sama.';
      syncStrategyRule();
      updateReady();
      updateSelectedSignal();
      return;
    }
    renderSingleOptions();
    const strategy = els.strategy.value;
    const definition = Indicators.getDefinition(strategy);
    if (!strategy || !definition) {
      els.params.replaceChildren();
      els.signal.textContent = 'Pilih indikator untuk melihat aturan dan parameter sinyal.';
      updateReady();
      return;
    }
    const fragment = document.createDocumentFragment();
    const rule = document.createElement('p');
    rule.className = 'strategy-rule';
    rule.textContent = `${definition.rule} Sinyal ${labelTF(els.signalTF.value)} pada close; konfirmasi arah ${labelTF(els.confirmTF.value)} dengan kondisi bullish indikator yang sama. Fill hipotetis pada open candle berikutnya.`;
    fragment.append(rule);
    for (const field of definition.fields) {
      const storageKey = `param-${strategy}-${field.id}`;
      const legacyValue =
        strategy === 'sma' || strategy === 'rsi' ? saved[`param-${field.id}`] : undefined;
      renderSelectField(
        fragment,
        field,
        `param-${field.id}`,
        storageKey,
        legacyValue ?? field.value,
      );
    }
    els.params.replaceChildren(fragment);
    syncStrategyRule();
    updateReady();
    updateSelectedSignal();
  }

  function strategyParametersText(definition, container = els.params) {
    return definition.fields
      .map((field) => {
        const input = container.querySelector(`[data-param="${field.id}"]`);
        return `${field.label}: ${input?.value.trim() || '—'}`;
      })
      .join('; ');
  }

  function selectedStrategyLabel() {
    const spec = buildStrategySpec();
    const description = StrategyRuntime?.describeSpec?.(spec);
    if (spec?.family === 'single') {
      const definition = Indicators.getDefinition(spec.id);
      return definition
        ? `${definition.name} (${strategyParametersText(definition)})`
        : 'Indikator belum dipilih';
    }
    return description?.name || 'Strategi komposit';
  }

  function syncStrategyRule() {
    if (currentFamily() !== 'single') {
      const rule = byId('composition-rule');
      if (rule) rule.textContent = StrategyRuntime?.describeSpec?.(buildStrategySpec())?.rule || '';
      return;
    }
    const rule = els.params.querySelector('.strategy-rule');
    if (!rule || !els.strategy.value) return;
    const definition = Indicators.getDefinition(els.strategy.value);
    if (!definition) return;
    rule.textContent = `${definition.rule} Parameter aktif: ${strategyParametersText(definition)}. Sinyal ${labelTF(els.signalTF.value)} pada close; konfirmasi arah ${labelTF(els.confirmTF.value)} dengan kondisi bullish indikator yang sama. Fill hipotetis pada open candle berikutnya.`;
  }

  function inputs() {
    return {
      capital: Number(byId('capital-input').value),
      years: Number(els.lookback.value),
      fee: Number(byId('fee-input').value),
      slippage: Number(byId('slippage-input').value),
    };
  }
  function parametersValid() {
    const spec = buildStrategySpec();
    if (!StrategyRuntime || !spec) return false;
    const parameterInputs = [
      ...els.params.querySelectorAll('[data-param]'),
      ...byId('composition-components').querySelectorAll('[data-param]'),
    ];
    if (parameterInputs.some((input) => input.value.trim() === '')) return false;
    return StrategyRuntime.validateSpec(spec).valid;
  }
  function timeframeValid() {
    return TF_MS[els.signalTF.value] && TF_MS[els.confirmTF.value] >= TF_MS[els.signalTF.value];
  }
  function estimatedWindow(years, signalTF, confirmTF, warmup = 0) {
    const duration = 365.2425 * 24 * 60 * 60 * 1000 * years;
    const signalBars = Math.ceil(duration / TF_MS[signalTF]) + warmup + 2;
    const confirmBars = Math.ceil(duration / TF_MS[confirmTF]) + warmup + 2;
    return {
      signalBars,
      confirmBars,
      totalBars: signalBars + confirmBars,
      pages: Math.ceil(signalBars / PAGE_SIZE) + Math.ceil(confirmBars / PAGE_SIZE),
    };
  }
  function currentWarmup() {
    const spec = buildStrategySpec();
    return StrategyRuntime.validateSpec(spec).valid ? StrategyRuntime.requiredWarmup(spec) : 202;
  }
  function periodFits(years, signalTF, confirmTF) {
    return (
      estimatedWindow(years, signalTF, confirmTF, currentWarmup()).totalBars <= MAX_HISTORY_CANDLES
    );
  }
  function strategyReady() {
    return parametersValid() && (currentFamily() !== 'single' || !!els.strategy.value);
  }
  function isValid() {
    if (byId('market-type')?.value === 'futures') return !!window.BitPulseFuturesUI?.ready();
    if (!markets.length || !els.pair.value || !strategyReady() || !timeframeValid()) return false;
    if (inputIds.some((id) => byId(id).value.trim() === '')) return false;
    const value = inputs();
    return (
      value.capital > 0 &&
      Number.isFinite(value.capital) &&
      [0.25, 0.5, 1, 3, 5].includes(value.years) &&
      periodFits(value.years, els.signalTF.value, els.confirmTF.value) &&
      Number.isFinite(value.fee) &&
      value.fee >= 0 &&
      value.fee <= 5 &&
      Number.isFinite(value.slippage) &&
      value.slippage >= 0 &&
      value.slippage <= 5
    );
  }
  function updateReady() {
    if (!els.run) return;
    if (els.signalTF && els.confirmTF) {
      const signalDuration = TF_MS[els.signalTF.value];
      const confirmDuration = TF_MS[els.confirmTF.value];
      const invalid = confirmDuration < signalDuration;
      const message = invalid
        ? 'Timeframe konfirmasi harus sama atau lebih tinggi daripada timeframe sinyal.'
        : `Konfirmasi ${labelTF(els.confirmTF.value)} hanya memakai candle yang sudah selesai.`;
      els.confirmTF.setCustomValidity(invalid ? message : '');
      const hint = byId('tf-note');
      if (hint) {
        hint.textContent = message;
        hint.classList.toggle('invalid-note', invalid);
      }
    }
    if (byId('market-type')?.value === 'futures') {
      els.run.disabled = backtestBusy || !isValid();
      return;
    }
    const years = Number(els.lookback.value);
    const signalTF = els.signalTF.value;
    const confirmTF = els.confirmTF.value;
    for (const option of els.lookback.options)
      option.disabled = !periodFits(Number(option.value), signalTF, confirmTF);
    const estimate = estimatedWindow(years, signalTF, confirmTF, currentWarmup());
    if (els.periodNote) {
      if (estimate.totalBars > MAX_HISTORY_CANDLES)
        els.periodNote.textContent = `${labelTF(signalTF)} + ${labelTF(confirmTF)} pada ${years} tahun memerlukan sekitar ${new Intl.NumberFormat('id-ID').format(estimate.totalBars)} candle. Batas run ${new Intl.NumberFormat('id-ID').format(MAX_HISTORY_CANDLES)}; pilih periode lebih pendek atau timeframe lebih tinggi.`;
      else
        els.periodNote.textContent = `Perkiraan ${new Intl.NumberFormat('id-ID').format(estimate.totalBars)} candle · ±${estimate.pages} halaman MEXC. Awal menyesuaikan histori tersedia; gap internal atau data akhir yang tidak lengkap tetap ditolak.`;
    }
    els.run.disabled = backtestBusy || !isValid();
  }

  function calculateSignals(candles, strategy, config) {
    return StrategyRuntime.calculateSignals(candles, strategy, config);
  }

  async function loadCandles(symbol, interval, limit = PAGE_SIZE) {
    const key = `${symbol}:${interval}:latest:${limit}`;
    if (candleCache.has(key)) return candleCache.get(key);
    const url = `/api/mexc?kind=klines&symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&limit=${limit}`;
    const data = await fetchJSON(url);
    const duration = TF_MS[interval];
    const now = Date.now();
    const candles = data.candles
      .filter((candle) => candle.closeTime < now && candle.time + duration <= now)
      .sort((a, b) => a.time - b.time);
    const result = { candles, source: data.source, fetchedAt: data.fetchedAt, interval };
    candleCache.set(key, result);
    return result;
  }

  function calendarStart(endTime, years, duration) {
    const date = new Date(endTime);
    date.setUTCFullYear(date.getUTCFullYear() - years);
    return Math.floor(date.getTime() / duration) * duration;
  }
  function periodBounds(years, interval, warmup) {
    const duration = TF_MS[interval];
    const endOpen = Math.floor(Date.now() / duration) * duration - duration;
    const backtestStart = calendarStart(endOpen, years, duration);
    return {
      backtestStart,
      endOpen,
      signalStart: backtestStart - (warmup + 2) * duration,
      endTime: endOpen + duration - 1,
    };
  }
  async function loadCandleRange(symbol, interval, startTime, endTime, onProgress, requestBudget) {
    return History.loadCandleRange({
      symbol,
      interval,
      startTime,
      endTime,
      duration: TF_MS[interval],
      pageSize: PAGE_SIZE,
      maxCandles: MAX_HISTORY_CANDLES,
      maxRequests: MAX_CANDLE_REQUESTS_PER_RANGE,
      requestBudget,
      storage: window.BitPulseCandleStore,
      cache: candleCache,
      onProgress,
      requestPage: (cursor, rangeEnd, limit) => {
        const url = `/api/mexc?kind=klines&symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}&limit=${limit}&startTime=${cursor}&endTime=${rangeEnd}`;
        return fetchPagedJSON(url);
      },
    });
  }

  function assertValidCandles(candles, interval, label) {
    const duration = TF_MS[interval];
    for (let i = 0; i < candles.length; i += 1) {
      const c = candles[i];
      if (
        ![c.time, c.open, c.high, c.low, c.close, c.closeTime].every(Number.isFinite) ||
        c.time % duration !== 0 ||
        c.open <= 0 ||
        c.close <= 0 ||
        c.low <= 0 ||
        c.high < Math.max(c.open, c.close) ||
        c.low > Math.min(c.open, c.close) ||
        c.high < c.low
      )
        throw new Error(`OHLC atau waktu candle ${label} tidak valid.`);
      if (i > 0 && c.time - candles[i - 1].time !== duration)
        throw new Error(
          `Gap candle ${label} antara ${new Date(candles[i - 1].time).toLocaleString('id-ID')} dan ${new Date(c.time).toLocaleString('id-ID')}; rentang ditolak.`,
        );
    }
  }

  function confirmationStates(candles, strategy, config) {
    return calculateSignals(candles, strategy, config).bullish;
  }

  function downsampleEquity(equity, maxPoints = 1600) {
    if (equity.length <= maxPoints) return equity;
    const result = [equity[0]];
    const bucketCount = Math.floor((maxPoints - 2) / 2);
    const bucketSize = (equity.length - 2) / bucketCount;
    for (let bucket = 0; bucket < bucketCount; bucket += 1) {
      const start = 1 + Math.floor(bucket * bucketSize);
      const end = Math.min(equity.length - 1, 1 + Math.floor((bucket + 1) * bucketSize));
      let minIndex = start;
      let maxIndex = start;
      for (let i = start + 1; i < end; i += 1) {
        if (equity[i].value < equity[minIndex].value) minIndex = i;
        if (equity[i].value > equity[maxIndex].value) maxIndex = i;
      }
      if (minIndex !== maxIndex)
        result.push(
          ...(minIndex < maxIndex
            ? [equity[minIndex], equity[maxIndex]]
            : [equity[maxIndex], equity[minIndex]]),
        );
      else result.push(equity[minIndex]);
    }
    result.push(equity.at(-1));
    return result;
  }
  function makeEquityChart(equity, symbol) {
    const width = 900;
    const height = 230;
    const pad = 18;
    const pointsData = downsampleEquity(equity);
    const values = pointsData.map((p) => p.value);
    const low = Math.min(...values);
    const span = Math.max(...values) - low || 1;
    const points = pointsData
      .map(
        (p, i) =>
          `${(pad + (i / Math.max(1, pointsData.length - 1)) * (width - 2 * pad)).toFixed(1)},${(height - pad - ((p.value - low) / span) * (height - 2 * pad)).toFixed(1)}`,
      )
      .join(' ');
    return `<svg class="equity-chart" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="equity-title equity-description" preserveAspectRatio="none"><title id="equity-title">Kurva ekuitas ${escapeHTML(symbol)}</title><desc id="equity-description">Nilai bergerak dari ${formatUSDT(equity[0].value)} USDT menjadi ${formatUSDT(equity.at(-1).value)} USDT selama periode pengujian.</desc><line x1="${pad}" y1="${height - pad}" x2="${width - pad}" y2="${height - pad}" /><polyline points="${points}" /></svg>`;
  }
  function renderBacktest(
    result,
    sources,
    signalCandles,
    windowStart,
    parameters,
    signalTF,
    confirmTF,
    requestedStart,
    benchmarkWarning = '',
  ) {
    const strategyName = selectedStrategyLabel();
    const tested = signalCandles.slice(windowStart);
    const firstDate = new Date(tested[0].time).toLocaleString('id-ID');
    const lastDate = new Date(tested.at(-1).time).toLocaleString('id-ID');
    const requestedDate = new Date(requestedStart).toLocaleString('id-ID');
    const adjusted = tested[0].time > requestedStart;
    const rClass = result.returnPct >= 0 ? 'positive' : 'negative';
    const benchmark = result.benchmark;
    const bClass = benchmark ? (benchmark.returnPct >= 0 ? 'positive' : 'negative') : '';
    els.period.textContent = `${firstDate} — ${lastDate} · ${tested.length.toLocaleString('id-ID')} candle ${labelTF(signalTF)} / konfirmasi ${labelTF(confirmTF)}${adjusted ? ' · awal disesuaikan' : ''}`;
    const stats = result.tradeStats;
    const money = (value) =>
      value == null ? '—' : `${value > 0 ? '+' : ''}${formatUSDT(value)} USDT`;
    const pct = (value) => (value == null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(2)}%`);
    const pf =
      stats.profitFactor == null
        ? '—'
        : Number.isFinite(stats.profitFactor)
          ? stats.profitFactor.toFixed(2)
          : '∞';
    const duration = (value) => {
      if (value == null) return '—';
      const mins = Math.round(value / 60_000);
      const days = Math.floor(mins / 1440);
      const hours = Math.floor((mins % 1440) / 60);
      const rest = mins % 60;
      return (
        [days ? `${days}h` : '', hours ? `${hours}j` : '', rest ? `${rest}m` : '']
          .filter(Boolean)
          .join(' ') || '<1m'
      );
    };
    const timeUTC = (value) =>
      new Intl.DateTimeFormat('id-ID', {
        timeZone: 'UTC',
        dateStyle: 'short',
        timeStyle: 'short',
      }).format(value);
    const dailyTrades = new Map();
    const dailyRealized = new Map();
    for (const trade of result.tradeLog) {
      const day = new Date(trade.exitTime).toISOString().slice(0, 10);
      dailyTrades.set(day, (dailyTrades.get(day) || 0) + 1);
      dailyRealized.set(day, (dailyRealized.get(day) || 0) + trade.netPnl);
    }
    const dailyRows = result.daily
      .map(
        (day) =>
          `<tr><th scope="row">${day.date}</th><td class="number-cell">${dailyTrades.get(day.date) || 0}</td><td class="number-cell ${(dailyRealized.get(day.date) || 0) >= 0 ? 'positive' : 'negative'}">${money(dailyRealized.get(day.date) || 0)}</td><td class="number-cell ${day.pnl >= 0 ? 'positive' : 'negative'}">${money(day.pnl)}</td><td class="number-cell ${day.percent == null || day.percent >= 0 ? 'positive' : 'negative'}">${pct(day.percent)}</td></tr>`,
      )
      .join('');
    const maxRows = 200;
    const visibleTrades = result.tradeLog.slice(-maxRows).reverse();
    const tradeRows = visibleTrades
      .map(
        (trade) =>
          `<tr><td>${timeUTC(trade.entryTime)}</td><td>${timeUTC(trade.exitTime)}</td><td class="number-cell">${formatPrice(trade.entryPrice)}</td><td class="number-cell">${formatPrice(trade.exitPrice)}</td><td class="number-cell ${trade.netPnl >= 0 ? 'positive' : 'negative'}">${money(trade.netPnl)}</td><td class="number-cell ${trade.netReturnPct >= 0 ? 'positive' : 'negative'}">${pct(trade.netReturnPct)}</td><td>${duration(trade.durationMs)}</td><td>${escapeHTML(trade.exitReason)}</td></tr>`,
      )
      .join('');
    const statsCards = [
      [
        'WIN RATE',
        pct(stats.winRate),
        `${stats.wins} menang · ${stats.losses} rugi · ${stats.breakeven} impas`,
      ],
      ['PROFIT FACTOR', pf, 'total menang net / total rugi net'],
      ['EXPECTANCY', money(stats.averagePnl), 'rata-rata bersih per trade'],
      [
        'RENTETAN RUGI',
        `${stats.maxConsecutiveLosses}`,
        `maksimum · saat ini ${stats.currentLossStreak}`,
      ],
      ['RATA-RATA MENANG', money(stats.averageWin), 'per trade menang'],
      ['RATA-RATA RUGI', money(stats.averageLoss), 'per trade rugi'],
      [
        'MENANG / RUGI TERBESAR',
        `${money(stats.largestWin)} / ${money(stats.largestLoss)}`,
        'net setelah biaya',
      ],
      ['DURASI RATA-RATA', duration(stats.averageDurationMs), 'entry sampai exit'],
    ]
      .map(
        ([label, value, note]) =>
          `<div><span>${label}</span><b>${value}</b><small>${note}</small></div>`,
      )
      .join('');
    const benchmarkText = benchmark
      ? `BTC/USDT Spot · beli sekali pada open UTC ${new Date(benchmark.startTime).toLocaleDateString('id-ID', { timeZone: 'UTC' })}, tahan hingga close UTC ${new Date(benchmark.endTime).toLocaleDateString('id-ID', { timeZone: 'UTC' })}; nilai akhir ${formatUSDT(benchmark.final)} USDT.`
      : `Benchmark BTC/USDT tidak tersedia${benchmarkWarning ? `: ${escapeHTML(benchmarkWarning)}` : ' karena belum ada dua candle harian UTC lengkap yang sebanding'}.`;
    els.results.innerHTML = `<div class="metric-grid"><div><span>RETURN BERSIH</span><b class="${rClass}">${result.returnPct >= 0 ? '+' : ''}${result.returnPct.toFixed(2)}%</b><small>${formatUSDT(result.final)} USDT akhir</small></div><div><span>MAX DRAWDOWN</span><b class="negative">-${result.maxDrawdownPct.toFixed(2)}%</b><small>peak-to-trough</small></div><div><span>TRADE SELESAI</span><b>${result.trades}</b><small>round-trip</small></div><div><span>BTC/USDT · BELI SEKALI</span><b class="${bClass}">${benchmark ? `${benchmark.returnPct >= 0 ? '+' : ''}${benchmark.returnPct.toFixed(2)}%` : '—'}</b><small>${benchmark ? `${formatUSDT(benchmark.final)} USDT akhir` : 'data pembanding tidak tersedia'}</small></div></div><div class="chart-wrap">${makeEquityChart(result.equity, els.pair.value)}</div><p class="chart-text">Ekuitas: ${formatUSDT(parameters.capital)} → ${formatUSDT(result.final)} USDT. ${result.equity.length.toLocaleString('id-ID')} observasi; grafik diringkas untuk tampilan.</p><p class="chart-text">Periode diminta: ${parameters.years} tahun sejak ${escapeHTML(requestedDate)}. Periode aktual: ${escapeHTML(firstDate)}–${escapeHTML(lastDate)}.${adjusted ? ` Awal digeser ke ${escapeHTML(firstDate)} karena data/warm-up sebelumnya tidak tersedia.` : ''}</p><p class="chart-text">${benchmarkText} BTC memakai candle harian UTC; rentang benchmark diselaraskan penuh dan dapat sedikit lebih pendek dari periode strategi. Biaya entry dan penilaian akhir mengikuti fee/slippage input.</p><section class="report-section" aria-labelledby="trade-stats-title"><div class="report-heading"><h3 id="trade-stats-title">Statistik transaksi</h3><span>${result.trades.toLocaleString('id-ID')} trade · net setelah fee/slippage</span></div><div class="report-metrics">${statsCards}</div></section><section class="report-section" aria-labelledby="daily-title"><div class="report-heading"><h3 id="daily-title">Performa harian</h3><span>${result.daily.length.toLocaleString('id-ID')} hari · tanggal UTC</span></div><p class="report-meta">Perubahan ekuitas harian mencakup posisi terbuka mark-to-market; P&amp;L realized menjumlahkan trade yang ditutup pada tanggal tersebut. Hari pertama dibandingkan dengan modal awal.</p><div class="report-scroll" role="region" aria-label="Tabel performa harian, geser horizontal untuk kolom lainnya" tabindex="0"><table class="report-table"><caption class="sr-only">Performa harian dalam UTC, termasuk trade ditutup, realized P&amp;L, perubahan ekuitas, dan persentase.</caption><thead><tr><th scope="col">Tanggal UTC</th><th scope="col" class="number-cell">Trade tutup</th><th scope="col" class="number-cell">Realized P&amp;L</th><th scope="col" class="number-cell">Perubahan ekuitas</th><th scope="col" class="number-cell">Ekuitas %</th></tr></thead><tbody>${dailyRows || '<tr><td colspan="5">Belum ada observasi harian.</td></tr>'}</tbody></table></div></section><section class="report-section" aria-labelledby="journal-title"><div class="report-heading"><h3 id="journal-title">Jurnal trade</h3><span>${result.trades.toLocaleString('id-ID')} total · terbaru di atas</span></div><p class="report-meta">Harga fill sudah memasukkan slippage. P&amp;L dan return bersih memasukkan fee kedua sisi. Waktu jurnal ditampilkan dalam UTC.</p><div class="report-scroll" role="region" aria-label="Jurnal transaksi, geser horizontal untuk kolom lainnya" tabindex="0"><table class="report-table"><caption class="sr-only">Jurnal transaksi dengan waktu, harga fill, P&amp;L bersih, return, durasi, dan alasan keluar.</caption><thead><tr><th scope="col">Masuk UTC</th><th scope="col">Keluar UTC</th><th scope="col" class="number-cell">Harga masuk</th><th scope="col" class="number-cell">Harga keluar</th><th scope="col" class="number-cell">P&amp;L net</th><th scope="col" class="number-cell">Return</th><th scope="col">Durasi</th><th scope="col">Alasan keluar</th></tr></thead><tbody>${tradeRows || '<tr><td colspan="8">Tidak ada trade selesai pada periode ini.</td></tr>'}</tbody></table></div>${result.trades > maxRows ? `<p class="report-meta">Menampilkan ${maxRows} dari ${result.trades.toLocaleString('id-ID')} trade terbaru; seluruh transaksi tetap dihitung dalam metrik.</p>` : ''}</section><p class="result-source">Strategi ${currentFamily().toUpperCase()}: ${escapeHTML(strategyName)}. Sumber candle strategi: ${escapeHTML(sources.signal.source)} (${labelTF(signalTF)}) dan ${escapeHTML(sources.confirm.source)} (${labelTF(confirmTF)}); diambil ${new Date(sources.signal.fetchedAt).toLocaleString('id-ID')}. ${benchmarkText} Sinyal pada close diuji pada open candle berikutnya. Fee ${parameters.fee}% dan slippage ${parameters.slippage}% per sisi. Universe top-50 terkini menimbulkan survivorship bias.</p>`;
  }
  function showBacktestError(message) {
    els.results.innerHTML = `<div class="result-error" role="alert">Backtest tidak tersedia: ${escapeHTML(message)}</div>`;
    els.period.textContent = 'RUN DITOLAK';
    els.signal.textContent = 'Run dihentikan karena API, coverage, atau validasi candle.';
  }

  async function executeBacktest() {
    if (!isValid()) {
      els.form.reportValidity();
      announce('Parameter belum valid untuk periode dan timeframe ini.');
      return;
    }
    backtestBusy = true;
    els.run.disabled = true;
    els.run.setAttribute('aria-busy', 'true');
    els.run.textContent = 'Menyiapkan akuisisi…';
    els.signal.textContent =
      'Mengambil candle historis MEXC; hasil dihitung setelah coverage dan OHLC lolos validasi.';
    try {
      const parameters = inputs();
      const spec = buildStrategySpec();
      const config = currentFamily() === 'single' ? selectedStrategyConfig() : {};
      const signalTF = els.signalTF.value;
      const confirmTF = els.confirmTF.value;
      const warmup = StrategyRuntime.requiredWarmup(spec);
      const signalBounds = periodBounds(parameters.years, signalTF, warmup);
      const confirmBounds = periodBounds(parameters.years, confirmTF, warmup);
      let completedPages = 0;
      const requestBudget = {
        count: 0,
        limit: MAX_CANDLE_REQUESTS_PER_RUN - STRATEGY_REQUEST_RESERVE,
      };
      const onPage = () => {
        completedPages += 1;
        els.run.textContent = `Mengambil data · ${completedPages} request`;
      };
      const [signalData, confirmData] = await Promise.all([
        loadCandleRange(
          els.pair.value,
          signalTF,
          signalBounds.signalStart,
          signalBounds.endTime,
          onPage,
          requestBudget,
        ),
        loadCandleRange(
          els.pair.value,
          confirmTF,
          confirmBounds.signalStart,
          signalBounds.endTime,
          onPage,
          requestBudget,
        ),
      ]);
      const signalCandles = signalData.candles;
      const confirmCandles = confirmData.candles;
      assertValidCandles(signalCandles, signalTF, labelTF(signalTF));
      if (signalTF !== confirmTF)
        assertValidCandles(confirmCandles, confirmTF, `konfirmasi ${labelTF(confirmTF)}`);
      const windowStart = History.findBacktestStartIndex(
        signalCandles,
        confirmCandles,
        signalBounds.backtestStart,
        TF_MS[signalTF],
        TF_MS[confirmTF],
        warmup,
      );
      if (windowStart >= signalCandles.length - 1)
        throw new Error(
          `Histori MEXC yang tersedia belum menyediakan warm-up ${warmup} bar pada timeframe sinyal dan konfirmasi, serta minimal dua candle yang dapat diuji.`,
        );
      let benchmarkCandles = null;
      let benchmarkWarning = '';
      let benchmarkData = null;
      try {
        const actualStart = signalCandles[windowStart].time;
        const actualEnd = signalCandles.at(-1).closeTime;
        requestBudget.limit = Math.min(
          MAX_CANDLE_REQUESTS_PER_RUN,
          requestBudget.count + STRATEGY_REQUEST_RESERVE,
        );
        benchmarkData = await loadCandleRange(
          'BTCUSDT',
          '1d',
          Math.floor(actualStart / DAY_MS) * DAY_MS,
          actualEnd,
          () => {},
          requestBudget,
        );
        assertValidCandles(benchmarkData.candles, '1d', 'benchmark BTC/USDT');
        benchmarkCandles = BacktestEngine.selectBenchmarkCandles(
          benchmarkData.candles,
          actualStart,
          actualEnd,
        );
        if (benchmarkCandles.length < 2) {
          benchmarkCandles = null;
          benchmarkWarning =
            'rentang yang sama belum mencakup dua candle BTC harian UTC yang lengkap';
        }
      } catch (error) {
        benchmarkWarning = apiFailureMessage(error);
      }
      const result = BacktestEngine.runBacktest(
        signalCandles,
        confirmCandles,
        windowStart,
        spec,
        config,
        parameters,
        signalTF,
        confirmTF,
        benchmarkCandles,
      );
      renderBacktest(
        result,
        { signal: signalData, confirm: confirmData },
        signalCandles,
        windowStart,
        parameters,
        signalTF,
        confirmTF,
        signalBounds.backtestStart,
        benchmarkWarning,
      );
      const actualFirst = new Date(signalCandles[windowStart].time).toLocaleString('id-ID');
      const actualLast = new Date(signalCandles.at(-1).time).toLocaleString('id-ID');
      const adjusted = signalCandles[windowStart].time > signalBounds.backtestStart;
      const pagesUsed =
        signalData.requests +
        (signalTF === confirmTF ? 0 : confirmData.requests) +
        (benchmarkData?.requests || 0);
      els.signal.textContent = `${els.pair.value}: backtest selesai. Periode diminta ${parameters.years} tahun; data aktual ${actualFirst}–${actualLast}${adjusted ? ' (awal disesuaikan ke histori tersedia)' : ''}. ${pagesUsed} halaman data; riset historis.`;
    } catch (error) {
      const message = apiFailureMessage(error);
      showBacktestError(message);
      announce(message);
    } finally {
      backtestBusy = false;
      els.run.removeAttribute('aria-busy');
      els.run.innerHTML = 'Jalankan backtest <span aria-hidden="true">↗</span>';
      updateReady();
    }
  }

  async function updateSelectedSignal() {
    const requestId = ++signalRequestId;
    if (!els.pair.value || !strategyReady() || !timeframeValid()) return;
    const symbol = els.pair.value;
    const config = selectedStrategyConfig();
    const spec = buildStrategySpec();
    const signalTF = els.signalTF.value;
    const confirmTF = els.confirmTF.value;
    els.signal.setAttribute('aria-busy', 'true');
    els.signal.textContent = `Menghitung sinyal ${symbol} · ${labelTF(signalTF)} / ${labelTF(confirmTF)}…`;
    try {
      const [sd, cd] = await Promise.all([
        loadCandles(symbol, signalTF, PAGE_SIZE),
        loadCandles(symbol, confirmTF, PAGE_SIZE),
      ]);
      if (requestId !== signalRequestId) return;
      const s = sd.candles;
      const c = cd.candles;
      const warmup = currentWarmup();
      if (s.length < warmup || c.length < warmup)
        throw new Error(`Candle historis tidak cukup untuk warm-up ${warmup} bar.`);
      assertValidCandles(s.slice(-Math.min(s.length, warmup + 2)), signalTF, labelTF(signalTF));
      if (signalTF !== confirmTF)
        assertValidCandles(
          c.slice(-Math.min(c.length, warmup + 2)),
          confirmTF,
          `konfirmasi ${labelTF(confirmTF)}`,
        );
      const signals = calculateSignals(s, spec, config);
      const states = confirmationStates(c, spec, config);
      const i = s.length - 1;
      const confirmed = BacktestEngine.isConfirmed(
        c,
        states,
        TF_MS[confirmTF],
        s[i].time + TF_MS[signalTF],
      );
      const date = new Date(s[i].time).toLocaleString('id-ID');
      if (signals.enter[i] && confirmed)
        els.signal.textContent = `${symbol}: entry ${labelTF(signalTF)} dikonfirmasi ${labelTF(confirmTF)} pada close ${date}; fill hipotesis di open bar berikutnya.`;
      else if (signals.enter[i])
        els.signal.textContent = `${symbol}: entry ${labelTF(signalTF)} belum dikonfirmasi ${labelTF(confirmTF)} pada ${date}.`;
      else if (signals.exit[i])
        els.signal.textContent = `${symbol}: exit ${labelTF(signalTF)} pada close ${date}.`;
      else
        els.signal.textContent = `${symbol}: tidak ada sinyal entry/exit pada candle ${labelTF(signalTF)} terakhir (${date}).`;
    } catch (error) {
      if (requestId === signalRequestId)
        els.signal.textContent = `Sinyal ${symbol} tidak tersedia: ${apiFailureMessage(error)}`;
    } finally {
      if (requestId === signalRequestId) els.signal.removeAttribute('aria-busy');
    }
  }

  for (const id of inputIds) {
    const input = byId(id);
    if (saved[id] != null) input.value = saved[id];
    input.addEventListener('input', () => {
      persistInput(id, input.value);
      updateReady();
    });
    input.addEventListener('change', updateReady);
  }
  if (![...els.lookback.options].some((option) => option.value === saved['lookback-years']))
    els.lookback.value = '1';
  if (saved['signal-tf'] && TF_MS[saved['signal-tf']]) els.signalTF.value = saved['signal-tf'];
  if (saved['confirm-tf'] && TF_MS[saved['confirm-tf']]) els.confirmTF.value = saved['confirm-tf'];
  els.signalTF.addEventListener('change', () => {
    persistInput('signal-tf', els.signalTF.value);
    syncStrategyRule();
    updateReady();
    updateSelectedSignal();
  });
  els.confirmTF.addEventListener('change', () => {
    persistInput('confirm-tf', els.confirmTF.value);
    syncStrategyRule();
    updateReady();
    updateSelectedSignal();
  });
  els.pair.addEventListener('change', () => {
    if (els.pair.value) selectPair(els.pair.value);
    else {
      updateReady();
      els.signal.textContent = 'Pilih pasangan untuk menampilkan sinyal.';
    }
  });
  els.strategy.addEventListener('change', () => {
    persistInput('strategy', els.strategy.value);
    renderStrategyParams();
  });
  els.family.addEventListener('change', () => {
    persistInput('strategy-family', els.family.value);
    renderStrategyParams();
  });
  byId('composition-operator').addEventListener('change', () => {
    persistInput(`composition-${currentFamily()}-operator`, byId('composition-operator').value);
    syncStrategyRule();
    updateReady();
    updateSelectedSignal();
  });
  els.form.addEventListener('input', updateReady);
  els.form.addEventListener('change', updateReady);
  if (byId('market-type')) {
    const marketType = byId('market-type');
    const spotControls = byId('spot-controls'),
      spotOnlyControls = byId('spot-only-controls'),
      futuresControls = byId('futures-controls');
    const setMarketType = () => {
      const futures = marketType.value === 'futures';
      spotControls.hidden = futures;
      spotOnlyControls.hidden = futures;
      futuresControls.hidden = !futures;
      for (const input of spotControls.querySelectorAll('input,select')) input.disabled = futures;
      for (const input of spotOnlyControls.querySelectorAll('input,select'))
        input.disabled = futures;
      for (const input of futuresControls.querySelectorAll('input,select'))
        input.disabled = !futures;
      byId('form-foot').textContent = futures
        ? 'MEXC USDT PERPETUAL · AUTO LONG / SHORT · DATA HISTORIS · TANPA ORDER'
        : 'MEXC SPOT · LONG SAJA · DATA HISTORIS';
      if (futures) window.BitPulseFuturesUI?.loadMarkets();
      updateReady();
    };
    marketType.addEventListener('change', setMarketType);
    setMarketType();
  }
  els.form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (byId('market-type')?.value === 'futures') window.BitPulseFuturesUI?.run(event);
    else executeBacktest();
  });
  if (saved['strategy-family'] && ['single', 'double', 'triple'].includes(saved['strategy-family']))
    els.family.value = saved['strategy-family'];
  renderStrategyParams();
  window.BitPulseApp = Object.freeze({
    updateReady,
    strategyReady,
    getStrategySpec: buildStrategySpec,
    getStrategyWarmup: currentWarmup,
  });
  updateReady();
  loadMarkets();
})();
