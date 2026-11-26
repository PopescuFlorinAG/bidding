// client/src/pages/RoomEntryPage.tsx (DS-001)
import { Moon, Sun } from 'lucide-react';
import { useState } from 'react';
import { api, ApiError } from '../lib/api.ts';

interface RoomEntryPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onAuthenticated: (token: string, recoveryCode?: string) => Promise<void>;
}

type EntryTab = 'join' | 'recover' | 'create';

export function RoomEntryPage({
  theme,
  onToggleTheme,
  onAuthenticated,
}: RoomEntryPageProps) {
  const [tab, setTab] = useState<EntryTab>('join');
  const [roomCode, setRoomCode] = useState('');
  const [nickname, setNickname] = useState('');
  const [adminPin, setAdminPin] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [roomTitle, setRoomTitle] = useState('');
  const [creationKey, setCreationKey] = useState('');
  const [antiSnipe, setAntiSnipe] = useState('2');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const payload: { nickname: string; adminPin?: string } = { nickname };
      if (adminPin.trim()) payload.adminPin = adminPin.trim();
      const res = await api.joinRoom(roomCode, payload);
      await onAuthenticated(res.sessionToken, res.recoveryCode);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to join room.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await api.recoverSession(roomCode, recoveryCode);
      await onAuthenticated(res.sessionToken);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to recover session.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.createRoom({
        title: roomTitle,
        code: roomCode,
        adminPin,
        roomCreationKey: creationKey,
        defaultAntiSnipingMinutes: Number(antiSnipe) || 2,
      });
      const joined = await api.joinRoom(roomCode, {
        nickname: nickname || 'RoomAdmin',
        adminPin,
      });
      await onAuthenticated(joined.sessionToken, joined.recoveryCode);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to create room.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app-shell">
      <header
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '16px 24px',
          background: 'var(--color-surface)',
          borderBottom: '1px solid var(--color-divider)',
        }}
      >
        <span style={{ fontFamily: 'var(--font-heading)', fontSize: '18px', fontWeight: 600 }}>
          Live Auctions
        </span>
        <button
          type="button"
          className="btn"
          aria-label="Toggle theme"
          onClick={onToggleTheme}
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </header>

      <main style={{ flex: 1, display: 'grid', placeItems: 'center', padding: '24px' }}>
        <section className="card" style={{ width: '100%', maxWidth: '460px' }}>
          <h1 className="heading" style={{ marginBottom: '4px' }}>
            Enter an auction room
          </h1>
          <p className="muted small" style={{ margin: '0 0 16px' }}>
            Join with your Discord nickname, recover an active session, or host a new room.
          </p>

          <div
            role="tablist"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: '4px',
              background: 'var(--color-surface-elevated)',
              padding: '4px',
              borderRadius: 'var(--radius-md)',
              marginBottom: '20px',
            }}
          >
            {(['join', 'recover', 'create'] as EntryTab[]).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                className="btn"
                style={{
                  border: tab === t ? '1px solid var(--color-border)' : 'none',
                  background: tab === t ? 'var(--color-surface)' : 'transparent',
                  color: tab === t ? 'var(--color-text)' : 'var(--color-text-muted)',
                }}
                onClick={() => {
                  setTab(t);
                  setError(null);
                }}
              >
                {t === 'join' ? 'Join Room' : t === 'recover' ? 'Recover' : 'Create Room'}
              </button>
            ))}
          </div>

          {error && (
            <div className="alert alert-error small" style={{ marginBottom: '16px' }}>
              {error}
            </div>
          )}

          {tab === 'join' && (
            <form onSubmit={(e) => void handleJoin(e)} style={{ display: 'grid', gap: '12px' }}>
              <div>
                <label className="small muted" htmlFor="join-code">Room Code</label>
                <input
                  id="join-code"
                  className="input mono"
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                  placeholder="DRG2026"
                  required
                />
              </div>
              <div>
                <label className="small muted" htmlFor="join-nick">Discord Nickname</label>
                <input
                  id="join-nick"
                  className="input"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="Kaelen#4012"
                  required
                />
              </div>
              <div>
                <label className="small muted" htmlFor="join-pin">Admin PIN (optional)</label>
                <input
                  id="join-pin"
                  type="password"
                  className="input"
                  value={adminPin}
                  onChange={(e) => setAdminPin(e.target.value)}
                  placeholder="Leave blank for bidder/seller"
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Joining...' : 'Join Room'}
              </button>
            </form>
          )}

          {tab === 'recover' && (
            <form onSubmit={(e) => void handleRecover(e)} style={{ display: 'grid', gap: '12px' }}>
              <div>
                <label className="small muted" htmlFor="rec-code">Room Code</label>
                <input
                  id="rec-code"
                  className="input mono"
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                  required
                />
              </div>
              <div>
                <label className="small muted" htmlFor="rec-key">8-Character Recovery Code</label>
                <input
                  id="rec-key"
                  className="input mono"
                  maxLength={8}
                  value={recoveryCode}
                  onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                  placeholder="A7K9M2PQ"
                  required
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Recovering...' : 'Recover Session'}
              </button>
            </form>
          )}

          {tab === 'create' && (
            <form onSubmit={(e) => void handleCreate(e)} style={{ display: 'grid', gap: '12px' }}>
              <div>
                <label className="small muted" htmlFor="cr-title">Room Title</label>
                <input
                  id="cr-title"
                  className="input"
                  value={roomTitle}
                  onChange={(e) => setRoomTitle(e.target.value)}
                  placeholder="Spring Guild Auction"
                  required
                />
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label className="small muted" htmlFor="cr-code">Room Code</label>
                  <input
                    id="cr-code"
                    className="input mono"
                    value={roomCode}
                    onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                    required
                  />
                </div>
                <div>
                  <label className="small muted" htmlFor="cr-snipe">Anti-Sniping (min)</label>
                  <input
                    id="cr-snipe"
                    type="number"
                    min={0}
                    className="input mono"
                    value={antiSnipe}
                    onChange={(e) => setAntiSnipe(e.target.value)}
                  />
                </div>
              </div>
              <div>
                <label className="small muted" htmlFor="cr-nick">Your Admin Discord Nickname</label>
                <input
                  id="cr-nick"
                  className="input"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="GuildMaster"
                  required
                />
              </div>
              <div>
                <label className="small muted" htmlFor="cr-pin">Admin PIN</label>
                <input
                  id="cr-pin"
                  type="password"
                  className="input"
                  value={adminPin}
                  onChange={(e) => setAdminPin(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="small muted" htmlFor="cr-key">Room Creation Key</label>
                <input
                  id="cr-key"
                  type="password"
                  className="input"
                  value={creationKey}
                  onChange={(e) => setCreationKey(e.target.value)}
                  required
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Creating...' : 'Create & Enter Room'}
              </button>
            </form>
          )}
        </section>
      </main>
    </div>
  );
}
