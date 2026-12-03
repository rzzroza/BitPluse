'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const css = readFileSync(join(__dirname, '..', 'src', 'styles.css'), 'utf8');

function token(name, seen = new Set()) {
  assert.ok(!seen.has(name), `CSS token cycle at --${name}`);
  seen.add(name);
  const match = css.match(new RegExp(`--${name}:\\s*([^;]+);`));
  assert.ok(match, `missing CSS token --${name}`);
  const value = match[1].trim();
  if (value.startsWith('var(')) {
    const referenced = value.match(/^var\(--([\w-]+)\)$/)?.[1];
    assert.ok(referenced, `unsupported reference in --${name}`);
    return token(referenced, seen);
  }
  return value;
}

function luminance(hex) {
  const rgb = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255);
  const linear = rgb.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(foreground, background) {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test('BitPulse light theme meets WCAG AA for body, muted, primary and focus pairs', () => {
  const paper = token('paper-bright');
  const ink = token('ink');
  const muted = token('muted');
  const green = token('green');
  const greenHover = token('green-hover');
  const greenPale = token('green-pale');
  assert.ok(contrast(ink, paper) >= 4.5, 'body text on page surface');
  assert.ok(contrast(muted, paper) >= 4.5, 'muted text on page surface');
  assert.ok(contrast('#FFFFFF', green) >= 4.5, 'primary button text');
  assert.ok(contrast('#FFFFFF', greenHover) >= 4.5, 'hovered primary button text');
  assert.ok(contrast(green, greenPale) >= 4.5, 'brand text on pale brand surface');
  assert.ok(contrast(green, paper) >= 3, 'focus ring against page surface');
});
