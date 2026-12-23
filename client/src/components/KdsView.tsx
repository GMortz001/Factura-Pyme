import { useCallback, useEffect, useRef, useState } from 'react';
import { useWakeLock } from '../hooks/useWakeLock';
import { api } from '../services/api';
import type { KdsBatchCard, Station, UpdatableKdsStatus } from '../types';
import {
  dispatchPosEventAlert,
  playBellConfirmationChime,
} from '../utils/alerts';
import {
  computeLiveMinutes,
  formatColombiaTime,
  formatElapsedDuration,
  getDelaySemaphore,
} from '../utils/format';
import {
  IconAlert,
  IconBell,
  IconCheck,
  IconClock,
  IconFlame,
  IconHistory,
  IconPizza,
  IconRefresh,
  IconSun,
  IconX,
} from './Icons';
import { KdsHistoryPanel } from './KdsHistoryPanel';

interface KdsViewProps {
  station: Station;
  onConnectionChange: (online: boolean) => void;
}

const POLL_INTERVAL_MS = 3000;

export function KdsView({ station, onConnectionChange }: KdsViewProps) {
  const wakeLockActive = useWakeLock(true);
  const [activeTab, setActiveTab] = useState<'QUEUE' | 'HISTORY'>('QUEUE');
  const [batches, setBatches] = useState<KdsBatchCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [updatingItemId, setUpdatingItemId] = useState<number | null>(null);
  const [updatingBatchId, setUpdatingBatchId] = useState<number | null>(null);
  const [highlightedBatchIds, setHighlightedBatchIds] = useState<Set<number>>(
    () => new Set()
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bellNotice, setBellNotice] = useState<string | null>(null);
  const [ringingBellKey, setRingingBellKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [selectedBatchId, setSelectedBatchId] = useState<number | null>(null);

  const seenItemIdsRef = useRef<Set<number>>(new Set());
  const initializedStationRef = useRef<Station | null>(null);
  const eventCursorRef = useRef<number | null>(null);

  const fetchKdsQueue = useCallback(async () => {
    try {
      const response = await api.getKdsByStation(station);
      onConnectionChange(true);
      setErrorMsg(null);

      const isInitialSnapshotForStation = initializedStationRef.current !== station;

      if (isInitialSnapshotForStation) {
        const initialSet = new Set<number>();
        for (const item of response.items) {
          initialSet.add(item.id);
        }
        seenItemIdsRef.current = initialSet;
        initializedStationRef.current = station;
      } else {
        const newlyArrivedBatches: KdsBatchCard[] = [];
        for (const batch of response.batches) {
          const hasUnseenItem = batch.items.some(
            (item) => !seenItemIdsRef.current.has(item.id)
          );
          if (hasUnseenItem) newlyArrivedBatches.push(batch);
          for (const item of batch.items) {
            seenItemIdsRef.current.add(item.id);
          }
        }

        if (newlyArrivedBatches.length > 0) {
          const freshIds = new Set<number>(highlightedBatchIds);
          for (const incoming of newlyArrivedBatches) {
            freshIds.add(incoming.batch_id);
          }
          setHighlightedBatchIds(freshIds);
        }
      }

      setSelectedBatchId((currentId) =>
        currentId !== null &&
        response.batches.some((batch) => batch.batch_id === currentId)
          ? currentId
          : null
      );
      setBatches(response.batches);
    } catch (err) {
      onConnectionChange(false);
      setErrorMsg(
        err instanceof Error ? err.message : 'Error consultando comandas.'
      );
    } finally {
      setLoading(false);
    }
  }, [station, onConnectionChange, highlightedBatchIds]);

  const pollStationEvents = useCallback(async () => {
    try {
      const feed =
        eventCursorRef.current === null
          ? await api.getPosEvents(station)
          : await api.getPosEvents(station, eventCursorRef.current);

      if (eventCursorRef.current === null) {
        eventCursorRef.current = feed.latest_event_id;
        return;
      }

      eventCursorRef.current = Math.max(
        eventCursorRef.current,
        feed.latest_event_id
      );
      for (const event of feed.events) {
        dispatchPosEventAlert(event);
      }
    } catch (err) {
      console.error(`Error consultando eventos de ${station}:`, err);
    }
  }, [station]);

  useEffect(() => {
    eventCursorRef.current = null;
    let pollTimer: number | null = null;
    let clockTimer: number | null = null;

    const stopPolling = (): void => {
      if (pollTimer !== null) window.clearInterval(pollTimer);
      if (clockTimer !== null) window.clearInterval(clockTimer);
      pollTimer = null;
      clockTimer = null;
    };

    const startPolling = (): void => {
      if (document.visibilityState !== 'visible' || pollTimer !== null) return;
      void fetchKdsQueue();
      void pollStationEvents();
      pollTimer = window.setInterval(() => {
        void fetchKdsQueue();
        void pollStationEvents();
      }, POLL_INTERVAL_MS);
      clockTimer = window.setInterval(() => setNowMs(Date.now()), 1000);
    };

    const handleVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
        startPolling();
      } else {
        stopPolling();
      }
    };
    startPolling();
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      stopPolling();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [station]);

  useEffect(() => {
    if (selectedBatchId === null) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setSelectedBatchId(null);
    };
    document.addEventListener('keydown', closeOnEscape);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [selectedBatchId]);

  const selectedBatch =
    batches.find((batch) => batch.batch_id === selectedBatchId) ?? null;

  async function handleAdvanceItem(
    itemId: number,
    nextStatus: UpdatableKdsStatus
  ): Promise<void> {
    setUpdatingItemId(itemId);
    try {
      await api.updateKdsItemStatus(itemId, nextStatus);
      await fetchKdsQueue();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo actualizar el estado.'
      );
    } finally {
      setUpdatingItemId(null);
    }
  }

  async function handleAdvanceEntireBatch(
    batch: KdsBatchCard,
    targetStatus: 'PREPARING' | 'READY'
  ): Promise<void> {
    setUpdatingBatchId(batch.batch_id);
    try {
      const eligible = batch.items.filter((i) =>
        targetStatus === 'PREPARING' ? i.prep_status === 'PENDING' : true
      );
      await Promise.all(
        eligible.map((item) => api.updateKdsItemStatus(item.id, targetStatus))
      );
      await fetchKdsQueue();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo actualizar la ronda.'
      );
    } finally {
      setUpdatingBatchId(null);
    }
  }

  async function handleRingStationBell(batch?: KdsBatchCard): Promise<void> {
    const key = batch ? `batch-${batch.batch_id}` : 'station';
    if (ringingBellKey !== null) return;
    setRingingBellKey(key);
    setErrorMsg(null);
    try {
      const res = await api.ringStationBell(
        station,
        batch
          ? {
              tableNumber: batch.table_number,
              sessionId: batch.session_id,
              batchId: batch.batch_id,
              shiftOrderNumber: batch.shift_order_number ?? batch.batch_id,
            }
          : undefined
      );
      playBellConfirmationChime();
      setBellNotice(res.event.title);
      setTimeout(() => setBellNotice(null), 3500);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo enviar el timbre a Mesero.'
      );
    } finally {
      setRingingBellKey(null);
    }
  }

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="pos-card inline-flex flex-wrap items-center gap-1 rounded-xl p-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('QUEUE')}
            className={`inline-flex min-h-12 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition ${
              activeTab === 'QUEUE'
                ? 'bg-[#111827] text-white'
                : 'text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]'
            }`}
          >
            {station === 'PIZZERIA' ? (
              <IconPizza width={16} height={16} />
            ) : (
              <IconFlame width={16} height={16} />
            )}
            <span>Comandas activas ({batches.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('HISTORY')}
            className={`inline-flex min-h-12 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition ${
              activeTab === 'HISTORY'
                ? 'bg-[#111827] text-white'
                : 'text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]'
            }`}
          >
            <IconHistory width={16} height={16} />
            <span>Historial del turno</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {wakeLockActive && (
            <span className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-[#1B7A56]/25 bg-[#ECF8F2] px-3 text-xs font-semibold text-[#1B7A56]">
              <IconSun width={14} height={14} />
              <span>Pantalla activa</span>
            </span>
          )}
          <button
            type="button"
            disabled={ringingBellKey !== null}
            onClick={() => void handleRingStationBell()}
            aria-label="Timbrar a Mesero"
            title="Timbrar a Mesero"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#E5E7EB] bg-white text-[#6B7280] transition hover:border-[#C83E2B]/40 hover:bg-[#FDF2F0] hover:text-[#C83E2B] active:scale-[0.98] disabled:opacity-50"
          >
            <IconBell width={16} height={16} />
            <span className="sr-only">
              {ringingBellKey === 'station' ? 'Timbrando...' : 'Timbrar a Mesero'}
            </span>
          </button>
          {activeTab === 'QUEUE' && (
            <button
              type="button"
              onClick={() => void fetchKdsQueue()}
              className="pos-card inline-flex min-h-12 items-center gap-1.5 rounded-xl px-4 text-sm font-semibold text-[#111827] hover:bg-[#F3F4F6]"
            >
              <IconRefresh width={15} height={15} />
              <span>Actualizar</span>
            </button>
          )}
        </div>
      </div>

      {bellNotice && (
        <div className="inline-flex items-center gap-2 rounded-xl border border-[#1B7A56]/30 bg-[#ECF8F2] px-3.5 py-2 text-xs font-bold text-[#1B7A56]">
          <IconBell width={14} height={14} />
          <span>Enviado a Mesero: {bellNotice}</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3.5 text-sm font-semibold text-[#B91C1C]">
          {errorMsg}
        </div>
      )}

      {activeTab === 'HISTORY' ? (
        <KdsHistoryPanel station={station} />
      ) : loading && batches.length === 0 ? (
        <div className="pos-card rounded-2xl p-12 text-center text-sm font-semibold text-[#6B7280]">
          Cargando comandas...
        </div>
      ) : batches.length === 0 ? (
        <div className="pos-card rounded-2xl p-14 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-[#ECF8F2] text-[#1B7A56]">
            <IconCheck width={24} height={24} />
          </div>
          <p className="text-lg font-bold text-[#111827]">Estación al día</p>
          <p className="mt-1 text-sm font-medium text-[#6B7280]">
            No hay comandas pendientes. Las nuevas rondas sonarán automáticamente.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3">
          {batches.map((batch) => {
            const liveMin = computeLiveMinutes(batch.batch_created_at || batch.opened_at, nowMs);
            const semaphore = getDelaySemaphore(liveMin);
            const isFresh = highlightedBatchIds.has(batch.batch_id);
            const orderNumber = batch.shift_order_number ?? batch.batch_id;

            let timerBadgeClass = 'bg-[#ECF8F2] text-[#1B7A56]';
            if (semaphore === 'AMBER') {
              timerBadgeClass = 'bg-[#FEF6E7] text-[#A85605]';
            } else if (semaphore === 'RED') {
              timerBadgeClass = 'bg-[#FEF2F2] text-[#B91C1C]';
            }

            const counterpartLabel =
              station === 'PIZZERIA' ? 'Cocina' : 'Pizzería';
            const isUpdatingBatch = updatingBatchId === batch.batch_id;
            const hasPendingItems = batch.items.some((item) => item.prep_status === 'PENDING');

            return (
              <article
                key={batch.batch_id}
                className={`pos-card overflow-hidden rounded-xl shadow-sm transition hover:border-[#9CA3AF] hover:shadow-md ${
                  isFresh ? 'border-2 border-[#C83E2B]' : ''
                }`}
              >
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-label={`Ver detalle de la orden ${orderNumber}, ${
                    batch.table_number === 0 ? 'para llevar' : `mesa ${batch.table_number}`
                  }, ronda ${batch.batch_number}`}
                  onClick={() => {
                    setSelectedBatchId(batch.batch_id);
                    if (isFresh) {
                      setHighlightedBatchIds((prev) => {
                        const copy = new Set(prev);
                        copy.delete(batch.batch_id);
                        return copy;
                      });
                    }
                  }}
                  className="block w-full cursor-pointer text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#111827]"
                >
                  <div className="space-y-2.5 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2">
                      <span className="inline-flex shrink-0 items-center justify-center rounded-lg bg-[#111827] px-2 py-1 text-sm font-extrabold text-white tabular-nums">
                        #{orderNumber}
                      </span>
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-extrabold leading-5 text-[#111827]">
                          {batch.table_number === 0
                            ? 'Para llevar'
                            : batch.table_label ||
                              (batch.table_number >= 14
                                ? `Mesa ${batch.table_number}+`
                                : `Mesa ${batch.table_number}`)}
                        </h3>
                        <p className="text-[11px] font-semibold text-[#6B7280]">
                          Ronda #{batch.batch_number}
                          {isFresh && <span className="ml-1.5 text-[#C83E2B]">· Nueva</span>}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-extrabold tabular-nums ${timerBadgeClass}`}
                    >
                      <IconClock width={13} height={13} />
                      {formatElapsedDuration(
                        batch.batch_created_at || batch.opened_at,
                        nowMs
                      )}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {batch.has_cross_station && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#FEF2F2] px-1.5 py-0.5 text-[10px] font-extrabold text-[#B91C1C]">
                        <IconAlert width={11} height={11} />
                        Con {counterpartLabel.toLowerCase()}
                      </span>
                    )}
                  </div>

                  <ul className="space-y-1 border-t border-[#E5E7EB] pt-2">
                    {batch.items.map((item) => (
                      <li
                        key={item.id}
                        className="flex min-w-0 items-center justify-between gap-2 text-xs"
                      >
                        <span className="min-w-0 truncate font-semibold text-[#111827]" title={item.product_name_snapshot}>
                          <span className="mr-1 tabular-nums text-[#6B7280]">
                            {item.quantity}×
                          </span>
                          {item.product_name_snapshot}
                        </span>
                        <span
                          className={`shrink-0 text-[10px] font-bold ${
                            item.prep_status === 'PREPARING'
                              ? 'text-[#A85605]'
                              : 'text-[#6B7280]'
                          }`}
                        >
                          {item.prep_status === 'PREPARING' ? 'Preparando' : 'Pendiente'}
                        </span>
                      </li>
                    ))}
                  </ul>
                  </div>
                </button>

                <div className="px-3 pb-3">
                  <div className="grid grid-cols-2 gap-1.5 border-t border-[#E5E7EB] pt-2">
                    <button
                      type="button"
                      disabled={isUpdatingBatch || !hasPendingItems}
                      onClick={() => void handleAdvanceEntireBatch(batch, 'PREPARING')}
                      className="min-h-9 rounded-lg border border-[#C96A09]/40 bg-[#FEF6E7] px-2 text-xs font-extrabold text-[#A85605] transition hover:bg-[#FDECC8] disabled:opacity-50"
                    >
                      Preparando
                    </button>
                    <button
                      type="button"
                      disabled={isUpdatingBatch}
                      onClick={() => void handleAdvanceEntireBatch(batch, 'READY')}
                      className="min-h-9 rounded-lg bg-[#1B7A56] px-2 text-xs font-extrabold text-white transition hover:bg-[#156245] disabled:opacity-50"
                    >
                      Listo
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {selectedBatch && (
        <KdsBatchDetailModal
          batch={selectedBatch}
          station={station}
          nowMs={nowMs}
          updatingItemId={updatingItemId}
          ringingBell={ringingBellKey === `batch-${selectedBatch.batch_id}`}
          onClose={() => setSelectedBatchId(null)}
          onAdvanceItem={handleAdvanceItem}
          onRingBell={() => void handleRingStationBell(selectedBatch)}
        />
      )}
    </section>
  );
}

interface KdsBatchDetailModalProps {
  batch: KdsBatchCard;
  station: Station;
  nowMs: number;
  updatingItemId: number | null;
  ringingBell: boolean;
  onClose: () => void;
  onAdvanceItem: (itemId: number, nextStatus: UpdatableKdsStatus) => Promise<void>;
  onRingBell: () => void;
}

function KdsBatchDetailModal({
  batch,
  station,
  nowMs,
  updatingItemId,
  ringingBell,
  onClose,
  onAdvanceItem,
  onRingBell,
}: KdsBatchDetailModalProps) {
  const orderNumber = batch.shift_order_number ?? batch.batch_id;
  const counterpartLabel = station === 'PIZZERIA' ? 'Cocina' : 'Pizzería';
  const counterpartStatus = batch.counterpart_status;
  const counterpartTone =
    counterpartStatus?.status === 'READY' ||
    counterpartStatus?.status === 'DELIVERED'
      ? 'border-[#1B7A56]/25 bg-[#ECF8F2] text-[#1E7E5A]'
      : counterpartStatus?.status === 'PREPARING'
        ? 'border-[#D97706]/30 bg-[#FEF6E7] text-[#A85605]'
        : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#111827]';

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/45 p-2 backdrop-blur-sm sm:p-5"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`kds-order-${batch.batch_id}-title`}
        className="animate-sheet flex max-h-[94dvh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-white/70 bg-white/90 shadow-2xl backdrop-blur-2xl"
      >
        <header className="flex items-start justify-between gap-4 border-b border-[#E5E7EB] bg-white/80 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="rounded-lg bg-[#111827] px-2.5 py-1 text-base font-extrabold text-white tabular-nums">
                #{orderNumber}
              </span>
              <h2
                id={`kds-order-${batch.batch_id}-title`}
                className="text-xl font-extrabold tracking-tight text-[#111827] sm:text-2xl"
              >
                {batch.table_number === 0
                  ? 'Para llevar'
                  : batch.table_label ||
                    (batch.table_number >= 14
                      ? `Mesa ${batch.table_number}+`
                      : `Mesa ${batch.table_number}`)}
              </h2>
            </div>
            <p className="mt-1 text-xs font-semibold text-[#6B7280] sm:text-sm">
              Ronda #{batch.batch_number} ·{' '}
              {formatColombiaTime(batch.batch_created_at || batch.opened_at)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              disabled={ringingBell}
              onClick={onRingBell}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#C83E2B] px-3 text-xs font-bold text-white transition hover:bg-[#B03221] disabled:opacity-50"
            >
              <IconBell width={14} height={14} />
              <span>{ringingBell ? 'Timbrando...' : 'Timbrar'}</span>
            </button>
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-[#F3F4F6] px-3 py-2 text-sm font-extrabold text-[#111827] tabular-nums">
              <IconClock width={15} height={15} />
              {formatElapsedDuration(
                batch.batch_created_at || batch.opened_at,
                nowMs
              )}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar detalle"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#E5E7EB] bg-white text-[#6B7280] transition hover:bg-[#F3F4F6] hover:text-[#111827]"
            >
              <IconX width={18} height={18} />
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
          {batch.has_cross_station && (
            <section
              className={`rounded-2xl border p-4 ${counterpartTone}`}
              aria-label={`Sincronía con ${counterpartLabel}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold">
                  Sincronía con {counterpartLabel}
                </h3>
                {counterpartStatus && (
                  <span className="rounded-lg bg-white/80 px-2.5 py-1 text-xs font-bold">
                    {counterpartStatus.summary_label}
                  </span>
                )}
              </div>
              {batch.cross_station_alert && (
                <p className="mt-1 text-xs font-semibold">
                  {batch.cross_station_alert.replace(/^⚠️\s*/, '')}
                </p>
              )}
              {counterpartStatus?.items && counterpartStatus.items.length > 0 ? (
                <ul className="mt-3 space-y-2">
                  {counterpartStatus.items.map((item) => {
                    const itemStatus =
                      item.prep_status === 'PREPARING'
                        ? 'Preparando'
                        : item.prep_status === 'READY'
                          ? 'Listo'
                          : item.prep_status === 'DELIVERED'
                            ? 'Entregado'
                            : 'Pendiente';
                    return (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-black/5 bg-white/75 px-3 py-2 text-sm"
                      >
                        <span className="font-semibold text-[#111827]">
                          <span className="mr-1 tabular-nums text-[#6B7280]">
                            {item.quantity}×
                          </span>
                          {item.product_name_snapshot}
                        </span>
                        <span className="text-xs font-bold">{itemStatus}</span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                counterpartStatus?.items_summary && (
                  <p className="mt-2 text-sm font-semibold">
                    {counterpartStatus.items_summary}
                  </p>
                )
              )}
              {!counterpartStatus && (
                <p className="mt-2 text-sm font-medium">
                  Aún no hay estado de la otra estación.
                </p>
              )}
            </section>
          )}

          <section aria-label="Ítems de la comanda">
            <h3 className="mb-2 text-sm font-extrabold uppercase tracking-wide text-[#6B7280]">
              Ítems de esta ronda
            </h3>
            <ul className="space-y-3">
              {batch.items.map((item) => {
                const isBusy = updatingItemId === item.id;
                const isPreparing = item.prep_status === 'PREPARING';
                return (
                  <li
                    key={item.id}
                    className={`rounded-2xl border p-3 sm:p-4 ${
                      isPreparing
                        ? 'border-[#C96A09]/40 bg-[#FEF6E7]/60'
                        : 'border-[#E5E7EB] bg-[#F9FAFB]'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <p className="min-w-0 flex-1 text-sm font-extrabold leading-snug text-[#111827] sm:text-base">
                        <span className="mr-2 inline-flex rounded-lg bg-[#111827] px-2 py-0.5 text-xs font-extrabold text-white tabular-nums">
                          {item.quantity}×
                        </span>
                        {item.product_name_snapshot}
                      </p>
                      <span
                        className={`shrink-0 rounded-lg px-2 py-1 text-xs font-bold ${
                          isPreparing
                            ? 'bg-[#C96A09] text-white'
                            : 'border border-[#E5E7EB] bg-white text-[#6B7280]'
                        }`}
                      >
                        {isPreparing ? 'Preparando' : 'Pendiente'}
                      </span>
                    </div>

                    {(item.missing_ingredients?.length ?? 0) > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {item.missing_ingredients?.map((ingredient) => (
                          <span
                            key={ingredient}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#D97706]/35 bg-[#FEF6E7] px-2 py-1 text-xs font-bold text-[#A85605]"
                          >
                            <IconAlert width={13} height={13} />
                            {ingredient}
                          </span>
                        ))}
                      </div>
                    )}
                    {item.notes && (
                      <p className="mt-2 rounded-xl border border-[#C96A09]/25 bg-white px-3 py-2 text-sm font-semibold text-[#A85605]">
                        Nota: {item.notes}
                      </p>
                    )}

                    <div className="mt-3 flex flex-wrap gap-2">
                      {item.prep_status === 'PENDING' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void onAdvanceItem(item.id, 'PREPARING')}
                          className="min-h-11 flex-1 rounded-xl bg-[#C96A09] px-4 text-sm font-extrabold text-white transition hover:bg-[#A85605] disabled:opacity-50"
                        >
                          Preparando
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void onAdvanceItem(item.id, 'READY')}
                        className="min-h-11 flex-1 rounded-xl border border-[#1B7A56] bg-white px-4 text-sm font-extrabold text-[#1B7A56] transition hover:bg-[#ECF8F2] disabled:opacity-50"
                      >
                        Listo
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
