'use strict';

(function attachStrategyRuntime(root, factory) {
  const base =
    root?.BitPulseIndicators ||
    (typeof require === 'function' ? require('./indicator-core.js') : null);
  const extend =
    root?.BitPulseIndicatorExtensions ||
    (typeof require === 'function' ? require('./indicator-extensions.js') : null);
  const indicators = base && extend ? extend(base) : base;
  if (root && indicators) root.BitPulseIndicators = indicators;
  const runtime = factory(indicators);
  if (typeof module === 'object' && module.exports) module.exports = runtime;
  if (root) root.BitPulseStrategy = runtime;
})(
  typeof globalThis === 'undefined' ? this : globalThis,
  function createStrategyRuntime(Indicators) {
    const boolArray = (length) => Array(length).fill(false);

    function normalizeSpec(input, legacyConfig = {}) {
      if (typeof input === 'string')
        return { family: 'single', id: input, config: legacyConfig || {} };
      if (!input || typeof input !== 'object') return null;
      if (input.family === 'single' || (!input.family && input.id)) {
        return { family: 'single', id: input.id, config: input.config || {} };
      }
      if (['double', 'triple'].includes(input.family)) {
        return {
          family: input.family,
          operator: input.operator,
          components: Array.isArray(input.components) ? input.components : [],
        };
      }
      return null;
    }

    function definition(id) {
      return Indicators?.getDefinition?.(id) || null;
    }

    function requiredWarmup(specInput, legacyConfig = {}) {
      const spec = normalizeSpec(specInput, legacyConfig);
      if (!spec || !Indicators) return Number.MAX_SAFE_INTEGER;
      if (spec.family === 'single') return Indicators.requiredWarmup(spec.id, spec.config);
      return Math.max(
        0,
        ...spec.components.map((item) => Indicators.requiredWarmup(item.id, item.config || {})),
      );
    }

    function validateSpec(specInput, legacyConfig = {}) {
      const spec = normalizeSpec(specInput, legacyConfig);
      if (!spec || !Indicators)
        return {
          valid: false,
          message: 'Strategi tidak valid atau modul indikator tidak tersedia.',
        };
      if (spec.family === 'single') {
        const item = definition(spec.id);
        if (!item) return { valid: false, message: 'Indikator tidak dikenal.' };
        if (item.supported === false)
          return {
            valid: false,
            message: item.unavailableReason || item.reason || 'Data indikator ini belum tersedia.',
          };
        return Indicators.validateConfig(spec.id, spec.config || {});
      }
      const expected = spec.family === 'double' ? 2 : 3;
      if (spec.components.length !== expected)
        return {
          valid: false,
          message: `Strategi ${spec.family} memerlukan tepat ${expected} indikator.`,
        };
      if (!['and', 'or'].includes(spec.operator))
        return { valid: false, message: 'Pilih aturan gabungan AND atau OR.' };
      const ids = spec.components.map((item) => item?.id);
      if (ids.some((id) => !id) || new Set(ids).size !== ids.length)
        return { valid: false, message: 'Pilih indikator yang berbeda untuk setiap komponen.' };
      for (const component of spec.components) {
        const item = definition(component.id);
        if (!item) return { valid: false, message: 'Indikator komponen tidak dikenal.' };
        if (item.supported === false)
          return {
            valid: false,
            message:
              item.unavailableReason ||
              item.reason ||
              `${item.name} belum memiliki data historis yang diperlukan.`,
          };
        const result = Indicators.validateConfig(component.id, component.config || {});
        if (!result.valid) return { valid: false, message: `${item.name}: ${result.message}` };
      }
      return { valid: true, message: '' };
    }

    function calculateSignals(candles, specInput, legacyConfig = {}) {
      const list = Array.isArray(candles) ? candles : [];
      const spec = normalizeSpec(specInput, legacyConfig);
      const empty = {
        enter: boolArray(list.length),
        exit: boolArray(list.length),
        bullish: boolArray(list.length),
        warmup: requiredWarmup(spec || specInput, legacyConfig),
      };
      if (!spec || !Indicators || !validateSpec(spec).valid) return empty;
      if (spec.family === 'single') return Indicators.calculateSignals(list, spec.id, spec.config);

      const warmup = requiredWarmup(spec);
      const componentStates = spec.components.map(
        (component) =>
          Indicators.calculateSignals(list, component.id, component.config || {}).bullish,
      );
      const bullish = boolArray(list.length);
      const enter = boolArray(list.length);
      const exit = boolArray(list.length);
      const test =
        spec.operator === 'and'
          ? (index) => componentStates.every((states) => states[index] === true)
          : (index) => componentStates.some((states) => states[index] === true);
      for (let i = warmup; i < list.length; i += 1) {
        const current = test(i);
        const previous = i > warmup && test(i - 1);
        bullish[i] = current;
        enter[i] = current && !previous;
        exit[i] = !current && previous;
      }
      return { enter, exit, bullish, warmup };
    }

    function describeSpec(specInput) {
      const spec = normalizeSpec(specInput);
      if (!spec) return { name: 'Strategi tidak diketahui', rule: '' };
      if (spec.family === 'single') {
        const item = definition(spec.id);
        return { name: item?.name || spec.id, rule: item?.rule || '' };
      }
      const names = spec.components.map((item) => definition(item.id)?.name || item.id);
      const logic = spec.operator === 'and' ? 'semua bullish' : 'minimal satu bullish';
      return {
        name: `${spec.family === 'double' ? 'Double' : 'Triple'}: ${names.join(' + ')}`,
        rule: `Status bullish gabungan memakai ${spec.operator.toUpperCase()} (${logic}); entry saat status berubah dari bearish ke bullish dan exit saat berubah sebaliknya. Ini menggabungkan status, bukan menyamakan indikator berkorelasi sebagai bukti profit independen.`,
      };
    }

    function availableDefinitions() {
      if (!Indicators) return [];
      const all = [
        ...(Indicators.definitions || []),
        ...(Indicators.singleDefinitions || []),
        ...(Indicators.doubleDefinitions || []),
      ];
      const seen = new Set();
      return all.filter((item) => item && !seen.has(item.id) && seen.add(item.id));
    }

    return Object.freeze({
      indicators: Indicators,
      normalizeSpec,
      validateSpec,
      requiredWarmup,
      calculateSignals,
      describeSpec,
      availableDefinitions,
    });
  },
);
