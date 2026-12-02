// shared/bidding.ts
// Shared typed DTOs and result types for the bidding engine.
// Consumed by server/services/bidding.ts and future REST route handlers.

export type BidMode = 'manual' | 'proxy';
export type LotStatus = 'upcoming' | 'live' | 'closed' | 'cancelled';
export type SettlementStatus = 'pending' | 'paid' | 'handed_over' | 'unsold';
export type NotificationType = 'outbid' | 'ending_soon_10m' | 'won';
export type IncrementMode = 'fixed' | 'tiered';

export type BidErrorCode =
  | 'FORBIDDEN'
  | 'LOT_NOT_LIVE'
  | 'BIDDING_WINDOW_ENDED'
  | 'SELF_BID'
  | 'PARTICIPANT_BANNED'
  | 'NON_INTEGER_AMOUNT'
  | 'AMOUNT_BELOW_MINIMUM'
  | 'LEADER_MANUAL_BID_BLOCKED'
  | 'PROXY_LOWER_THAN_CURRENT_PRICE';

export type BidOutcome =
  | 'opened'           // first bid on lot
  | 'leading'          // B takes or holds the lead
  | 'outbid_by_proxy'  // B submitted but A's existing proxy immediately retains lead
  | 'proxy_raised'     // leader silently raised own proxy ceiling (D-008)
  | 'manual_at_price'; // manual bid accepted; leader advances via proxy

export interface PlaceBidInput {
  lotId: string;
  bidderId: string;
  mode: BidMode;
  amount: number;
  /** Override for deterministic testing. Defaults to new Date() inside placeBid. */
  now?: Date;
}

export interface RecordedBidRow {
  id: string;
  lotId: string;
  bidderId: string;
  amount: number;
  submittedMaxAmount: number | null;
  isAutoProxy: boolean;
  sequenceNo: number;
}

export interface PlaceBidResult {
  outcome: BidOutcome;
  currentPrice: number;
  winningBidderId: string | null;
  endsAt: Date;
  extendedByMinutes: number;
  insertedBids: RecordedBidRow[];
  /** Set when the previously leading Bidder A was displaced (triggers outbid notification). */
  outbidParticipantId: string | null;
}

export interface BidError {
  code: BidErrorCode;
  message: string;
  httpStatus: 400 | 403 | 409;
}
