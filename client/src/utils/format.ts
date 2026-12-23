const copFormatter = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const plainIntFormatter = new Intl.NumberFormat('es-CO', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/**
 * Formatea un valor entero en pesos colombianos sin decimales (ej. "$ 45.000").
 */
export function formatCop(amountCop: number): string {
  const safeInteger = Number.isFinite(amountCop) ? Math.trunc(amountCop) : 0;
  return copFormatter.format(safeInteger);
}

export function formatThousands(amountCop: number): string {
  const safeInteger = Number.isFinite(amountCop) ? Math.trunc(amountCop) : 0;
  return plainIntFormatter.format(safeInteger);
}

/**
 * Formatea una entrada numérica con puntos de miles colombianos en tiempo real
 * mientras el cajero escribe (ej. "10000" -> "10.000", "250000" -> "250.000").
 */
export function formatCopInput(rawDigits: string): string {
  const digits = rawDigits.replace(/[^\d]/g, '').replace(/^0+(?=\d)/, '');
  if (digits.length === 0) return '';
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function computeLiveMinutes(openedAtIso: string | null, nowMs: number = Date.now()): number {
  if (!openedAtIso) {
    return 0;
  }
  const openedMs = Date.parse(openedAtIso);
  if (Number.isNaN(openedMs)) {
    return 0;
  }
  return Math.max(0, Math.floor((nowMs - openedMs) / 60000));
}

export function formatElapsedDuration(openedAtIso: string | null, nowMs: number = Date.now()): string {
  if (!openedAtIso) {
    return '0 min';
  }
  const openedMs = Date.parse(openedAtIso);
  if (Number.isNaN(openedMs)) {
    return '0 min';
  }
  const totalSeconds = Math.max(0, Math.floor((nowMs - openedMs) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const remMin = minutes % 60;
    return `${hours}h ${String(remMin).padStart(2, '0')}m`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')} min`;
}

export type DelaySemaphore = 'GREEN' | 'AMBER' | 'RED';

/**
 * Semáforo operativo del restaurante según tiempo de espera desde llegada:
 * <15m verde, 15-25m ámbar, >25m rojo.
 */
export function getDelaySemaphore(elapsedMinutes: number): DelaySemaphore {
  if (elapsedMinutes < 15) {
    return 'GREEN';
  }
  if (elapsedMinutes <= 25) {
    return 'AMBER';
  }
  return 'RED';
}

export function formatColombiaTime(isoString: string | null | undefined): string {
  if (!isoString) {
    return '--:--';
  }
  const ms = Date.parse(isoString);
  if (Number.isNaN(ms)) {
    return '--:--';
  }
  return new Intl.DateTimeFormat('es-CO', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'America/Bogota',
  }).format(new Date(ms));
}

/**
 * Convierte una hora "HH:mm" (24 h) a formato colombiano de 12 horas ("5:15 p. m.", "12:00 a. m.").
 */
export function formatHhMm12h(hhMm: string | null | undefined): string {
  if (!hhMm || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hhMm.trim())) {
    return '--:--';
  }
  const [hStr, mStr] = hhMm.trim().split(':');
  const h = Number(hStr);
  const suffix = h >= 12 ? 'p. m.' : 'a. m.';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${mStr} ${suffix}`;
}

/**
 * Extrae la hora "HH:mm" en zona horaria America/Bogota a partir de un timestamp ISO.
 */
export function extractBogotaHhMm(isoString: string | null | undefined): string | null {
  if (!isoString) return null;
  const ms = Date.parse(isoString);
  if (Number.isNaN(ms)) return null;
  const parts = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'America/Bogota',
  }).formatToParts(new Date(ms));
  const hour = parts.find((p) => p.type === 'hour')?.value;
  const minute = parts.find((p) => p.type === 'minute')?.value;
  if (!hour || !minute) return null;
  const cleanHour = hour === '24' ? '00' : hour;
  return `${cleanHour}:${minute}`;
}

/**
 * Calcula horas exactas trabajadas (minutos / 60 redondeado a 2 decimales, sin redondear a media hora),
 * soportando cruce de medianoche (ej. 17:15 -> 00:00 = 6.75 horas).
 */
export function computeExactWorkedHours(
  entryTime: string,
  exitTime: string
): number | null {
  const re = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (!re.test(entryTime.trim()) || !re.test(exitTime.trim())) {
    return null;
  }
  const [inH, inM] = entryTime.trim().split(':').map(Number);
  const [outH, outM] = exitTime.trim().split(':').map(Number);
  const entryMinutes = (inH ?? 0) * 60 + (inM ?? 0);
  const exitMinutes = (outH ?? 0) * 60 + (outM ?? 0);
  if (entryMinutes === exitMinutes) {
    return null;
  }
  const elapsedMinutes =
    exitMinutes > entryMinutes
      ? exitMinutes - entryMinutes
      : 24 * 60 - entryMinutes + exitMinutes;
  return Math.round((elapsedMinutes / 60) * 100) / 100;
}

export function formatWorkedHours(hours: number): string {
  if (!Number.isFinite(hours)) return '0';
  return String(Math.round(hours * 100) / 100);
}

/**
 * Formatea cualquier método de pago actual o histórico agrupando pagos digitales
 * y mostrando su canal opcional (Nequi, Llave, Transferencia).
 */
export function formatPaymentMethodLabel(
  method: string,
  channel?: string | null
): string {
  if (method === 'EFECTIVO') return 'Efectivo';
  if (method === 'TARJETA') return 'Tarjeta';
  const cleanChannel =
    channel && channel.trim().length > 0
      ? channel.trim()
      : method === 'NEQUI'
        ? 'Nequi'
        : method === 'TRANSFERENCIA'
          ? 'Transferencia'
          : method === 'DAVIPLATA'
            ? 'Daviplata'
            : null;
  return cleanChannel ? `Pago digital · ${cleanChannel}` : 'Pago digital';
}
