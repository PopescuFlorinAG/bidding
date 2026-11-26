// client/src/pages/AdminPage.tsx (DS-006)
import { Download } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import type { LotSummary, ParticipantPublic, RoomPublic } from '../../../shared/types.ts';
import { api, ApiError } from '../lib/api.ts';

interface AdminPageProps {
  room: RoomPublic;
  onNavigate: (path: string) => void;
}

export function AdminPage({ room, onNavigate }: AdminPageProps) {
  const [participants, setParticipants] = useState<ParticipantPublic[]>([]);
  const [lots, setLots] = useState<LotSummary[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [pRes, lRes] = await Promise.all([
        api.listParticipants(),
        api.listLots(room.code),
      ]);
      setParticipants(pRes.participants);
      setLots(lRes.lots);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load admin data.');
    }
  }, [room.code]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleBan = async (id: string) => {
    setError(null);
    setMessage(null);
    try {
      const res = await api.banParticipant(id);
      setMessage(
        `Banned ${res.participant.nickname}. Replayed ${res.affectedLotIds.length} live lot(s).`,
      );
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ban failed.');
    }
  };

  const handleUnban = async (id: string) => {
    setError(null);
    setMessage(null);
    try {
      const res = await api.unbanParticipant(id);
      setMessage(`Unbanned ${res.participant.nickname}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unban failed.');
    }
  };

  const handleCancelLot = async (lotId: string) => {
    setError(null);
    try {
      await api.cancelLot(lotId);
      setMessage('Lot cancelled.');
      await loadData();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Cancel failed.');
    }
  };

  const handleDownload = async (format: 'csv' | 'json') => {
    const blob = await api.downloadSettlementReport(format);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `settlement-report-${room.code}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <main className="container" style={{ display: 'grid', gap: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <h1 className="heading">Admin Moderation &amp; Settlement</h1>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button type="button" className="btn" onClick={() => void handleDownload('csv')}>
            <Download size={15} /> Export CSV
          </button>
          <button type="button" className="btn" onClick={() => void handleDownload('json')}>
            <Download size={15} /> Export JSON
          </button>
        </div>
      </div>

      {message && <div className="alert alert-success small">{message}</div>}
      {error && <div className="alert alert-error small">{error}</div>}

      <section className="card" style={{ overflowX: 'auto' }}>
        <h2 className="subheading" style={{ marginBottom: '12px' }}>
          Participants ({participants.length})
        </h2>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--color-divider)', textAlign: 'left' }}>
              <th style={{ padding: '8px' }}>Discord Nickname</th>
              <th style={{ padding: '8px' }}>Anon Label</th>
              <th style={{ padding: '8px' }}>Role</th>
              <th style={{ padding: '8px' }}>Status</th>
              <th style={{ padding: '8px' }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {participants.map((p) => (
              <tr key={p.id} style={{ borderBottom: '1px solid var(--color-divider)' }}>
                <td style={{ padding: '8px' }}>{p.nickname}</td>
                <td style={{ padding: '8px' }} className="mono">{p.anonLabel}</td>
                <td style={{ padding: '8px' }}>{p.isAdmin ? 'Admin' : 'Member'}</td>
                <td style={{ padding: '8px' }}>
                  <span className={`badge ${p.isBanned ? 'badge-error' : 'badge-primary'}`}>
                    {p.isBanned ? 'Banned' : 'Active'}
                  </span>
                </td>
                <td style={{ padding: '8px' }}>
                  {p.isBanned ? (
                    <button type="button" className="btn" onClick={() => void handleUnban(p.id)}>
                      Unban
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={p.isAdmin}
                      onClick={() => void handleBan(p.id)}
                    >
                      Ban &amp; Replay
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card" style={{ overflowX: 'auto' }}>
        <h2 className="subheading" style={{ marginBottom: '12px' }}>
          Lots &amp; Settlement ({lots.length})
        </h2>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--color-divider)', textAlign: 'left' }}>
              <th style={{ padding: '8px' }}>Title</th>
              <th style={{ padding: '8px' }}>Status</th>
              <th style={{ padding: '8px' }}>Price</th>
              <th style={{ padding: '8px' }}>Org Fee</th>
              <th style={{ padding: '8px' }}>Settlement</th>
              <th style={{ padding: '8px' }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {lots.map((l) => (
              <tr key={l.id} style={{ borderBottom: '1px solid var(--color-divider)' }}>
                <td style={{ padding: '8px' }}>
                  <button
                    type="button"
                    onClick={() => onNavigate(`/lots/${l.id}`)}
                    style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontWeight: 600 }}
                  >
                    {l.title}
                  </button>
                </td>
                <td style={{ padding: '8px' }}>{l.status}</td>
                <td style={{ padding: '8px' }} className="mono">{l.currentPrice}</td>
                <td style={{ padding: '8px' }} className="mono">0 Tokens</td>
                <td style={{ padding: '8px' }}>{l.settlementStatus}</td>
                <td style={{ padding: '8px' }}>
                  {(l.status === 'live' || l.status === 'upcoming') && (
                    <button
                      type="button"
                      className="btn btn-danger"
                      onClick={() => void handleCancelLot(l.id)}
                    >
                      Cancel Lot
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  );
}
