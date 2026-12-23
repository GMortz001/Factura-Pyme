import { useEffect, useRef } from 'react';

interface BackHandlerEntry {
  id: number;
  onBack: () => void;
}

const SENTINEL_KEY = 'posBackSentinel';
const backStack: BackHandlerEntry[] = [];
let nextEntryId = 1;
let listenerAttached = false;

function isOnSentinelState(): boolean {
  const state = window.history.state as Record<string, unknown> | null;
  return Boolean(state && state[SENTINEL_KEY] === true);
}

function ensureSentinelState(): void {
  if (typeof window === 'undefined') return;
  if (!isOnSentinelState()) {
    window.history.pushState({ [SENTINEL_KEY]: true }, '');
  }
}

function handleWindowPopState(): void {
  if (backStack.length === 0) return;

  const top = backStack.pop();
  if (top) {
    top.onBack();
  }

  // Si todavía quedan capas abiertas debajo (ej. cuenta de mesa o rol activo),
  // reponemos el estado centinela para que el siguiente "Atrás" también sea interceptado.
  if (backStack.length > 0) {
    ensureSentinelState();
  }
}

function ensurePopStateListener(): void {
  if (listenerAttached || typeof window === 'undefined') return;
  window.addEventListener('popstate', handleWindowPopState);
  listenerAttached = true;
}

/**
 * Sincroniza capas de navegación (modales, vista de mesa, roles) con el botón "Atrás"
 * mediante un estado centinela único en `window.history`.
 * Nunca invoca `history.back()` al desmontar por botones de UI, evitando cierres
 * inesperados por carreras asíncronas de `popstate`.
 */
export function useBackHandler(enabled: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack);

  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    ensurePopStateListener();

    const id = nextEntryId++;
    backStack.push({
      id,
      onBack: () => onBackRef.current(),
    });
    ensureSentinelState();

    return () => {
      const idx = backStack.findIndex((entry) => entry.id === id);
      if (idx !== -1) {
        backStack.splice(idx, 1);
      }
    };
  }, [enabled]);
}
