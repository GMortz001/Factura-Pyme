import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { AlertBannerMessage, PosEventItem } from '../types';

type BannerListener = (banners: readonly AlertBannerMessage[]) => void;

const VIBRATION_PATTERN_NEW_BATCH: number[] = [250, 100, 250, 100, 400];
const VIBRATION_PATTERN_TEST: number[] = [180, 80, 220];
const POS_NOTIFICATION_CHANNEL_ID = 'pos-events';

let sharedAudioCtx: AudioContext | null = null;
let audioUnlocked = false;
let activeBanners: AlertBannerMessage[] = [];
const bannerListeners = new Set<BannerListener>();

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as Window & { webkitAudioContext?: typeof AudioContext };
  return window.AudioContext ?? win.webkitAudioContext ?? null;
}

function ensureAudioContext(): AudioContext | null {
  if (sharedAudioCtx) {
    return sharedAudioCtx;
  }
  const Ctor = getAudioContextConstructor();
  if (!Ctor) {
    return null;
  }
  sharedAudioCtx = new Ctor();
  return sharedAudioCtx;
}

export function isVibrationSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

export function isAudioReady(): boolean {
  return audioUnlocked && sharedAudioCtx !== null && sharedAudioCtx.state === 'running';
}

/**
 * Sintetiza una campana doble/triple de alta visibilidad acústica mediante Web Audio API
 * diseñada para escucharse con claridad sobre el ruido ambiente de hornos y cocina.
 */
function playToneSequence(
  ctx: AudioContext,
  notes: ReadonlyArray<{ freq: number; startOffset: number; duration: number; gain: number }>
): void {
  const baseTime = ctx.currentTime + 0.01;

  for (const note of notes) {
    const osc = ctx.createOscillator();
    const harmonic = ctx.createOscillator();
    const envelope = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(note.freq, baseTime + note.startOffset);

    harmonic.type = 'sine';
    harmonic.frequency.setValueAtTime(note.freq * 2, baseTime + note.startOffset);

    const harmonicGain = ctx.createGain();
    harmonicGain.gain.setValueAtTime(0.28, baseTime + note.startOffset);

    envelope.gain.setValueAtTime(0.0001, baseTime + note.startOffset);
    envelope.gain.exponentialRampToValueAtTime(
      note.gain,
      baseTime + note.startOffset + 0.02
    );
    envelope.gain.exponentialRampToValueAtTime(
      0.0001,
      baseTime + note.startOffset + note.duration
    );

    osc.connect(envelope);
    harmonic.connect(harmonicGain);
    harmonicGain.connect(envelope);
    envelope.connect(ctx.destination);

    osc.start(baseTime + note.startOffset);
    harmonic.start(baseTime + note.startOffset);

    osc.stop(baseTime + note.startOffset + note.duration + 0.02);
    harmonic.stop(baseTime + note.startOffset + note.duration + 0.02);
  }
}

/**
 * Desbloquea el AudioContext tras el toque explícito del usuario en "Activar Sonido y Vibración"
 * y reproduce un timbre corto de confirmación junto con vibración háptica.
 */
export async function unlockAndTestAlerts(): Promise<{
  audioUnlocked: boolean;
  vibrated: boolean;
}> {
  const ctx = ensureAudioContext();
  if (ctx) {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    audioUnlocked = ctx.state === 'running';

    playToneSequence(ctx, [
      { freq: 784, startOffset: 0, duration: 0.14, gain: 0.45 },
      { freq: 1046.5, startOffset: 0.16, duration: 0.24, gain: 0.55 },
    ]);
  }

  let vibrated = false;
  if (isVibrationSupported()) {
    vibrated = navigator.vibrate(VIBRATION_PATTERN_TEST);
  }

  try {
    if (Capacitor.isNativePlatform()) {
      const { display } = await LocalNotifications.checkPermissions();
      if (display !== 'granted') {
        await LocalNotifications.requestPermissions();
      }
      if (Capacitor.getPlatform() === 'android') {
        await LocalNotifications.createChannel({
          id: POS_NOTIFICATION_CHANNEL_ID,
          name: 'Alertas de pedidos',
          description: 'Nuevas comandas, pedidos listos y timbres de estación.',
          importance: 4,
          vibration: false,
        });
      }
    } else if (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'default'
    ) {
      await Notification.requestPermission();
    }
  } catch (err) {
    console.error('No se pudieron habilitar las notificaciones locales:', err);
  }

  return { audioUnlocked, vibrated };
}

export function playComandaSound(isCrossStation: boolean): void {
  const ctx = ensureAudioContext();
  if (!ctx) {
    return;
  }

  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined);
  }

  // Secuencia fuerte de llamada de comanda; si tiene estación cruzada añade un segundo repique urgente
  const sequence = isCrossStation
    ? [
        { freq: 880, startOffset: 0, duration: 0.18, gain: 0.65 },
        { freq: 1174.66, startOffset: 0.19, duration: 0.18, gain: 0.7 },
        { freq: 1396.91, startOffset: 0.38, duration: 0.28, gain: 0.75 },
        { freq: 880, startOffset: 0.75, duration: 0.18, gain: 0.65 },
        { freq: 1396.91, startOffset: 0.95, duration: 0.34, gain: 0.8 },
      ]
    : [
        { freq: 880, startOffset: 0, duration: 0.18, gain: 0.6 },
        { freq: 1108.73, startOffset: 0.2, duration: 0.18, gain: 0.65 },
        { freq: 1318.51, startOffset: 0.4, duration: 0.32, gain: 0.72 },
      ];

  playToneSequence(ctx, sequence);
}

export function triggerHapticAlert(): boolean {
  if (!isVibrationSupported()) {
    return false;
  }
  return navigator.vibrate(VIBRATION_PATTERN_NEW_BATCH);
}

/**
 * Timbre local corto de confirmación táctil/sonora cuando Cocina o Pizzería toca "Timbrar a Mesero".
 */
export function playBellConfirmationChime(): void {
  const ctx = ensureAudioContext();
  if (ctx) {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    playToneSequence(ctx, [
      { freq: 1046.5, startOffset: 0, duration: 0.14, gain: 0.5 },
      { freq: 1318.51, startOffset: 0.15, duration: 0.22, gain: 0.6 },
    ]);
  }
  if (isVibrationSupported()) {
    navigator.vibrate(VIBRATION_PATTERN_TEST);
  }
}

function emitBanners(): void {
  const snapshot = [...activeBanners];
  for (const listener of bannerListeners) {
    listener(snapshot);
  }
}

export function subscribeAlertBanners(listener: BannerListener): () => void {
  bannerListeners.add(listener);
  listener([...activeBanners]);
  return () => {
    bannerListeners.delete(listener);
  };
}

export function dismissAlertBanner(id: string): void {
  activeBanners = activeBanners.filter((b) => b.id !== id);
  emitBanners();
}

export function clearAllAlertBanners(): void {
  activeBanners = [];
  emitBanners();
}

export function dispatchIncomingBatchAlert(params: {
  title: string;
  subtitle: string;
  crossStationWarning: string | null;
}, eventId?: number): void {
  const isCross = params.crossStationWarning !== null;
  const isVisible =
    typeof document === 'undefined' || document.visibilityState === 'visible';
  if (isVisible) {
    playComandaSound(isCross);
    triggerHapticAlert();
  }

  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const nextBanner: AlertBannerMessage = {
    id,
    title: params.title,
    subtitle: params.subtitle,
    crossStationWarning: params.crossStationWarning,
    createdAt: Date.now(),
  };

  activeBanners = [nextBanner, ...activeBanners].slice(0, 4);
  emitBanners();

  setTimeout(() => {
    dismissAlertBanner(id);
  }, 14000);

  const bodyText = params.crossStationWarning
    ? `${params.subtitle} · ${params.crossStationWarning}`
    : params.subtitle;

  if (eventId !== undefined && Capacitor.isNativePlatform()) {
    void showNativeEventNotification(eventId, params.title, bodyText);
  } else if (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    Notification.permission === 'granted' &&
    document.visibilityState === 'hidden'
  ) {
    try {
      new Notification(params.title, {
        body: bodyText,
        tag: `kds-alert-${id}`,
      });
    } catch {
      // Algunos WebViews Android no soportan el constructor directo de Notification
    }
  }
}

export function dispatchPosEventAlert(event: PosEventItem): void {
  dispatchIncomingBatchAlert(
    {
      title: event.title,
      subtitle: event.body,
      crossStationWarning:
        event.event_type === 'STATION_BELL' ? 'TIMBRE DE ESTACIÓN' : null,
    },
    event.id
  );
}

async function showNativeEventNotification(
  eventId: number,
  title: string,
  body: string
): Promise<void> {
  try {
    const { display } = await LocalNotifications.checkPermissions();
    if (display !== 'granted') return;

    if (Capacitor.getPlatform() === 'android') {
      await LocalNotifications.createChannel({
        id: POS_NOTIFICATION_CHANNEL_ID,
        name: 'Alertas de pedidos',
        description: 'Nuevas comandas, pedidos listos y timbres de estación.',
        importance: 4,
        vibration: false,
      });
    }

    const notificationId = eventId % 2_147_483_647 || 1;
    await LocalNotifications.schedule({
      notifications: [
        {
          id: notificationId,
          title,
          body,
          schedule: { at: new Date(Date.now() + 250) },
          channelId: POS_NOTIFICATION_CHANNEL_ID,
          extra: { eventId },
        },
      ],
    });
  } catch (err) {
    console.error(`No se pudo mostrar la notificación del evento ${eventId}:`, err);
  }
}
