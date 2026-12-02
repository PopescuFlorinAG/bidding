// client/src/components/LotCard.tsx
import { Eye, EyeOff } from 'lucide-react';
import type { LotSummary } from '../../../shared/types.ts';
import { CountdownTimer } from './CountdownTimer.tsx';

interface LotCardProps {
  lot: LotSummary;
  nowMs: number;
  isWatched?: boolean;
  onOpen: (lotId: string) => void;
  onToggleWatch?: (lotId: string) => void;
}

export function LotCard({
  lot,
  nowMs,
  isWatched,
  onOpen,
  onToggleWatch,
}: LotCardProps) {
  const thumb = lot.photos[0]?.url ?? null;

  return (
    <article
      className={`card ${lot.status === 'live' || lot.isYourLead ? 'emerald-hairline' : ''}`}
      style={{
        padding: 0,
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <button
        type="button"
        onClick={() => onOpen(lot.id)}
        style={{
          border: 'none',
          background: 'var(--color-surface-elevated)',
          padding: 0,
          cursor: 'pointer',
          height: '160px',
          width: '100%',
          display: 'grid',
          placeItems: 'center',
          borderBottom: '1px solid var(--color-divider)',
        }}
      >
        {thumb ? (
          <img
            src={thumb}
            alt={lot.title}
            loading="lazy"
            decoding="async"
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <span className="muted small mono">No photo</span>
        )}
      </button>

      <div
        style={{
          padding: 'var(--space-md)',
          display: 'flex',
          flexDirection: 'column',
          gap: 'var(--space-sm)',
          flex: 1,
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '8px',
          }}
        >
          <span
            className={`badge ${
              lot.status === 'live'
                ? 'badge-primary'
                : lot.status === 'cancelled'
                  ? 'badge-error'
                  : ''
            }`}
          >
            {lot.status.toUpperCase()}
          </span>
          {lot.isYourLead && <span className="badge emerald-leader-badge">You Lead</span>}
          {lot.isSeller && <span className="badge">Your Lot</span>}
        </div>

        <h3 style={{ margin: 0, font: 'inherit' }}>
          <button
            type="button"
            onClick={() => onOpen(lot.id)}
            style={{
              background: 'none',
              border: 'none',
              padding: 0,
              textAlign: 'left',
              cursor: 'pointer',
              fontFamily: 'var(--font-subheading)',
              fontSize: '16px',
              fontWeight: 600,
            }}
          >
            {lot.title}
          </button>
        </h3>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginTop: 'auto',
          }}
        >
          <span
            className="tabular-readout"
            style={{
              fontSize: '18px',
              fontWeight: 600,
              color: lot.status === 'live' ? 'var(--color-primary)' : 'var(--color-text)',
            }}
          >
            {lot.currentPrice} Tokens
          </span>
          <CountdownTimer
            status={lot.status}
            startsAt={lot.startsAt}
            endsAt={lot.endsAt}
            nowMs={nowMs}
          />
        </div>

        <div
          className="small muted"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span className="mono">Next min: {lot.nextMinBid}</span>
          <span>
            {lot.bidCount} {lot.bidCount === 1 ? 'bid' : 'bids'}
            {lot.leadingBidderLabel ? ` · ${lot.leadingBidderLabel}` : ''}
          </span>
        </div>

        <div style={{ display: 'flex', gap: '8px', marginTop: '4px' }}>
          <button
            type="button"
            className="btn btn-primary"
            style={{ flex: 1, minHeight: '38px' }}
            onClick={() => onOpen(lot.id)}
          >
            {lot.status === 'live' ? 'Place Bid' : 'View Lot'}
          </button>
          {onToggleWatch && (
            <button
              type="button"
              className="btn"
              aria-label={isWatched ? 'Unwatch lot' : 'Watch lot'}
              onClick={() => onToggleWatch(lot.id)}
            >
              {isWatched ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
