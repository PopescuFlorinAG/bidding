// client/src/pages/CatalogPage.tsx (DS-002)
import { useCallback, useEffect, useState } from 'react';
import type { LotSummary, RoomPublic, WsServerMessage } from '../../../shared/types.ts';
import { LotCard } from '../components/LotCard.tsx';
import { api, ApiError } from '../lib/api.ts';

interface CatalogPageProps {
  room: RoomPublic;
  nowMs: number;
  lastWsMessage: WsServerMessage | null;
  onSyncServerNow: (iso: string) => void;
  onNavigate: (path: string) => void;
}

const STATUS_FILTERS = ['all', 'live', 'upcoming', 'closed'] as const;

export function CatalogPage({
  room,
  nowMs,
  lastWsMessage,
  onSyncServerNow,
  onNavigate,
}: CatalogPageProps) {
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_FILTERS)[number]>('all');
  const [query, setQuery] = useState('');
  const [lots, setLots] = useState<LotSummary[]>([]);
  const [watchedIds, setWatchedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLots = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [res, act] = await Promise.all([
        api.listLots(room.code, {
          ...(statusFilter !== 'all' ? { status: statusFilter } : {}),
          ...(query.trim() ? { q: query.trim() } : {}),
        }),
        api.getActivity(),
      ]);
      onSyncServerNow(res.serverNow);
      setLots(res.lots);
      setWatchedIds(new Set(act.watchedLots.map((l) => l.id)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load lots.');
    } finally {
      setLoading(false);
    }
  }, [room.code, statusFilter, query, onSyncServerNow]);

  useEffect(() => {
    void loadLots();
  }, [loadLots]);

  // Apply real-time WS updates to catalog cards
  useEffect(() => {
    if (!lastWsMessage) return;
    if (lastWsMessage.type === 'bid_accepted') {
      setLots((prev) =>
        prev.map((l) =>
          l.id === lastWsMessage.lotId
            ? {
                ...l,
                currentPrice: lastWsMessage.currentPrice,
                nextMinBid: lastWsMessage.nextMinBid,
                leadingBidderLabel: lastWsMessage.leadingBidderLabel,
                endsAt: lastWsMessage.endsAt,
                bidCount: l.bidCount + 1,
              }
            : l,
        ),
      );
    } else if (lastWsMessage.type === 'lot_closed') {
      setLots((prev) =>
        prev.map((l) =>
          l.id === lastWsMessage.lotId
            ? {
                ...l,
                status: 'closed',
                settlementStatus: lastWsMessage.settlementStatus,
              }
            : l,
        ),
      );
    } else if (lastWsMessage.type === 'lot_snapshot') {
      setLots((prev) =>
        prev.map((l) => (l.id === lastWsMessage.lot.id ? lastWsMessage.lot : l)),
      );
    }
  }, [lastWsMessage]);

  const handleToggleWatch = async (lotId: string) => {
    const isWatched = watchedIds.has(lotId);
    try {
      if (isWatched) {
        await api.unwatchLot(lotId);
        setWatchedIds((prev) => {
          const next = new Set(prev);
          next.delete(lotId);
          return next;
        });
      } else {
        await api.watchLot(lotId);
        setWatchedIds((prev) => new Set(prev).add(lotId));
      }
    } catch {
      // ignore
    }
  };

  return (
    <main className="container">
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          marginBottom: '20px',
        }}
      >
        <h1 className="heading">Auction Catalog</h1>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => onNavigate('/lots/new')}
        >
          + List a Lot
        </button>
      </div>

      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '12px',
          marginBottom: '24px',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {STATUS_FILTERS.map((s) => (
            <button
              key={s}
              type="button"
              className={`btn ${statusFilter === s ? 'btn-primary' : ''}`}
              style={{ minHeight: '36px' }}
              onClick={() => setStatusFilter(s)}
            >
              {s[0]!.toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
        <input
          className="input"
          style={{ maxWidth: '280px' }}
          placeholder="Search lots..."
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      {loading ? (
        <p className="muted">Loading lots...</p>
      ) : lots.length === 0 ? (
        <section className="card" style={{ textAlign: 'center', padding: '40px' }}>
          <p className="muted" style={{ marginBottom: '16px' }}>
            No lots match this filter yet.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onNavigate('/lots/new')}
          >
            Create the first Lot
          </button>
        </section>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
            gap: '16px',
          }}
        >
          {lots.map((lot) => (
            <LotCard
              key={lot.id}
              lot={lot}
              nowMs={nowMs}
              isWatched={watchedIds.has(lot.id)}
              onOpen={(id) => onNavigate(`/lots/${id}`)}
              onToggleWatch={(id) => void handleToggleWatch(id)}
            />
          ))}
        </div>
      )}
    </main>
  );
}
