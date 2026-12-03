'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Runtime = require('../src/strategy-runtime.js');

function candles(count) {
  return Array.from({ length: count }, (_, index) => {
    const close = index + 100;
    return {
      time: index * 60_000,
      open: close,
      high: close + 1,
      low: close - 1,
      close,
      volume: 100,
      closeTime: (index + 1) * 60_000 - 1,
    };
  });
}

const spec = (operator = 'and') => ({
  family: 'double',
  operator,
  components: [
    { id: 'd-sma-20', config: { period: 20 } },
    { id: 'd-ema-50', config: { period: 50 } },
  ],
});

test('runtime exposes legacy and requested definitions without duplicate identifiers', () => {
  const definitions = Runtime.availableDefinitions();
  const ids = definitions.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('sma'));
  assert.ok(ids.includes('s-mfi'));
  assert.ok(ids.includes('d-ema-200'));
  assert.equal(definitions.filter((item) => item.family === 'double').length, 38);
});

test('composite AND/OR validates components and uses the longest component warm-up', () => {
  const andSpec = spec('and');
  assert.equal(Runtime.validateSpec(andSpec).valid, true);
  assert.equal(Runtime.requiredWarmup(andSpec), 50);
  const andSignals = Runtime.calculateSignals(candles(80), andSpec);
  assert.equal(andSignals.enter.length, 80);
  assert.equal(andSignals.enter.slice(0, 50).some(Boolean), false);
  assert.equal(andSignals.enter[50], true);
  assert.equal(andSignals.bullish[50], true);
  assert.equal(Runtime.validateSpec(spec('or')).valid, true);
});

test('invalid operators, duplicate components, and missing external data fail closed', () => {
  assert.equal(Runtime.validateSpec({ ...spec('xor') }).valid, false);
  const duplicate = spec();
  duplicate.components[1] = { ...duplicate.components[0] };
  assert.equal(Runtime.validateSpec(duplicate).valid, false);
  const unsupported = {
    family: 'single',
    id: 's-mvrv-z-score',
    config: {},
  };
  assert.equal(Runtime.validateSpec(unsupported).valid, false);
  assert.equal(Runtime.calculateSignals(candles(20), unsupported).enter.some(Boolean), false);
});

test('composite signals are prefix-invariant and keep lengths aligned to input', () => {
  const input = candles(100);
  const full = Runtime.calculateSignals(input, spec('or'));
  const prefix = Runtime.calculateSignals(input.slice(0, 70), spec('or'));
  assert.deepEqual(full.enter.slice(0, 70), prefix.enter);
  assert.deepEqual(full.exit.slice(0, 70), prefix.exit);
  assert.deepEqual(full.bullish.slice(0, 70), prefix.bullish);
  assert.equal(full.exit.length, input.length);
});

test('legacy Single call signature remains supported through the shared runtime', () => {
  const input = candles(40);
  const oldStyle = Runtime.calculateSignals(input, 'sma', { fast: 8, slow: 21 });
  const specStyle = Runtime.calculateSignals(input, {
    family: 'single',
    id: 'sma',
    config: { fast: 8, slow: 21 },
  });
  assert.deepEqual(oldStyle, specStyle);
});
