// client/src/components/TopBar.tsx
import { Bell, LogOut, Moon, Plus, Shield, Sun, Wifi, WifiOff } from 'lucide-react';
import type { ParticipantPublic, RoomPublic } from '../../../shared/types.ts';

interface TopBarProps {
  room: RoomPublic;
  participant: ParticipantPublic;
  unreadCount: number;
  connected: boolean;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onNavigate: (path: string) => void;
  onSignOut: () => void;
}

export function TopBar({
  room,
  participant,
  unreadCount,
  connected,
  theme,
  onToggleTheme,
  onNavigate,
  onSignOut,
}: TopBarProps) {
  return (
    <header
      style={{
        background: 'var(--color-surface-heavy)',
        borderBottom: '1px solid var(--color-emerald-border)',
        boxShadow: '0 1px 12px var(--color-emerald-glow)',
        padding: '12px 24px',
      }}
    >
      <div
        style={{
          maxWidth: 'var(--container-max)',
          margin: '0 auto',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <button
            type="button"
            className="btn"
            onClick={() => onNavigate('/')}
            style={{
              fontFamily: 'var(--font-heading)',
              fontWeight: 600,
              borderColor: 'var(--color-emerald-border)',
            }}
          >
            {room.title}
          </button>
          <span className="badge badge-primary tabular-readout">{room.code}</span>
          <span
            className={`badge tabular-readout ${connected ? 'emerald-leader-badge' : 'badge-warning'}`}
            title={connected ? 'WebSocket live' : 'Reconnecting'}
          >
            {connected ? <Wifi size={14} /> : <WifiOff size={14} />}
            {connected ? 'Live' : 'Syncing'}
          </span>
        </div>

        <nav
          aria-label="Primary"
          style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px' }}
        >
          <button type="button" className="btn" onClick={() => onNavigate('/lots/new')}>
            <Plus size={16} />
            Sell Lot
          </button>
          <button type="button" className="btn" onClick={() => onNavigate('/me')}>
            <Bell size={16} />
            Activity
            {unreadCount > 0 && (
              <span className="badge badge-warning mono">{unreadCount}</span>
            )}
          </button>
          {participant.isAdmin && (
            <button type="button" className="btn" onClick={() => onNavigate('/admin')}>
              <Shield size={16} />
              Admin
            </button>
          )}
          <button
            type="button"
            className="btn"
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            onClick={onToggleTheme}
          >
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <button
            type="button"
            className="btn"
            aria-label="Sign out"
            onClick={onSignOut}
          >
            <LogOut size={16} />
          </button>
        </nav>
      </div>
    </header>
  );
}
