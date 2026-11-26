// server/tests/increment.test.ts
// Unit tests for shared/increment.ts — Fixed & Tiered increment math.

import { describe, expect, it } from 'vitest';
import {
  getMinIncrement,
  getRequiredMinBid,
  getTieredIncrement,
} from '../../shared/increment.ts';

describe('getTieredIncrement', () => {
  it('returns +1 for price = 0', () => expect(getTieredIncrement(0)).toBe(1));
  it('returns +1 for price = 50', () => expect(getTieredIncrement(50)).toBe(1));
  it('returns +1 for price = 99', () => expect(getTieredIncrement(99)).toBe(1));
  it('returns +5 for price = 100', () => expect(getTieredIncrement(100)).toBe(5));
  it('returns +5 for price = 250', () => expect(getTieredIncrement(250)).toBe(5));
  it('returns +5 for price = 499', () => expect(getTieredIncrement(499)).toBe(5));
  it('returns +10 for price = 500', () => expect(getTieredIncrement(500)).toBe(10));
  it('returns +10 for price = 1000', () => expect(getTieredIncrement(1000)).toBe(10));
});

describe('getMinIncrement', () => {
  it('fixed mode ignores price', () => {
    expect(getMinIncrement('fixed', 1, 0)).toBe(1);
    expect(getMinIncrement('fixed', 1, 999)).toBe(1);
    expect(getMinIncrement('fixed', 25, 500)).toBe(25);
  });

  it('tiered mode delegates to getTieredIncrement', () => {
    expect(getMinIncrement('tiered', 1, 99)).toBe(1);
    expect(getMinIncrement('tiered', 1, 100)).toBe(5);
    expect(getMinIncrement('tiered', 1, 500)).toBe(10);
  });
});

describe('getRequiredMinBid', () => {
  it('returns startingPrice when no active bids', () => {
    expect(
      getRequiredMinBid({
        startingPrice: 100,
        currentPrice: 100,
        hasActiveBids: false,
        incrementMode: 'fixed',
        fixedIncrement: 1,
      }),
    ).toBe(100);
  });

  it('returns currentPrice + fixedIncrement when bids exist (fixed)', () => {
    expect(
      getRequiredMinBid({
        startingPrice: 100,
        currentPrice: 200,
        hasActiveBids: true,
        incrementMode: 'fixed',
        fixedIncrement: 10,
      }),
    ).toBe(210);
  });

  it('returns currentPrice + tiered increment when bids exist (tiered)', () => {
    // At 450 (100–499 bracket) → +5
    expect(
      getRequiredMinBid({
        startingPrice: 100,
        currentPrice: 450,
        hasActiveBids: true,
        incrementMode: 'tiered',
        fixedIncrement: 1,
      }),
    ).toBe(455);

    // At 500 (500+ bracket) → +10
    expect(
      getRequiredMinBid({
        startingPrice: 100,
        currentPrice: 500,
        hasActiveBids: true,
        incrementMode: 'tiered',
        fixedIncrement: 1,
      }),
    ).toBe(510);
  });
});
