// shared/increment.ts
// Pure, zero-dependency increment math for Fixed and Tiered bid modes.
// Reused by server/services/bidding.ts and future client-side next-min display.

export type IncrementMode = 'fixed' | 'tiered';

/**
 * Returns the minimum increment for the Tiered bracket containing currentPrice.
 * Brackets (D-002/D-010 PLAN.md):
 *   0–99   → +1
 *   100–499 → +5
 *   500+   → +10
 */
export function getTieredIncrement(currentPrice: number): number {
  if (currentPrice < 100) return 1;
  if (currentPrice < 500) return 5;
  return 10;
}

/**
 * Returns the minimum increment for a lot given its mode and current price.
 * Fixed mode ignores currentPrice.
 */
export function getMinIncrement(
  mode: IncrementMode,
  fixedIncrement: number,
  currentPrice: number,
): number {
  return mode === 'fixed' ? fixedIncrement : getTieredIncrement(currentPrice);
}

/**
 * Returns the lowest integer amount that satisfies the minimum bid requirement.
 *
 * - No active bids yet: startingPrice (the opening bid is always startingPrice).
 * - Active bids exist: currentPrice + minIncrement(mode, fixedIncrement, currentPrice).
 */
export function getRequiredMinBid(params: {
  startingPrice: number;
  currentPrice: number;
  hasActiveBids: boolean;
  incrementMode: IncrementMode;
  fixedIncrement: number;
}): number {
  if (!params.hasActiveBids) return params.startingPrice;
  return (
    params.currentPrice +
    getMinIncrement(params.incrementMode, params.fixedIncrement, params.currentPrice)
  );
}
