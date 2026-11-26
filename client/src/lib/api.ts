// client/src/lib/api.ts
// Typed REST HTTP client for C-001 endpoints.

import type { BidMode, IncrementMode, RecordedBidRow } from '../../../shared/bidding.ts';
import type {
  AnonBid,
  LotDetail,
  LotSummary,
  NotificationItem,
  ParticipantPublic,
  RoomPublic,
  SettlementInfo,
} from '../../../shared/types.ts';

const TOKEN_STORAGE_KEY = 'bidding_session_token';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (
    options.body !== undefined &&
    !(options.body instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(path, { ...options, headers });
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!res.ok) {
    const errObj = (parsed ?? {}) as { error?: string; message?: string };
    throw new ApiError(
      res.status,
      errObj.error ?? 'HTTP_ERROR',
      errObj.message ?? `Request failed (${res.status})`,
    );
  }

  return parsed as T;
}

export const api = {
  health: () => request<{ ok: boolean; serverNow: string }>('/api/health'),

  createRoom: (body: {
    title: string;
    code: string;
    adminPin: string;
    roomCreationKey: string;
    defaultAntiSnipingMinutes?: number;
  }) =>
    request<{ room: RoomPublic }>('/api/rooms', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  joinRoom: (
    code: string,
    body: { nickname: string; adminPin?: string },
  ) =>
    request<{
      participant: ParticipantPublic;
      sessionToken: string;
      recoveryCode: string;
    }>(`/api/rooms/${encodeURIComponent(code)}/join`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  recoverSession: (code: string, recoveryCode: string) =>
    request<{
      participant: ParticipantPublic;
      sessionToken: string;
    }>(`/api/rooms/${encodeURIComponent(code)}/recover`, {
      method: 'POST',
      body: JSON.stringify({ recoveryCode }),
    }),

  getMe: () =>
    request<{
      participant: ParticipantPublic;
      room: RoomPublic;
      unreadCount: number;
    }>('/api/me'),

  getActivity: () =>
    request<{
      recoveryCode: string;
      watchedLots: LotSummary[];
      wonLots: LotSummary[];
      soldLots: LotSummary[];
    }>('/api/me/activity'),

  listLots: (code: string, params?: { status?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ serverNow: string; lots: LotSummary[] }>(
      `/api/rooms/${encodeURIComponent(code)}/lots${suffix}`,
    );
  },

  getLot: (id: string) =>
    request<{
      serverNow: string;
      lot: LotDetail;
      bids: AnonBid[];
      yourProxyMax: number | null;
      isWatched: boolean;
      settlement?: SettlementInfo;
    }>(`/api/lots/${encodeURIComponent(id)}`),

  createLot: (body: {
    title: string;
    description?: string;
    startingPrice: number;
    incrementMode: IncrementMode;
    fixedIncrement?: number;
    antiSnipingMinutes?: number;
    startsAt: string;
    endsAt: string;
    photoUrls?: string[];
  }) =>
    request<{ lot: LotDetail }>('/api/lots', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  updateLot: (
    id: string,
    body: {
      title?: string;
      description?: string;
      startingPrice?: number;
      incrementMode?: IncrementMode;
      fixedIncrement?: number;
      antiSnipingMinutes?: number;
      startsAt?: string;
      endsAt?: string;
    },
  ) =>
    request<{ lot: LotDetail }>(`/api/lots/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),

  uploadLotPhoto: (lotId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request<{ photo: { id: string; sortOrder: number; url: string } }>(
      `/api/lots/${encodeURIComponent(lotId)}/photos`,
      { method: 'POST', body: form },
    );
  },

  watchLot: (lotId: string) =>
    request<{ isWatched: boolean }>(
      `/api/lots/${encodeURIComponent(lotId)}/watch`,
      { method: 'POST' },
    ),

  unwatchLot: (lotId: string) =>
    request<{ isWatched: boolean }>(
      `/api/lots/${encodeURIComponent(lotId)}/watch`,
      { method: 'DELETE' },
    ),

  placeBid: (lotId: string, body: { mode: BidMode; amount: number }) =>
    request<{
      lot: LotDetail;
      acceptedBids: RecordedBidRow[];
      extendedByMinutes: number;
    }>(`/api/lots/${encodeURIComponent(lotId)}/bids`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  listNotifications: () =>
    request<{ notifications: NotificationItem[]; unreadCount: number }>(
      '/api/notifications',
    ),

  markNotificationRead: (id: string) =>
    request<{ ok: boolean }>(
      `/api/notifications/${encodeURIComponent(id)}/read`,
      { method: 'POST' },
    ),

  markAllNotificationsRead: () =>
    request<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),

  markPaid: (lotId: string) =>
    request<{ lot: LotDetail }>(
      `/api/lots/${encodeURIComponent(lotId)}/settlement/paid`,
      { method: 'POST' },
    ),

  markHandedOver: (lotId: string) =>
    request<{ lot: LotDetail }>(
      `/api/lots/${encodeURIComponent(lotId)}/settlement/handed-over`,
      { method: 'POST' },
    ),

  cancelLot: (lotId: string) =>
    request<{ lot: LotDetail }>(
      `/api/admin/lots/${encodeURIComponent(lotId)}/cancel`,
      { method: 'POST' },
    ),

  listParticipants: () =>
    request<{ participants: ParticipantPublic[] }>('/api/admin/participants'),

  banParticipant: (id: string) =>
    request<{ participant: ParticipantPublic; affectedLotIds: string[] }>(
      `/api/admin/participants/${encodeURIComponent(id)}/ban`,
      { method: 'POST' },
    ),

  unbanParticipant: (id: string) =>
    request<{ participant: ParticipantPublic }>(
      `/api/admin/participants/${encodeURIComponent(id)}/unban`,
      { method: 'POST' },
    ),

  downloadSettlementReport: async (format: 'csv' | 'json') => {
    const token = getStoredToken();
    const res = await fetch(`/api/admin/settlement-report?format=${format}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new ApiError(res.status, 'EXPORT_FAILED', 'Failed to export report.');
    }
    return res.blob();
  },
};
