// client/src/components/CountdownTimer.tsx
import { Clock } from 'lucide-react';
import type { LotStatus } from '../../../shared/bidding.ts';

interface CountdownTimerProps {
  status: LotStatus;
  startsAt: string;
  endsAt: string;
  nowMs: number;
  extendedByMinutes?: number;
}

function formatDuration(ms: number): string {
  if (ms <= 0) return '00:00';
  const totalSec = Math.floor(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (days > 0) return `${days}d ${pad(hours)}h ${pad(mins)}m`;
  if (hours > 0) return `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  return `${pad(mins)}:${pad(secs)}`;
}

export function CountdownTimer({
  status,
  startsAt,
  endsAt,
  nowMs,
  extendedByMinutes = 0,
}: CountdownTimerProps) {
  if (status === 'closed') {
    return <span className="badge mono">Closed</span>;
  }
  if (status === 'cancelled') {
    return <span className="badge badge-error mono">Cancelled</span>;
  }

  const targetIso = status === 'upcoming' ? startsAt : endsAt;
  const remainingMs = Date.parse(targetIso) - nowMs;
  const isEndingSoon = status === 'live' && remainingMs > 0 && remainingMs <= 10 * 60_000;
  const isAntiSnipingActive = extendedByMinutes > 0;
  const badgeClass =
    isEndingSoon || isAntiSnipingActive
      ? 'badge-warning'
      : status === 'live'
        ? 'badge-primary'
        : '';

  return (
    <span
      className={`badge tabular-readout ${badgeClass}`}
      title={status === 'upcoming' ? 'Starts in' : 'Time remaining'}
    >
      <Clock size={13} />
      {status === 'upcoming' ? 'Starts ' : ''}
      {formatDuration(remainingMs)}
      {extendedByMinutes > 0 && ` (+${extendedByMinutes}m)`}
    </span>
  );
}
