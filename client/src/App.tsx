// client/src/App.tsx
import { useCallback, useEffect, useState } from 'react';
import type { ParticipantPublic, RoomPublic, WsServerMessage } from '../../shared/types.ts';
import { TopBar } from './components/TopBar.tsx';
import { useAuctionSocket } from './hooks/useAuctionSocket.ts';
import { useServerClock } from './hooks/useServerClock.ts';
import { api, getStoredToken, setStoredToken } from './lib/api.ts';
import { AdminPage } from './pages/AdminPage.tsx';
import { CatalogPage } from './pages/CatalogPage.tsx';
import { LotDetailPage } from './pages/LotDetailPage.tsx';
import { LotFormPage } from './pages/LotFormPage.tsx';
import { ProfilePage } from './pages/ProfilePage.tsx';
import { RoomEntryPage } from './pages/RoomEntryPage.tsx';

export function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem('bidding_theme');
    return saved === 'light' ? 'light' : 'dark';
  });
  const [token, setToken] = useState<string | null>(() => getStoredToken());
  const [participant, setParticipant] = useState<ParticipantPublic | null>(null);
  const [room, setRoom] = useState<RoomPublic | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [booting, setBooting] = useState(Boolean(getStoredToken()));
  const [path, setPath] = useState(() => window.location.pathname);
  const [lastWsMessage, setLastWsMessage] = useState<WsServerMessage | null>(null);
  const [bannerRecovery, setBannerRecovery] = useState<string | null>(null);

  const { nowMs, syncFromServerNow } = useServerClock();

  useEffect(() => {
    document.documentElement.dataset['theme'] = theme;
    localStorage.setItem('bidding_theme', theme);
  }, [theme]);

  useEffect(() => {
    const onPopState = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    if (nextPath !== window.location.pathname) {
      window.history.pushState(null, '', nextPath);
      setPath(nextPath);
    }
  }, []);

  const loadSession = useCallback(async () => {
    try {
      const me = await api.getMe();
      setParticipant(me.participant);
      setRoom(me.room);
      setUnreadCount(me.unreadCount);
    } catch {
      setStoredToken(null);
      setToken(null);
      setParticipant(null);
      setRoom(null);
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    if (token) {
      void loadSession();
    } else {
      setBooting(false);
    }
  }, [token, loadSession]);

  const handleWsMessage = useCallback((msg: WsServerMessage) => {
    setLastWsMessage(msg);
    if (msg.type === 'notification_created') {
      setUnreadCount((c) => c + 1);
    }
  }, []);

  const { connected, send: sendWs } = useAuctionSocket({
    token: participant ? token : null,
    onServerNow: syncFromServerNow,
    onMessage: handleWsMessage,
  });

  useEffect(() => {
    const base = 'Live Auctions';
    if (!participant || !room) {
      document.title = `Join Room — ${base}`;
      return;
    }
    if (path === '/lots/new') {
      document.title = `Sell Lot — ${room.title}`;
    } else if (/^\/lots\/[^/]+\/edit$/.test(path)) {
      document.title = `Edit Lot — ${room.title}`;
    } else if (path !== '/lots/new' && /^\/lots\/[^/]+$/.test(path)) {
      document.title = `Lot Detail — ${room.title}`;
    } else if (path === '/me') {
      document.title = `Profile & Activity — ${room.title}`;
    } else if (path === '/admin' && participant.isAdmin) {
      document.title = `Admin & Settlement — ${room.title}`;
    } else {
      document.title = `Auction Catalog — ${room.title}`;
    }
  }, [path, participant, room]);

  const handleAuthenticated = async (newToken: string, recoveryCode?: string) => {
    setStoredToken(newToken);
    setToken(newToken);
    if (recoveryCode) setBannerRecovery(recoveryCode);
    await loadSession();
    navigate('/');
  };

  const handleSignOut = () => {
    setStoredToken(null);
    setToken(null);
    setParticipant(null);
    setRoom(null);
    setBannerRecovery(null);
    navigate('/');
  };

  if (booting) {
    return (
      <div className="app-shell" style={{ display: 'grid', placeItems: 'center' }}>
        <p className="muted">Restoring session...</p>
      </div>
    );
  }

  if (!participant || !room) {
    return (
      <RoomEntryPage
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const lotEditMatch = path.match(/^\/lots\/([^/]+)\/edit$/);
  const lotDetailMatch =
    path !== '/lots/new' ? path.match(/^\/lots\/([^/]+)$/) : null;

  return (
    <div className="app-shell">
      <TopBar
        room={room}
        participant={participant}
        unreadCount={unreadCount}
        connected={connected}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onNavigate={navigate}
        onSignOut={handleSignOut}
      />

      {bannerRecovery && (
        <div className="container" style={{ paddingBottom: 0 }}>
          <div
            className="alert alert-warning small"
            style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
          >
            <span>
              Save your 8-character recovery code:{' '}
              <strong className="mono">{bannerRecovery}</strong>
            </span>
            <button type="button" className="btn" onClick={() => setBannerRecovery(null)}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {path === '/lots/new' ? (
        <LotFormPage room={room} onNavigate={navigate} />
      ) : lotEditMatch ? (
        <LotFormPage lotId={lotEditMatch[1]!} room={room} onNavigate={navigate} />
      ) : lotDetailMatch ? (
        <LotDetailPage
          lotId={lotDetailMatch[1]!}
          participant={participant}
          nowMs={nowMs}
          wsConnected={connected}
          lastWsMessage={lastWsMessage}
          onSendWs={sendWs}
          onSyncServerNow={syncFromServerNow}
          onNavigate={navigate}
        />
      ) : path === '/me' ? (
        <ProfilePage
          participant={participant}
          onUnreadChange={setUnreadCount}
          onNavigate={navigate}
        />
      ) : path === '/admin' && participant.isAdmin ? (
        <AdminPage room={room} onNavigate={navigate} />
      ) : (
        <CatalogPage
          room={room}
          nowMs={nowMs}
          lastWsMessage={lastWsMessage}
          onSyncServerNow={syncFromServerNow}
          onNavigate={navigate}
        />
      )}
    </div>
  );
}
