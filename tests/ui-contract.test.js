'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
const app = readFileSync(join(__dirname, '..', 'src', 'app.js'), 'utf8');
const voidTags = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

function ancestryForId(targetId) {
  const stack = [];
  const tags = /<\/?([a-z][\w:-]*)\b([^>]*)>/gi;
  let match;
  while ((match = tags.exec(html))) {
    const [, rawTag, attributes] = match;
    const tag = rawTag.toLowerCase();
    const isClosing = match[0].startsWith('</');
    if (isClosing) {
      const index = stack.map((entry) => entry.tag).lastIndexOf(tag);
      if (index >= 0) stack.length = index;
      continue;
    }
    const id = attributes.match(/\bid\s*=\s*(["'])(.*?)\1/i)?.[2] || null;
    if (id === targetId)
      return { tags: stack.map((entry) => entry.tag), ids: stack.map((entry) => entry.id) };
    if (!voidTags.has(tag) && !/\/\s*$/.test(attributes)) stack.push({ tag, id });
  }
  return null;
}

test('market snapshot loads automatically without a manual refresh control', () => {
  assert.equal(ancestryForId('refresh-markets'), null);
  assert.doesNotMatch(app, /refresh-markets/);
  assert.match(app, /^\s+loadMarkets\(\);\s*$/m);
});

test('shared Futures/Spot backtest button stays inside the form and outside mode-specific wrappers', () => {
  const button = ancestryForId('run-button');
  assert.ok(button, 'run button exists');
  assert.ok(button.tags.includes('form'), 'run button submits the form');
  for (const wrapper of ['spot-controls', 'spot-only-controls', 'futures-controls'])
    assert.ok(!button.ids.includes(wrapper), `run button must not be nested in ${wrapper}`);
});

test('strategy configuration stays shared while market-specific controls remain scoped', () => {
  const strategy = ancestryForId('strategy-select');
  const spotTimeframe = ancestryForId('signal-tf');
  const futuresDirection = ancestryForId('f-direction');
  assert.ok(strategy?.ids.includes('strategy-controls'));
  assert.ok(!strategy?.ids.includes('spot-controls'));
  assert.ok(!strategy?.ids.includes('spot-only-controls'));
  assert.ok(spotTimeframe?.ids.includes('spot-only-controls'));
  assert.ok(futuresDirection?.ids.includes('futures-controls'));
  assert.match(html, /<option value="auto" selected>Otomatis · Long \+ Short<\/option>/);
});

test('Spot dan Futures punya mode posisi dan satu timeframe yang didukung', () => {
  assert.match(
    html,
    /id="spot-direction"[\s\S]*?<option value="long" selected>Long saja<\/option>[\s\S]*?<option value="both">Long dan Short<\/option>/,
  );
  for (const id of ['signal-tf', 'f-timeframe']) {
    const start = html.indexOf(`id="${id}"`);
    const block = html.slice(start, html.indexOf('</select>', start));
    for (const tf of ['15m', '1h', '4h', '1d'])
      assert.match(block, new RegExp(`value="${tf === '1h' && id === 'signal-tf' ? '60m' : tf}"`));
  }
  assert.match(
    html,
    /id="f-direction"[\s\S]*?value="auto"[\s\S]*?value="long"[\s\S]*?value="short"/,
  );
});

test('rentang uji kalender tersedia dan kontrol timeframe konfirmasi sudah tidak ada', () => {
  for (const id of ['lookback-years', 'f-years']) {
    const start = html.indexOf(`id="${id}"`);
    const block = html.slice(start, html.indexOf('</select>', start));
    assert.match(block, /value="1w"/);
    assert.match(block, /value="1m"/);
    assert.match(block, /value="1y"/);
  }
  assert.doesNotMatch(html, /confirm(?:ation)?[-_ ]?tf|timeframe konfirmasi/i);
  assert.match(html, /Short adalah model backtest teoretis/);
});
