import test from 'node:test';
import assert from 'node:assert/strict';
import { isChristmasSeason } from './isChristmasSeason.js';

test('isChristmasSeason returns false on Nov 24', () => {
  assert.equal(isChristmasSeason(new Date(2026, 10, 24, 23, 59, 59)), false);
});

test('isChristmasSeason returns true on Nov 25', () => {
  assert.equal(isChristmasSeason(new Date(2026, 10, 25, 0, 0, 0)), true);
});

test('isChristmasSeason returns true on Dec 25', () => {
  assert.equal(isChristmasSeason(new Date(2026, 11, 25, 12, 0, 0)), true);
});

test('isChristmasSeason returns true on Jan 1 (year boundary)', () => {
  assert.equal(isChristmasSeason(new Date(2027, 0, 1, 23, 59, 59)), true);
});

test('isChristmasSeason returns false on Jan 2', () => {
  assert.equal(isChristmasSeason(new Date(2027, 0, 2, 0, 0, 0)), false);
});

test('isChristmasSeason handles leap-year dates accurately', () => {
  assert.equal(isChristmasSeason(new Date(2024, 1, 29, 12, 0, 0)), false);
  assert.equal(isChristmasSeason(new Date(2024, 10, 25, 12, 0, 0)), true);
  assert.equal(isChristmasSeason(new Date(2024, 11, 31, 23, 59, 59)), true);
});
