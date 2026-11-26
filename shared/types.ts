// shared/types.ts
// Shared DTOs and WebSocket protocol types for C-001 (REST) and C-002 (WS).

import type {
  IncrementMode,
  LotStatus,
  NotificationType,
  SettlementStatus,
} from './bidding.ts';

export interface RoomPublic {
  id: string;
  code: string;
  title: string;
  defaultAntiSnipingMinutes: number;
  createdAt: string;
}

export interface ParticipantPublic {
  id: string;
  roomId: string;
  nickname: string;
  anonLabel: string;
  isAdmin: boolean;
  isBanned?: boolean;
}

export interface LotPhotoSummary {
  id: string;
  sourceType: 'upload' | 'url';
  url: string;
  sortOrder: number;
}

export interface LotSummary {
  id: string;
  roomId: string;
  title: string;
  description: string;
  startingPrice: number;
  currentPrice: number;
  nextMinBid: number;
  bidCount: number;
  leadingBidderLabel: string | null;
  isYourLead: boolean;
  sellerLabel: string;
  isSeller: boolean;
  incrementMode: IncrementMode;
  fixedIncrement: number;
  antiSnipingMinutes: number;
  startsAt: string;
  endsAt: string;
  status: LotStatus;
  settlementStatus: SettlementStatus;
  photos: LotPhotoSummary[];
  createdAt: string;
}

export interface LotDetail extends LotSummary {
  paidAt: string | null;
  handedOverAt: string | null;
}

export interface AnonBid {
  id: string;
  amount: number;
  bidderLabel: string;
  isAutoProxy: boolean;
  isYou: boolean;
  sequenceNo: number;
  createdAt: string;
}

export interface SettlementInfo {
  settlementStatus: SettlementStatus;
  paidAt: string | null;
  handedOverAt: string | null;
  sellerNickname: string | null;
  winnerNickname: string | null;
}

export interface NotificationItem {
  id: string;
  lotId: string;
  type: NotificationType;
  message: string;
  readAt: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// C-002 WebSocket Protocol
// ---------------------------------------------------------------------------

export type WsClientMessage =
  | { type: 'clock_ping'; clientSentAt: number }
  | { type: 'subscribe_room'; roomCode: string }
  | { type: 'subscribe_lot'; lotId: string }
  | { type: 'unsubscribe_lot'; lotId: string };

export type WsServerMessage =
  | {
      type: 'hello';
      serverNow: string;
      participantId: string;
      roomCode: string;
    }
  | {
      type: 'clock_pong';
      clientSentAt: number;
      serverNow: string;
    }
  | {
      type: 'lot_snapshot';
      serverNow: string;
      lot: LotDetail;
      bids: AnonBid[];
    }
  | {
      type: 'bid_accepted';
      serverNow: string;
      lotId: string;
      currentPrice: number;
      nextMinBid: number;
      leadingBidderLabel: string | null;
      endsAt: string;
      antiSnipingExtendedBy: number;
      latestBids: AnonBid[];
    }
  | {
      type: 'lot_closed';
      serverNow: string;
      lotId: string;
      status: 'closed';
      settlementStatus: 'pending' | 'unsold';
      winningBid: number | null;
      winningBidderLabel: string | null;
    }
  | {
      type: 'notification_created';
      serverNow: string;
      notification: NotificationItem;
    };
