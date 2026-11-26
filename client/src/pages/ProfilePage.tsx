// client/src/pages/ProfilePage.tsx (DS-005)
import { Copy } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { LotSummary, NotificationItem, ParticipantPublic } from '../../../shared/types.ts';
import { api } from '../lib/api.ts';

interface ProfilePageProps {
  participant: ParticipantPublic;
  onUnreadChange: (count: number) => void;
  onNavigate: (path: string) => void;
}

export function ProfilePage({
  participant,
  onUnreadChange,
  onNavigate,
}: ProfilePageProps) {
  const [recoveryCode, setRecoveryCode] = useState('');
  const [watched, setWatched] = useState<LotSummary[]>([]);
  const [won, setWon] = useState<LotSummary[]>([]);
  const [sold, setSold] = useState<LotSummary[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [copied, setCopied] = useState(false);

  const loadAll = useCallback(async () => {
    const [act, notifRes] = await Promise.all([
      api.getActivity(),
      api.listNotifications(),
    ]);
    setRecoveryCode(act.recoveryCode);
    setWatched(act.watchedLots);
    setWon(act.wonLots);
    setSold(act.soldLots);
    setNotifications(notifRes.notifications);
    onUnreadChange(notifRes.unreadCount);
  }, [onUnreadChange]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCopy = async () => {
    if (!recoveryCode) return;
    await navigator.clipboard.writeText(recoveryCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleReadAll = async () => {
    await api.markAllNotificationsRead();
    await loadAll();
  };

  const handleMarkNotification = async (id: string) => {
    await api.markNotificationRead(id);
    await loadAll();
  };

  const handleSettlement = async (lotId: string, action: 'paid' | 'handed_over') => {
    if (action === 'paid') await api.markPaid(lotId);
    else await api.markHandedOver(lotId);
    await loadAll();
  };

  return (
    <main className="container" style={{ maxWidth: '960px', display: 'grid', gap: '20px' }}>
      <h1 className="heading">My Activity &amp; Recovery</h1>

      <section className="card" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <div className="small muted">
            Signed in as <strong>{participant.nickname}</strong> ({participant.anonLabel})
          </div>
          <div className="small muted" style={{ marginTop: '4px' }}>
            Session Recovery Code (keep private):
          </div>
          <div className="mono" style={{ fontSize: '20px', color: 'var(--color-secondary)', marginTop: '2px' }}>
            {recoveryCode || '--------'}
          </div>
        </div>
        <button type="button" className="btn" onClick={() => void handleCopy()}>
          <Copy size={15} /> {copied ? 'Copied!' : 'Copy Code'}
        </button>
      </section>

      <section className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <h2 className="subheading">Notifications ({notifications.length})</h2>
          <button type="button" className="btn" onClick={() => void handleReadAll()}>
            Mark all read
          </button>
        </div>
        {notifications.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>No notifications yet.</p>
        ) : (
          <div style={{ display: 'grid', gap: '8px' }}>
            {notifications.map((n) => (
              <div
                key={n.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                  paddingBottom: '8px',
                  borderBottom: '1px solid var(--color-divider)',
                }}
              >
                <button
                  type="button"
                  onClick={() => onNavigate(`/lots/${n.lotId}`)}
                  style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', cursor: 'pointer' }}
                >
                  {n.message}
                </button>
                {n.readAt === null ? (
                  <button type="button" className="btn small" onClick={() => void handleMarkNotification(n.id)}>
                    Mark read
                  </button>
                ) : (
                  <span className="muted small">Read</span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="subheading" style={{ marginBottom: '12px' }}>Watched Lots ({watched.length})</h2>
        {watched.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>No watched lots yet.</p>
        ) : (
          <div style={{ display: 'grid', gap: '8px' }}>
            {watched.map((l) => (
              <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '8px', borderBottom: '1px solid var(--color-divider)' }}>
                <button type="button" className="btn" onClick={() => onNavigate(`/lots/${l.id}`)}>
                  {l.title}
                </button>
                <span className="mono">{l.currentPrice} Tokens · {l.status}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="subheading" style={{ marginBottom: '12px' }}>Won Lots ({won.length})</h2>
        {won.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>No won lots yet.</p>
        ) : (
          <div style={{ display: 'grid', gap: '8px' }}>
            {won.map((l) => (
              <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '8px', borderBottom: '1px solid var(--color-divider)' }}>
                <div>
                  <button type="button" className="btn" onClick={() => onNavigate(`/lots/${l.id}`)}>
                    {l.title}
                  </button>
                  <span className="small muted" style={{ marginLeft: '8px' }}>
                    Seller: <strong className="mono">{l.sellerLabel}</strong>
                  </span>
                </div>
                <span className="badge badge-success mono">
                  {l.currentPrice} Tokens · {l.settlementStatus}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <h2 className="subheading" style={{ marginBottom: '12px' }}>Sold / Listed Lots ({sold.length})</h2>
        {sold.length === 0 ? (
          <p className="muted small" style={{ margin: 0 }}>You have not listed any lots yet.</p>
        ) : (
          <div style={{ display: 'grid', gap: '8px' }}>
            {sold.map((l) => (
              <div key={l.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', paddingBottom: '8px', borderBottom: '1px solid var(--color-divider)' }}>
                <div>
                  <button type="button" className="btn" onClick={() => onNavigate(`/lots/${l.id}`)}>
                    {l.title}
                  </button>
                  <span className="mono small" style={{ marginLeft: '8px' }}>
                    {l.currentPrice} Tokens · {l.status} ({l.settlementStatus})
                  </span>
                </div>
                {l.status === 'closed' && l.settlementStatus !== 'unsold' && (
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      type="button"
                      className="btn btn-primary"
                      style={{ minHeight: '34px' }}
                      disabled={l.settlementStatus !== 'pending'}
                      onClick={() => void handleSettlement(l.id, 'paid')}
                    >
                      Mark Paid
                    </button>
                    <button
                      type="button"
                      className="btn"
                      disabled={l.settlementStatus === 'handed_over'}
                      onClick={() => void handleSettlement(l.id, 'handed_over')}
                    >
                      Mark Handed Over
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </main>
  );
}
