// client/src/hooks/useAuctionSocket.ts
// WebSocket client hook implementing C-002 (auto-reconnect, clock_ping, subscriptions).

import { useCallback, useEffect, useRef, useState } from 'react';
import type { WsClientMessage, WsServerMessage } from '../../../shared/types.ts';

export function useAuctionSocket(params: {
  token: string | null;
  onServerNow: (serverNow: string, clientSentAt?: number) => void;
  onMessage: (msg: WsServerMessage) => void;
}) {
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const onServerNowRef = useRef(params.onServerNow);
  const onMessageRef = useRef(params.onMessage);

  onServerNowRef.current = params.onServerNow;
  onMessageRef.current = params.onMessage;

  const send = useCallback((msg: WsClientMessage) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(msg));
    }
  }, []);

  useEffect(() => {
    if (!params.token) {
      setConnected(false);
      return;
    }

    let closedByCleanup = false;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws?token=${encodeURIComponent(params.token!)}`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        setConnected(true);
        ws.send(
          JSON.stringify({
            type: 'clock_ping',
            clientSentAt: Date.now(),
          } satisfies WsClientMessage),
        );
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as WsServerMessage;
          if (msg.type === 'clock_pong') {
            onServerNowRef.current(msg.serverNow, msg.clientSentAt);
          } else if ('serverNow' in msg) {
            onServerNowRef.current(msg.serverNow);
          }
          onMessageRef.current(msg);
        } catch {
          // ignore malformed payload
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (!closedByCleanup) {
          const delay = Math.min(10_000, 500 * Math.pow(2, attempt++));
          reconnectTimer = window.setTimeout(connect, delay);
        }
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        send({ type: 'clock_ping', clientSentAt: Date.now() });
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      closedByCleanup = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [params.token, send]);

  return { connected, send };
}
