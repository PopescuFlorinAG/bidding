// client/src/hooks/useServerClock.ts
// Maintains client-to-server clock offset (D-003) and provides a 1s synced tick.

import { useCallback, useEffect, useRef, useState } from 'react';

export function useServerClock() {
  const offsetRef = useRef<number>(0);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const syncFromServerNow = useCallback(
    (serverNowIso: string, clientSentAt?: number) => {
      const serverMs = Date.parse(serverNowIso);
      if (Number.isNaN(serverMs)) return;
      const receivedAt = Date.now();
      const referenceClientMs =
        clientSentAt !== undefined
          ? clientSentAt + (receivedAt - clientSentAt) / 2
          : receivedAt;
      offsetRef.current = serverMs - referenceClientMs;
      setNowMs(receivedAt + offsetRef.current);
    },
    [],
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setNowMs(Date.now() + offsetRef.current);
    }, 1_000);
    return () => clearInterval(timer);
  }, []);

  return { nowMs, syncFromServerNow };
}
