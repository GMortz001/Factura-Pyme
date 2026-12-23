import { useEffect, useState } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener: (event: 'release', listener: () => void) => void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

/**
 * Mantiene la pantalla encendida en tablets de Pizzería y Cocina usando Screen Wake Lock API,
 * re-adquiriendo el bloqueo automáticamente si la pestaña vuelve a primer plano.
 */
export function useWakeLock(enabled: boolean): boolean {
  const [isActive, setIsActive] = useState(false);

  useEffect(() => {
    if (!enabled) return;

    const nav = navigator as unknown as NavigatorWithWakeLock;
    if (!nav.wakeLock) return;

    let cancelled = false;
    let sentinel: WakeLockSentinelLike | null = null;

    async function acquire(): Promise<void> {
      if (cancelled || document.visibilityState !== 'visible' || !nav.wakeLock) return;
      try {
        const lock = await nav.wakeLock.request('screen');
        if (cancelled) {
          void lock.release();
          return;
        }
        sentinel = lock;
        setIsActive(true);
        lock.addEventListener('release', () => {
          if (!cancelled) setIsActive(false);
        });
      } catch {
        if (!cancelled) setIsActive(false);
      }
    }

    function handleVisibilityChange(): void {
      if (document.visibilityState === 'visible') {
        void acquire();
      }
    }

    void acquire();
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (sentinel && !sentinel.released) {
        void sentinel.release().catch(() => undefined);
      }
    };
  }, [enabled]);

  return enabled && isActive;
}
