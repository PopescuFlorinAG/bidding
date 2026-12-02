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
  wsConnected: boolean;
  lastWsMessage: WsServerMessage | null;
  onSendWs: (msg: WsClientMessage) => void;
  onSyncServerNow: (iso: string) => void;
  onNavigate: (path: string) => void;
}

export function LotDetailPage({
  lotId,
  participant,
  nowMs,
  wsConnected,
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
  const [isBidPulsing, setIsBidPulsing] = useState(false);

  const triggerBidPulse = useCallback(() => {
    setIsBidPulsing(true);
  }, []);

  useEffect(() => {
    if (!isBidPulsing) return;
    const t = window.setTimeout(() => setIsBidPulsing(false), 650);
    return () => window.clearTimeout(t);
  }, [isBidPulsing]);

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
  }, [lotId, loadDetail]);

  useEffect(() => {
    if (!wsConnected) return;
    onSendWs({ type: 'subscribe_lot', lotId });
    return () => {
      onSendWs({ type: 'unsubscribe_lot', lotId });
    };
  }, [lotId, wsConnected, onSendWs]);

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
      triggerBidPulse();
      if (lastWsMessage.antiSnipingExtendedBy > 0) {
        setExtendedBy(lastWsMessage.antiSnipingExtendedBy);
      }
    } else if (lastWsMessage.type === 'lot_closed' && lastWsMessage.lotId === lotId) {
      void loadDetail();
    }
  }, [lastWsMessage, lotId, participant.anonLabel, loadDetail, triggerBidPulse]);

  const handleSubmitBid = async (mode: BidMode, amount: number) => {
    setBidError(null);
    setBidSuccess(null);
    setSubmitting(true);
    try {
      const res = await api.placeBid(lotId, { mode, amount });
      setLot(res.lot);
      if (mode === 'proxy') setYourProxyMax(amount);
      if (res.extendedByMinutes > 0) setExtendedBy(res.extendedByMinutes);
      triggerBidPulse();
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

      <div className="bid-stage-wrapper" style={{ maxWidth: '1080px', margin: '0 auto' }}>
        {/* Radiating 45-degree diagonal emerald circuit lines */}
        <svg
          className={`bid-stage-rays ${isBidPulsing ? 'is-pulsing' : ''}`}
          viewBox="0 0 1200 800"
          preserveAspectRatio="xMidYMid slice"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="cyberRayGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="var(--color-primary)" stopOpacity="0" />
              <stop offset="50%" stopColor="var(--color-primary)" stopOpacity="0.45" />
              <stop offset="100%" stopColor="var(--color-primary)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {/* 45-degree radiating energy diagonals from center */}
          <g stroke="url(#cyberRayGrad)" strokeWidth="1.25">
            <line x1="600" y1="400" x2="120" y2="-80" />
            <line x1="600" y1="400" x2="1080" y2="880" />
            <line x1="600" y1="400" x2="1080" y2="-80" />
            <line x1="600" y1="400" x2="120" y2="880" />
            <line x1="480" y1="400" x2="20" y2="-60" strokeOpacity="0.55" />
            <line x1="720" y1="400" x2="1180" y2="-60" strokeOpacity="0.55" />
            <line x1="480" y1="400" x2="20" y2="860" strokeOpacity="0.55" />
            <line x1="720" y1="400" x2="1180" y2="860" strokeOpacity="0.55" />
          </g>
          <g stroke="var(--color-emerald-border)" strokeWidth="1" strokeOpacity="0.35">
            <polygon points="600,80 920,400 600,720 280,400" />
            <circle cx="240" cy="140" r="3" fill="var(--color-primary)" />
            <circle cx="960" cy="140" r="3" fill="var(--color-primary)" />
            <circle cx="240" cy="660" r="3" fill="var(--color-primary)" />
            <circle cx="960" cy="660" r="3" fill="var(--color-primary)" />
          </g>
        </svg>

        <div className="chamfer-shell">
          <div className="chamfer-core">
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
                gap: '24px',
                alignItems: 'start',
              }}
            >
              {/* Left: Photos + Description */}
              <div style={{ display: 'grid', gap: '16px' }}>
                <section className="card emerald-hairline" style={{ padding: 0, overflow: 'hidden' }}>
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
                        loading="lazy"
                        decoding="async"
                        style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                      />
                    ) : (
                      <span className="muted tabular-readout">No photos uploaded</span>
                    )}
                  </div>
                  {lot.photos.length > 1 && (
                    <div style={{ display: 'flex', gap: '8px', padding: '12px', overflowX: 'auto' }}>
                      {lot.photos.map((p, idx) => (
                        <button
                          key={p.id}
                          type="button"
                          aria-label={`View photo ${idx + 1} of ${lot.photos.length}`}
                          aria-pressed={idx === activePhotoIdx}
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
                          <img
                            src={p.url}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                          />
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
                    Seller: <strong className="tabular-readout">{lot.sellerLabel}</strong> · Increment:{' '}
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
                <section className="chamfer-panel">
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
                  <div
                    className="tabular-readout"
                    style={{
                      fontSize: '30px',
                      fontWeight: 600,
                      marginBottom: '10px',
                      color: lot.status === 'live' ? 'var(--color-primary)' : 'var(--color-text)',
                    }}
                  >
                    {lot.currentPrice} Tokens
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}>
                    <span className="small muted">Leader:</span>
                    {lot.leadingBidderLabel ? (
                      <span className="badge emerald-leader-badge">
                        {lot.leadingBidderLabel}
                        {lot.isYourLead ? ' (You)' : ''}
                      </span>
                    ) : (
                      <span className="small muted">No bids yet</span>
                    )}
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
                      {bids.map((b, idx) => {
                        const highlightRow = idx === 0 || b.isYou;
                        return (
                          <div
                            key={b.id}
                            className={highlightRow ? 'emerald-tint-row' : undefined}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              padding: highlightRow ? undefined : '8px 4px',
                              borderBottom: highlightRow ? undefined : '1px solid var(--color-divider)',
                            }}
                          >
                            <div>
                              <span className="tabular-readout small muted">#{b.sequenceNo}</span>{' '}
                              <strong style={{ color: highlightRow ? 'var(--color-text)' : undefined }}>
                                {b.bidderLabel}
                              </strong>
                              {b.isYou && (
                                <span className="badge emerald-leader-badge" style={{ marginLeft: '6px' }}>
                                  You
                                </span>
                              )}
                              {b.isAutoProxy && (
                                <span className="badge badge-secondary" style={{ marginLeft: '6px' }}>
                                  Auto
                                </span>
                              )}
                            </div>
                            <span
                              className="tabular-readout"
                              style={{
                                fontWeight: 600,
                                color: highlightRow ? 'var(--color-primary)' : 'var(--color-text)',
                              }}
                            >
                              {b.amount} Tokens
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
