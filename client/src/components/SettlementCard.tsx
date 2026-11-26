// client/src/components/SettlementCard.tsx
import { CheckCircle2 } from 'lucide-react';
import type { LotDetail, SettlementInfo } from '../../../shared/types.ts';

interface SettlementCardProps {
  lot: LotDetail;
  settlement: SettlementInfo;
  canManage: boolean;
  busy: boolean;
  onMarkPaid: () => Promise<void>;
  onMarkHandedOver: () => Promise<void>;
}

export function SettlementCard({
  lot,
  settlement,
  canManage,
  busy,
  onMarkPaid,
  onMarkHandedOver,
}: SettlementCardProps) {
  return (
    <section className="card" aria-label="Settlement">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
        <h2 className="subheading">Settlement (0% Org Fee)</h2>
        <span className="badge badge-success mono">
          <CheckCircle2 size={14} />
          {settlement.settlementStatus.replace('_', ' ').toUpperCase()}
        </span>
      </div>

      {settlement.settlementStatus === 'unsold' ? (
        <p className="muted small" style={{ margin: 0 }}>
          This Lot closed with no valid bids.
        </p>
      ) : (
        <div style={{ display: 'grid', gap: '8px' }}>
          <div className="small">
            Final Price: <strong className="mono">{lot.currentPrice} Tokens</strong> (0 Tokens org fee)
          </div>
          {settlement.sellerNickname && (
            <div className="small">
              Seller Discord Handle:{' '}
              <strong className="mono">{settlement.sellerNickname}</strong>
            </div>
          )}
          {settlement.winnerNickname && (
            <div className="small">
              Winner Discord Handle:{' '}
              <strong className="mono">{settlement.winnerNickname}</strong>
            </div>
          )}
          <p className="muted small" style={{ margin: '4px 0 0' }}>
            Coordinate Token transfer and item handover via Discord DM within 24 hours.
          </p>

          {canManage && (
            <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || settlement.settlementStatus !== 'pending'}
                onClick={() => void onMarkPaid()}
              >
                Mark Paid
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy || settlement.settlementStatus === 'handed_over'}
                onClick={() => void onMarkHandedOver()}
              >
                Mark Handed Over
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
