// server/ws/broadcaster.ts
// Minimal interface for broadcasting real-time events (decouples services/scheduler from ws).

import type {
  AnonBid,
  LotDetail,
  NotificationItem,
} from '../../shared/types.ts';

export interface RealtimeBroadcaster {
  broadcastLotSnapshot(
    roomCode: string,
    lot: LotDetail,
    bids: AnonBid[],
  ): void;
  broadcastBidAccepted(
    roomCode: string,
    payload: {
      lotId: string;
      currentPrice: number;
      nextMinBid: number;
      leadingBidderLabel: string | null;
      endsAt: string;
      antiSnipingExtendedBy: number;
      latestBids: AnonBid[];
    },
  ): void;
  broadcastLotClosed(
    roomCode: string,
    payload: {
      lotId: string;
      status: 'closed';
      settlementStatus: 'pending' | 'unsold';
      winningBid: number | null;
      winningBidderLabel: string | null;
    },
  ): void;
  sendNotificationCreated(
    participantId: string,
    notification: NotificationItem,
  ): void;
  disconnectParticipant?(participantId: string): void;
}
