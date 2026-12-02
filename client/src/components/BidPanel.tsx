// client/src/components/BidPanel.tsx
import { useEffect, useState } from 'react';
import { getMinIncrement } from '../../../shared/increment.ts';
import type { BidMode } from '../../../shared/bidding.ts';
import type { LotDetail } from '../../../shared/types.ts';

interface BidPanelProps {
  lot: LotDetail;
  yourProxyMax: number | null;
  submitting: boolean;
  error: string | null;
  successNote: string | null;
  onSubmitBid: (mode: BidMode, amount: number) => Promise<void>;
}

export function BidPanel({
  lot,
  yourProxyMax,
  submitting,
  error,
  successNote,
  onSubmitBid,
}: BidPanelProps) {
  const [mode, setMode] = useState<BidMode>('proxy');
  const [amountInput, setAmountInput] = useState<string>(String(lot.nextMinBid));

  useEffect(() => {
    setAmountInput(String(lot.nextMinBid));
  }, [lot.nextMinBid]);

  const step = getMinIncrement(
    lot.incrementMode,
    lot.fixedIncrement,
    lot.currentPrice,
  );

  const disabledReason =
    lot.isSeller
      ? 'Sellers cannot bid on their own Lots.'
      : lot.status !== 'live'
        ? `Bidding is closed (Lot is ${lot.status}).`
        : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(amountInput);
    if (!Number.isInteger(parsed) || parsed < 1) return;
    await onSubmitBid(mode, parsed);
  };

  return (
    <section className="chamfer-panel" aria-label="Bidding controls">
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: '4px',
          background: 'var(--color-surface-heavy)',
          border: '1px solid var(--color-divider)',
          padding: '4px',
          borderRadius: 'var(--radius-md)',
          marginBottom: '16px',
        }}
      >
        <button
          type="button"
          className="btn"
          style={{
            border: mode === 'proxy' ? '1px solid var(--color-emerald-border)' : '1px solid transparent',
            background: mode === 'proxy' ? 'var(--color-emerald-tint)' : 'transparent',
            color: mode === 'proxy' ? 'var(--color-primary)' : 'var(--color-text-muted)',
          }}
          onClick={() => setMode('proxy')}
        >
          Proxy Bid (Auto)
        </button>
        <button
          type="button"
          className="btn"
          style={{
            border: mode === 'manual' ? '1px solid var(--color-emerald-border)' : '1px solid transparent',
            background: mode === 'manual' ? 'var(--color-emerald-tint)' : 'transparent',
            color: mode === 'manual' ? 'var(--color-primary)' : 'var(--color-text-muted)',
          }}
          onClick={() => setMode('manual')}
        >
          Manual Bid
        </button>
      </div>

      {yourProxyMax !== null && (
        <div className="badge emerald-leader-badge tabular-readout" style={{ marginBottom: '12px' }}>
          Your active Proxy Max: {yourProxyMax} Tokens
        </div>
      )}

      {lot.isYourLead && mode === 'manual' && (
        <div className="alert alert-warning small" style={{ marginBottom: '12px' }}>
          You are already leading. Switch to Proxy Bid to silently raise your ceiling.
        </div>
      )}

      {error && (
        <div className="alert alert-error small" style={{ marginBottom: '12px' }}>
          {error}
        </div>
      )}

      {successNote && (
        <div className="alert alert-success small" style={{ marginBottom: '12px' }}>
          {successNote}
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)}>
        <label className="small muted" htmlFor="bid-amount">
          {mode === 'proxy'
            ? 'Maximum Ceiling (Tokens)'
            : `Exact Bid Amount (min ${lot.nextMinBid} Tokens)`}
        </label>
        <div style={{ display: 'flex', gap: '8px', marginTop: '4px', marginBottom: '12px' }}>
          <input
            id="bid-amount"
            type="number"
            min={1}
            step={1}
            className="input tabular-readout"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            disabled={disabledReason !== null || submitting}
          />
          <button
            type="button"
            className="btn tabular-readout"
            style={{
              borderColor: 'var(--color-emerald-border)',
              background: 'var(--color-emerald-tint)',
              color: 'var(--color-primary)',
            }}
            disabled={disabledReason !== null || submitting}
            onClick={() =>
              setAmountInput(String((Number(amountInput) || lot.nextMinBid) + step))
            }
          >
            +{step}
          </button>
        </div>

        <button
          type="submit"
          className={`btn ${mode === 'proxy' ? 'btn-secondary' : 'btn-primary'}`}
          style={{ width: '100%' }}
          disabled={
            disabledReason !== null ||
            submitting ||
            (lot.isYourLead && mode === 'manual')
          }
        >
          {disabledReason
            ? disabledReason
            : submitting
              ? 'Submitting...'
              : mode === 'proxy'
                ? 'Set Proxy Max'
                : 'Place Manual Bid'}
        </button>
      </form>
    </section>
  );
}
