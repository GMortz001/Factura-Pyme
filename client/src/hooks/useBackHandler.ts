import { useEffect, useRef } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';

interface BackHandlerEntry {
  id: number;
  onBack: () => void;
}

const SENTINEL_KEY = 'posBackSentinel';
const backStack: BackHandlerEntry[] = [];
let nextEntryId = 1;
let popStateAttached = false;
let nativeBackHandle: Awaited<ReturnType<typeof CapacitorApp.addListener>> | null = null;
let nativeBackAttaching = false;
let handlingBack = false;

function isOnSentinelState(): boolean {
  const state = window.history.state as Record<string, unknown> | null;
  return Boolean(state && state[SENTINEL_KEY] === true);
}

function ensureSentinelState(): void {
  if (typeof window === 'undefined' || Capacitor.isNativePlatform()) return;
  if (!isOnSentinelState()) {
    window.history.pushState({ [SENTINEL_KEY]: true }, '');
  }
}

function runTopBackHandler(fromNative: boolean): void {
  if (handlingBack) return;
  handlingBack = true;

  try {
    if (backStack.length === 0) {
      if (fromNative && Capacitor.isNativePlatform()) {
        void CapacitorApp.minimizeApp();
      }
      return;
    }

    const top = backStack.pop();
    if (top) {
      top.onBack();
    }

    if (backStack.length > 0) {
      ensureSentinelState();
    }
  } finally {
    // Pequeño respiro para evitar que popstate y backButton se pisen en el mismo gesto
    window.setTimeout(() => {
      handlingBack = false;
    }, 60);
  }
}

function handleWindowPopState(): void {
  if (Capacitor.isNativePlatform()) return;
  runTopBackHandler(false);
}

function ensureListeners(): void {
  if (typeof window === 'undefined') return;

  if (!Capacitor.isNativePlatform() && !popStateAttached) {
    window.addEventListener('popstate', handleWindowPopState);
    popStateAttached = true;
  }

  if (Capacitor.isNativePlatform() && !nativeBackHandle && !nativeBackAttaching) {
    nativeBackAttaching = true;
    void CapacitorApp.addListener('backButton', ({ canGoBack }) => {
      if (backStack.length > 0) {
        runTopBackHandler(true);
        return;
      }
      if (canGoBack) {
        window.history.back();
        return;
      }
      void CapacitorApp.minimizeApp();
    })
      .then((handle) => {
        nativeBackHandle = handle;
      })
      .finally(() => {
        nativeBackAttaching = false;
      });
  }
}

/**
 * Sincroniza capas de navegación (modales, vista de mesa, roles) con el botón
 * "Atrás" tanto en navegador (estado centinela en `window.history`) como en
 * Android nativo (`@capacitor/app`).
 */
export function useBackHandler(enabled: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack);

  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    ensureListeners();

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