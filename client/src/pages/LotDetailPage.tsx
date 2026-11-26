// client/src/pages/LotDetailPage.tsx (DS-003)
import { ArrowLeft, Edit3, Eye, EyeOff } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { BidMode } from '../../../shared/bidding.ts';
import type {
  AnonBid,
  LotDetail,
  ParticipantPublic,
  SettlementInfo,
  WsClientMessage,
  WsServerMessage,
} from '../../../shared/types.ts';
import { BidPanel } from '../components/BidPanel.tsx';
import { CountdownTimer } from '../components/CountdownTimer.tsx';
import { SettlementCard } from '../components/SettlementCard.tsx';
import { api, ApiError } from '../lib/api.ts';

interface LotDetailPageProps {
  lotId: string;
  participant: ParticipantPublic;
  nowMs: number;
  lastWsMessage: WsServerMessage | null;
  onSendWs: (msg: WsClientMessage) => void;
  onSyncServerNow: (iso: string) => void;
  onNavigate: (path: string) => void;
}

export function LotDetailPage({
  lotId,
  participant,
  nowMs,
  lastWsMessage,
  onSendWs,
  onSyncServerNow,
  onNavigate,
}: LotDetailPageProps) {
  const [lot, setLot] = useState<LotDetail | null>(null);
  const [bids, setBids] = useState<AnonBid[]>([]);
  const [yourProxyMax, setYourProxyMax] = useState<number | null>(null);
  const [isWatched, setIsWatched] = useState(false);
  const [settlement, setSettlement] = useState<SettlementInfo | undefined>(undefined);
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [extendedBy, setExtendedBy] = useState(0);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [bidError, setBidError] = useState<string | null>(null);
  const [bidSuccess, setBidSuccess] = useState<string | null>(null);
  const [settlementBusy, setSettlementBusy] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getLot(lotId);
      onSyncServerNow(res.serverNow);
      setLot(res.lot);
      setBids(res.bids);
      setYourProxyMax(res.yourProxyMax);
      setIsWatched(res.isWatched);
      setSettlement(res.settlement);
    } finally {
      setLoading(false);
    }
  }, [lotId, onSyncServerNow]);

  useEffect(() => {
    void loadDetail();
    onSendWs({ type: 'subscribe_lot', lotId });
    return () => {
      onSendWs({ type: 'unsubscribe_lot', lotId });
    };
  }, [lotId, loadDetail, onSendWs]);

  useEffect(() => {
    if (!lastWsMessage) return;
    if (lastWsMessage.type === 'lot_snapshot' && lastWsMessage.lot.id === lotId) {
      setLot(lastWsMessage.lot);
      setBids(lastWsMessage.bids);
    } else if (lastWsMessage.type === 'bid_accepted' && lastWsMessage.lotId === lotId) {
      setLot((prev) =>
        prev
          ? {
              ...prev,
              currentPrice: lastWsMessage.currentPrice,
              nextMinBid: lastWsMessage.nextMinBid,
              leadingBidderLabel: lastWsMessage.leadingBidderLabel,
              endsAt: lastWsMessage.endsAt,
              isYourLead: lastWsMessage.leadingBidderLabel === participant.anonLabel,
            }
          : prev,
      );
      setBids(lastWsMessage.latestBids);
      if (lastWsMessage.antiSnipingExtendedBy > 0) {
        setExtendedBy(lastWsMessage.antiSnipingExtendedBy);
      }
    } else if (lastWsMessage.type === 'lot_closed' && lastWsMessage.lotId === lotId) {
      void loadDetail();
    }
  }, [lastWsMessage, lotId, participant.anonLabel, loadDetail]);

  const handleSubmitBid = async (mode: BidMode, amount: number) => {
    setBidError(null);
    setBidSuccess(null);
    setSubmitting(true);
    try {
      const res = await api.placeBid(lotId, { mode, amount });
      setLot(res.lot);
      if (mode === 'proxy') setYourProxyMax(amount);
      if (res.extendedByMinutes > 0) setExtendedBy(res.extendedByMinutes);
      setBidSuccess(
        res.acceptedBids.length === 0
          ? `Proxy ceiling silently raised to ${amount} Tokens.`
          : `Bid accepted! Current price: ${res.lot.currentPrice} Tokens.`,
      );
      await loadDetail();
    } catch (err) {
      setBidError(err instanceof ApiError ? err.message : 'Bid failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleWatch = async () => {
    if (isWatched) {
      await api.unwatchLot(lotId);
      setIsWatched(false);
    } else {
      await api.watchLot(lotId);
      setIsWatched(true);
    }
  };

  const handleSettlement = async (action: 'paid' | 'handed_over') => {
    setSettlementBusy(true);
    try {
      if (action === 'paid') await api.markPaid(lotId);
      else await api.markHandedOver(lotId);
      await loadDetail();
    } finally {
      setSettlementBusy(false);
    }
  };

  if (loading || !lot) {
    return (
      <main className="container">
        <p className="muted">Loading lot...</p>
      </main>
    );
  }

  const activePhoto = lot.photos[activePhotoIdx] ?? lot.photos[0] ?? null;

  return (
    <main className="container">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
        <button type="button" className="btn" onClick={() => onNavigate('/')}>
          <ArrowLeft size={16} /> Back to Catalog
        </button>
        <div style={{ display: 'flex', gap: '8px' }}>
          {(lot.isSeller || participant.isAdmin) && (
            <button type="button" className="btn" onClick={() => onNavigate(`/lots/${lot.id}/edit`)}>
              <Edit3 size={16} /> Edit Lot
            </button>
          )}
          <button type="button" className="btn" onClick={() => void handleToggleWatch()}>
            {isWatched ? <EyeOff size={16} /> : <Eye size={16} />}
            {isWatched ? 'Watching' : 'Watch'}
          </button>
        </div>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          gap: '24px',
          alignItems: 'start',
        }}
      >
        {/* Left: Photos + Description */}
        <div style={{ display: 'grid', gap: '16px' }}>
          <section className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <div
              style={{
                height: '320px',
                background: 'var(--color-surface-elevated)',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              {activePhoto ? (
                <img
                  src={activePhoto.url}
                  alt={lot.title}
                  style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                />
              ) : (
                <span className="muted mono">No photos uploaded</span>
              )}
            </div>
            {lot.photos.length > 1 && (
              <div style={{ display: 'flex', gap: '8px', padding: '12px', overflowX: 'auto' }}>
                {lot.photos.map((p, idx) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setActivePhotoIdx(idx)}
                    style={{
                      padding: 0,
                      border:
                        idx === activePhotoIdx
                          ? '2px solid var(--color-primary)'
                          : '1px solid var(--color-border)',
                      borderRadius: 'var(--radius-sm)',
                      overflow: 'hidden',
                      width: '64px',
                      height: '48px',
                      cursor: 'pointer',
                    }}
                  >
                    <img src={p.url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="card">
            <h1 className="heading" style={{ marginBottom: '8px' }}>
              {lot.title}
            </h1>
            <p className="muted small" style={{ margin: '0 0 12px' }}>
              Seller: <strong className="mono">{lot.sellerLabel}</strong> · Increment:{' '}
              {lot.incrementMode === 'fixed' ? `+${lot.fixedIncrement} Fixed` : 'Tiered (1/5/10)'} ·
              Anti-sniping: +{lot.antiSnipingMinutes}m
            </p>
            <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>
              {lot.description || 'No description provided.'}
            </p>
          </section>
        </div>

        {/* Right: Price, Countdown, Bid Panel, Settlement & Bid History */}
        <div style={{ display: 'grid', gap: '16px' }}>
          <section className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <span className="muted small">Current Price</span>
              <CountdownTimer
                status={lot.status}
                startsAt={lot.startsAt}
                endsAt={lot.endsAt}
                nowMs={nowMs}
                extendedByMinutes={extendedBy}
              />
            </div>
            <div className="mono" style={{ fontSize: '28px', fontWeight: 600, marginBottom: '8px' }}>
              {lot.currentPrice} Tokens
            </div>
            <div className="small muted">
              Leader:{' '}
              <strong>
                {lot.leadingBidderLabel ?? 'No bids yet'}
                {lot.isYourLead ? ' (You)' : ''}
              </strong>
            </div>
          </section>

          <BidPanel
            lot={lot}
            yourProxyMax={yourProxyMax}
            submitting={submitting}
            error={bidError}
            successNote={bidSuccess}
            onSubmitBid={handleSubmitBid}
          />

          {lot.status === 'closed' && settlement && (
            <SettlementCard
              lot={lot}
              settlement={settlement}
              canManage={lot.isSeller || participant.isAdmin}
              busy={settlementBusy}
              onMarkPaid={() => handleSettlement('paid')}
              onMarkHandedOver={() => handleSettlement('handed_over')}
            />
          )}

          <section className="card">
            <h2 className="subheading" style={{ marginBottom: '12px' }}>
              Bid History ({bids.length})
            </h2>
            {bids.length === 0 ? (
              <p className="muted small" style={{ margin: 0 }}>
                Be the first to place a bid at {lot.startingPrice} Tokens.
              </p>
            ) : (
              <div style={{ display: 'grid', gap: '8px' }}>
                {bids.map((b) => (
                  <div
                    key={b.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      paddingBottom: '8px',
                      borderBottom: '1px solid var(--color-divider)',
                    }}
                  >
                    <div>
                      <span className="mono small">#{b.sequenceNo}</span>{' '}
                      <strong>{b.bidderLabel}</strong>
                      {b.isYou && <span className="badge badge-primary" style={{ marginLeft: '6px' }}>You</span>}
                      {b.isAutoProxy && <span className="badge badge-secondary" style={{ marginLeft: '6px' }}>Auto</span>}
                    </div>
                    <span className="mono">{b.amount} Tokens</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
