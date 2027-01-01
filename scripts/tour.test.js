/**
 * The welcome tour: who sees it unasked, where its card sits, and that every
 * control and string it names exists.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { TOUR_STEPS, tourDecision, cardTop } from '../src/lib/tour.js';

const root = new URL('../src/', import.meta.url);

test('it starts by itself only for someone with nothing logged', () => {
  assert.equal(tourDecision({ seen: false, firstDate: null }), 'start');
  assert.equal(tourDecision({ seen: true, firstDate: null }), 'none');
  assert.equal(tourDecision({ seen: false, firstDate: '2026-12-20' }), 'mark-seen');
  assert.equal(tourDecision({ seen: false, firstDate: undefined }), 'unknown', 'no answer from the server decides nothing');
});

test('the card sits under its control, above one near the bottom, and always on screen', () => {
  const at = (top, bottom, cardHeight = 200) => cardTop({ target: { top, bottom }, cardHeight, viewHeight: 800 });
  assert.equal(at(50, 100), 116);
  assert.equal(at(740, 790), 524);
  assert.equal(at(100, 750), 300, 'no room either side: the middle');
  assert.equal(cardTop({ target: null, cardHeight: 200, viewHeight: 800 }), 300);
  assert.equal(cardTop({ target: null, cardHeight: 900, viewHeight: 800 }), 16);
});

test('every control and string a card names exists', () => {
  const source = readdirSync(root, { recursive: true }).map(String).filter(f => f.endsWith('.svelte'))
    .map(f => readFileSync(new URL(f.replaceAll('\\', '/'), root), 'utf8')).join('\n');
  const en = JSON.parse(readFileSync(new URL('i18n/en.json', root), 'utf8'));
  for (const s of TOUR_STEPS) {
    for (const key of [s.titleKey, s.textKey]) assert.ok(key.split('.').reduce((o, k) => o?.[k], en), key);
    for (const t of s.targets) {
      const marked = t.startsWith('nav-') ? /data-tour=\{?["'`]nav-/ : new RegExp(`data-tour="${t}"`);
      assert.match(source, marked, t);
    }
  }
});
