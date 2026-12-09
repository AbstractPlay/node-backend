import assert from 'node:assert/strict';
import { test } from 'vitest';
import { nextUtcMidnightMs, utcDaySortKey } from '../../lib/invites/harassmentLimits.js';

test('nextUtcMidnightMs is start of next UTC day', () => {
  const now = Date.UTC(2026, 5, 9, 15, 30, 0);
  assert.equal(nextUtcMidnightMs(now), Date.UTC(2026, 5, 10, 0, 0, 0, 0));
});

test('utcDaySortKey formats YYYY-MM-DD', () => {
  const now = Date.UTC(2026, 5, 9, 15, 30, 0);
  assert.equal(utcDaySortKey(now), '2026-06-09');
});