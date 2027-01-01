/**
 * Wiring that a build doesn't check: transitions go through lib/motion.js so
 * Reduce Motion stops them, every modal panel keeps the keyboard inside it,
 * and each label names a field that exists.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fade, fly, slide, scale } from '../src/lib/motion.js';

const root = new URL('../src/', import.meta.url);
const files = readdirSync(root, { recursive: true }).map(String).filter(f => f.endsWith('.svelte'))
  .map(f => [f, readFileSync(new URL(f.replaceAll('\\', '/'), root), 'utf8')]);

test('with motion off, every transition takes no time', () => {
  const saved = globalThis.document;
  try {
    globalThis.document = { documentElement: { classList: { contains: (c) => c === 'no-animations' } } };
    for (const t of [fade, fly, slide, scale]) assert.deepEqual(t({}, { duration: 200, delay: 50 }), { delay: 0, duration: 0 });
  } finally { globalThis.document = saved; }
});

test('no component takes a transition straight from Svelte', () => {
  // TwoStepSettings is kept byte for byte with LiftTrace's (two-step-wiring.test.js).
  const own = files.filter(([f]) => !f.replaceAll('\\', '/').endsWith('two-step/TwoStepSettings.svelte'));
  assert.deepEqual(own.filter(([, s]) => /from ['"]svelte\/transition['"]/.test(s)).map(([f]) => f), []);
});

test('every modal panel traps focus', () => {
  const loose = files.filter(([, s]) => /aria-modal="true"/.test(s) && !/use:trapFocus/.test(s)).map(([f]) => f);
  assert.deepEqual(loose, []);
});

test('a label with for= names a field in the same component', () => {
  const broken = [];
  for (const [f, s] of files) {
    for (const [, id] of s.matchAll(/<label\b[^>]*?\sfor="([^"{]+)"/g)) {
      if (!s.includes(`id="${id}"`)) broken.push(`${f}: ${id}`);
    }
  }
  assert.deepEqual(broken, []);
});
