import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import type {
  LiveTableStatus,
  OrderItemDetail,
  PaySessionResponse,
  PrepStatus,
  SessionDetailResponse,
  WorkerPayoutRecord,
} from '../types';
import {
  formatColombiaTime,
  formatCop,
  formatElapsedDuration,
} from '../utils/format';
import { countRegisteredWorkers } from '../utils/workerPayouts';
import { CancelItemModal } from './CancelItemModal';
import { CancelSessionModal } from './CancelSessionModal';
import { CashierHistoryPanel } from './CashierHistoryPanel';
import { DailyReportPanel } from './DailyReportPanel';
import {
  IconChart,
  IconCheck,
  IconHistory,
  IconReceipt,
  IconRefresh,
  IconSliders,
  IconSwitch,
} from './Icons';
import { MenuAvailabilityPanel } from './MenuAvailabilityPanel';
import { PaymentPanel } from './PaymentPanel';
import { SplitBillModal } from './SplitBillModal';
import { TipDistributionModal } from './TipDistributionModal';
import { TransferTableModal } from './TransferTableModal';

interface CashierViewProps {
  onConnectionChange: (online: boolean) => void;
}

const CASHIER_ITEM_STATUS: Record<PrepStatus, { text: string; style: string }> = {
  PENDING: {
    text: 'Pendiente',
    style: 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280]',
  },
  PREPARING: { text: 'Preparando', style: 'bg-[#FEF6E7] text-[#A85605]' },
  READY: { text: 'Listo', style: 'bg-[#1B7A56] text-white' },
  DELIVERED: { text: 'Entregado', style: 'bg-[#ECF8F2] text-[#1B7A56]' },
  CANCELLED: { text: 'Anulado', style: 'bg-[#FEF2F2] text-[#B91C1C]' },
};

export function CashierView({ onConnectionChange }: CashierViewProps) {
  const [activeTab, setActiveTab] = useState<'CHECKOUT' | 'HISTORY' | 'REPORT' | 'STOCK'>(
    'CHECKOUT'
  );
  const [openTables, setOpenTables] = useState<LiveTableStatus[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [sessionDetail, setSessionDetail] = useState<SessionDetailResponse | null>(null);
  const [itemToCancel, setItemToCancel] = useState<OrderItemDetail | null>(null);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [showCancelSessionModal, setShowCancelSessionModal] = useState(false);
  const [serviceTipSelection, setServiceTipSelection] = useState<{
    sessionId: number;
    amountCop: number;
  } | null>(null);
  const [showSplitBillModal, setShowSplitBillModal] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<PaySessionResponse | null>(null);
  const [tipDistribution, setTipDistribution] = useState<{
    shiftId: number;
    businessDate: string;
    totalTipsCop: number;
    isLateDistribution: boolean;
    existingPayouts: WorkerPayoutRecord[];
  } | null>(null);
  const [loadingTipDistribution, setLoadingTipDistribution] = useState(false);
  const [tipNotice, setTipNotice] = useState<string | null>(null);
  const [tipWorkersError, setTipWorkersError] = useState<string | null>(null);
  const [registeredTipWorkerCount, setRegisteredTipWorkerCount] = useState<number | null>(
    null
  );
  const [pendingTipsCop, setPendingTipsCop] = useState<number | null>(null);
  const [hasPriorTipDistribution, setHasPriorTipDistribution] = useState(false);
  const [tipStatusError, setTipStatusError] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const refreshTipWorkerCount = useCallback(async () => {
    try {
      const payouts = await api.getWorkerPayouts();
      setRegisteredTipWorkerCount(
        payouts.shift ? countRegisteredWorkers(payouts.payouts) : 0
      );
      setTipWorkersError(null);
    } catch (err) {
      setRegisteredTipWorkerCount(null);
      setTipWorkersError(
        err instanceof Error
          ? err.message
          : 'No se pudo verificar cuántos trabajadores están registrados.'
      );
    }
  }, []);

  const refreshTipStatus = useCallback(async () => {
    try {
      const report = await api.getDailyReport();
      const shift = report.active_shift ?? report.shift;
      if (!shift) {
        setPendingTipsCop(0);
        setHasPriorTipDistribution(false);
        setTipStatusError(null);
        return;
      }

      const shiftReport =
        report.shift?.id === shift.id
          ? report
          : await api.getDailyReport({ shiftId: shift.id });
      setPendingTipsCop(
        Math.max(
          0,
          shiftReport.tip_distribution?.pending_tips_cop ??
            shiftReport.total_service_tips_cop ??
            0
        )
      );
      setHasPriorTipDistribution(Boolean(shiftReport.tip_distribution));
      setTipStatusError(null);
    } catch (err) {
      setPendingTipsCop(null);
      setTipStatusError(
        err instanceof Error
          ? err.message
          : 'No se pudo actualizar el estado de las propinas.'
      );
    }
  }, []);

  const loadOpenTables = useCallback(async () => {
    try {
      const res = await api.getTables();
      onConnectionChange(true);
      const occupied = res.tables.filter(
        (t) => t.status === 'OCCUPIED' && t.session_id !== null
      );
      setOpenTables(occupied);
      setErrorMsg(null);

      setSelectedSessionId((currentId) => {
        if (currentId && occupied.some((t) => t.session_id === currentId)) {
          return currentId;
        }
        return occupied[0]?.session_id ?? null;
      });
    } catch (err) {
      onConnectionChange(false);
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudieron cargar las cuentas abiertas.'
      );
    }
  }, [onConnectionChange]);

  const loadSelectedSession = useCallback(async (sessionId: number) => {
    try {
      const detail = await api.getSessionDetail(sessionId);
      setSessionDetail(detail);
    } catch {
      setSessionDetail(null);
    }
  }, []);

  useEffect(() => {
    const initialTipRefreshId = window.setTimeout(
      () => void refreshTipWorkerCount(),
      0
    );
    const initialTipStatusRefreshId = window.setTimeout(
      () => void refreshTipStatus(),
      0
    );
    let active = true;
    api
      .getTables()
      .then((res) => {
        if (!active) return;
        onConnectionChange(true);
        const occupied = res.tables.filter(
          (t) => t.status === 'OCCUPIED' && t.session_id !== null
        );
        setOpenTables(occupied);
        setErrorMsg(null);
        setSelectedSessionId((currentId) => {
          if (currentId && occupied.some((t) => t.session_id === currentId)) {
            return currentId;
          }
          return occupied[0]?.session_id ?? null;
        });
      })
      .catch((err: unknown) => {
        if (!active) return;
        onConnectionChange(false);
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'No se pudieron cargar las cuentas abiertas.'
        );
      });

    const poll = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      void loadOpenTables();
    }, 7000);
    const tipPoll = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshTipWorkerCount();
        void refreshTipStatus();
      }
    }, 15000);
    const clock = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      setNowMs(Date.now());
    }, 1000);
    const handleVisibility = (): void => {
      if (document.visibilityState === 'visible') {
        setNowMs(Date.now());
        void loadOpenTables();
        if (selectedSessionId !== null) {
          void loadSelectedSession(selectedSessionId);
        }
        void refreshTipWorkerCount();
        void refreshTipStatus();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      active = false;
      window.clearTimeout(initialTipRefreshId);
      window.clearTimeout(initialTipStatusRefreshId);
      clearInterval(poll);
      clearInterval(tipPoll);
      clearInterval(clock);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [
    loadOpenTables,
    loadSelectedSession,
    onConnectionChange,
    refreshTipWorkerCount,
    refreshTipStatus,
    selectedSessionId,
  ]);

  useEffect(() => {
    if (selectedSessionId === null) return;
    let active = true;
    api
      .getSessionDetail(selectedSessionId)
      .then((detail) => {
        if (active) setSessionDetail(detail);
      })
      .catch(() => {
        if (active) setSessionDetail(null);
      });
    return () => {
      active = false;
    };
  }, [selectedSessionId]);

  useEffect(() => {
    if (!lastReceipt) return;

    const timeoutId = window.setTimeout(() => setLastReceipt(null), 5000);
    return () => window.clearTimeout(timeoutId);
  }, [lastReceipt]);

  async function handleConfirmCancellation(
    reason: string,
    quantity: number
  ): Promise<void> {
    if (!sessionDetail || !itemToCancel) return;
    await api.cancelSessionItem(
      sessionDetail.session.id,
      itemToCancel.id,
      reason,
      quantity
    );
    setItemToCancel(null);
    await Promise.all([
      loadSelectedSession(sessionDetail.session.id),
      loadOpenTables(),
    ]);
  }

  function handlePaymentSuccess(receipt: PaySessionResponse): void {
    setLastReceipt(receipt);
    setSessionDetail(null);
    setSelectedSessionId(null);
    setServiceTipSelection((current) =>
      current?.sessionId === receipt.session.id ? null : current
    );
    void loadOpenTables();
    void refreshTipStatus();
  }

  async function handleOpenTipDistribution(): Promise<void> {
    if (loadingTipDistribution) return;
    setLoadingTipDistribution(true);
    setErrorMsg(null);
    setTipNotice(null);
    try {
      const currentReport = await api.getDailyReport();
      const shift = currentReport.active_shift ?? currentReport.shift;
      if (!shift) {
        setTipNotice('No hay una jornada disponible para repartir propinas.');
        return;
      }

      const report =
        currentReport.shift?.id === shift.id
          ? currentReport
          : await api.getDailyReport({ shiftId: shift.id });
      setHasPriorTipDistribution(Boolean(report.tip_distribution));
      if (report.tip_distribution) {
        if ((report.tip_distribution.pending_tips_cop ?? 0) <= 0) {
          setTipNotice('No hay propinas nuevas pendientes de repartir.');
          return;
        }
      }

      const totalTipsCop = report.total_service_tips_cop ?? 0;
      const pendingTipsCop = report.tip_distribution
        ? report.tip_distribution.pending_tips_cop ?? 0
        : totalTipsCop;
      if (pendingTipsCop <= 0) {
        setTipNotice('Esta jornada todavía no tiene propinas para repartir.');
        return;
      }
      setPendingTipsCop(pendingTipsCop);

      const payouts = await api.getWorkerPayouts({ shiftId: shift.id });
      const workerCount = countRegisteredWorkers(payouts.payouts);
      setRegisteredTipWorkerCount(workerCount);
      if (workerCount === 0) {
        setTipNotice(
          'Registra al menos un pago base de trabajador antes de repartir las propinas.'
        );
        return;
      }
      setTipDistribution({
        shiftId: shift.id,
        businessDate: shift.business_date,
        totalTipsCop: pendingTipsCop,
        isLateDistribution: report.tip_distribution !== null,
        existingPayouts: payouts.payouts,
      });
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudieron cargar las propinas de la jornada.'
      );
    } finally {
      setLoadingTipDistribution(false);
    }
  }

  const selectedOpenTable = sessionDetail
    ? openTables.find((t) => t.session_id === sessionDetail.session.id)
    : undefined;
  const selectedTableLabel = sessionDetail
    ? sessionDetail.session.table_number === 0
      ? 'Para Llevar (0)'
      : selectedOpenTable?.label ||
        (sessionDetail.session.table_number >= 14
          ? `Mesa ${sessionDetail.session.table_number}+`
          : `Mesa ${sessionDetail.session.table_number}`)
    : '';

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="pos-card inline-flex flex-wrap gap-1 rounded-xl p-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('CHECKOUT')}
            className={`inline-flex min-h-12 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition ${
              activeTab === 'CHECKOUT'
                ? 'bg-[#111827] text-white'
                : 'text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]'
            }`}
          >
            <IconReceipt width={16} height={16} />
            <span>Cuentas abiertas ({openTables.length})</span>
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

          <button
            type="button"
            onClick={() => setActiveTab('REPORT')}
            className={`inline-flex min-h-12 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition ${
              activeTab === 'REPORT'
                ? 'bg-[#111827] text-white'
                : 'text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]'
            }`}
          >
            <IconChart width={16} height={16} />
            <span>Arqueo diario</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('STOCK')}
            className={`inline-flex min-h-12 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition ${
              activeTab === 'STOCK'
                ? 'bg-[#111827] text-white'
                : 'text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827]'
            }`}
          >
            <IconSliders width={16} height={16} />
            <span>Agotados</span>
          </button>
        </div>

        {activeTab === 'CHECKOUT' && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={
                loadingTipDistribution ||
                registeredTipWorkerCount === null ||
                registeredTipWorkerCount === 0 ||
                pendingTipsCop === null ||
                pendingTipsCop <= 0
              }
              title={
                registeredTipWorkerCount === 0
                  ? 'Registra primero un pago base de trabajador en la jornada'
                  : undefined
              }
              onClick={() => void handleOpenTipDistribution()}
              className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-[#1B7A56]/30 bg-[#ECF8F2] px-4 text-sm font-semibold text-[#1B7A56] hover:bg-[#DCF3E7] disabled:opacity-50"
            >
              <span>
                {loadingTipDistribution
                  ? 'Cargando...'
                  : registeredTipWorkerCount === null
                    ? 'Verificando trabajadores...'
                    : registeredTipWorkerCount === 0
                      ? 'Sin trabajadores registrados'
                      : pendingTipsCop === null
                        ? 'Verificando propinas...'
                        : pendingTipsCop <= 0
                          ? 'Sin propinas pendientes'
                          : hasPriorTipDistribution
                            ? 'Repartir propina pendiente'
                            : 'Repartir propinas'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => void loadOpenTables()}
              className="pos-card inline-flex min-h-12 items-center gap-1.5 rounded-xl px-4 text-sm font-semibold text-[#111827] hover:bg-[#F3F4F6]"
            >
              <IconRefresh width={15} height={15} />
              <span>Actualizar</span>
            </button>
          </div>
        )}
      </div>

      {tipNotice && (
        <div className="rounded-xl border border-[#1B7A56]/25 bg-[#ECF8F2] p-3.5 text-sm font-semibold text-[#1B7A56]">
          {tipNotice}
        </div>
      )}

      {pendingTipsCop !== null && pendingTipsCop > 0 && (
        <div className="rounded-xl border border-[#D97706]/30 bg-[#FEF6E7] p-3.5 text-sm font-bold text-[#A85605]">
          {hasPriorTipDistribution
            ? `Propina pendiente nueva: +${formatCop(pendingTipsCop)}`
            : `Propinas pendientes por repartir: ${formatCop(pendingTipsCop)}`}
        </div>
      )}

      {tipStatusError && (
        <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3.5 text-sm font-semibold text-[#B91C1C]">
          No se pudo actualizar el estado de las propinas: {tipStatusError}
        </div>
      )}

      {tipWorkersError && (
        <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3.5 text-sm font-semibold text-[#B91C1C]">
          No se pudo verificar el personal para repartir propinas: {tipWorkersError}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3.5 text-sm font-semibold text-[#B91C1C]">
          {errorMsg}
        </div>
      )}

      {activeTab === 'CHECKOUT' && lastReceipt && (
        <div className="pos-card animate-sheet flex flex-wrap items-center justify-between gap-3 rounded-xl border-l-4 border-l-[#1B7A56] p-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#ECF8F2] text-[#1B7A56]">
              <IconCheck width={18} height={18} />
            </div>
            <div>
              <p className="text-xs font-bold uppercase text-[#1B7A56]">
                CUENTA CERRADA ·{' '}
                {lastReceipt.session.table_number === 0
                  ? 'Para Llevar (0)'
                  : lastReceipt.session.table_number >= 14
                    ? `Mesa ${lastReceipt.session.table_number}+`
                    : `Mesa ${lastReceipt.session.table_number}`}
              </p>
              <p className="mt-0.5 text-base font-bold text-[#111827] tabular-nums">
                Cobrado: {formatCop(lastReceipt.total_paid_cop)}
                {lastReceipt.total_change_cop > 0 && (
                  <span className="ml-3 inline-block rounded-lg bg-[#ECF8F2] px-3 py-0.5 text-base text-[#1B7A56]">
                    Devuelta: {formatCop(lastReceipt.total_change_cop)}
                  </span>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setLastReceipt(null)}
            className="min-h-12 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-4 text-sm font-semibold text-[#111827]"
          >
            Cerrar aviso
          </button>
        </div>
      )}

      {activeTab === 'STOCK' ? (
        <MenuAvailabilityPanel />
      ) : activeTab === 'REPORT' ? (
        <DailyReportPanel />
      ) : activeTab === 'HISTORY' ? (
        <CashierHistoryPanel />
      ) : openTables.length === 0 ? (
        <div className="pos-card rounded-2xl p-14 text-center">
          <p className="text-base font-bold text-[#111827]">
            No hay cuentas abiertas pendientes de cobro
          </p>
          <p className="mt-1 text-sm font-medium text-[#6B7280]">
            Puedes consultar los cobros cerrados en Historial del turno.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Mesas abiertas a la izquierda */}
          <div className="space-y-2 lg:col-span-4">
            <h3 className="px-1 text-xs font-bold uppercase tracking-wider text-[#6B7280]">
              Mesas abiertas
            </h3>
            {openTables.map((table) => {
              const isSelected = table.session_id === selectedSessionId;
              return (
                <button
                  key={table.table_number}
                  type="button"
                  onClick={() => {
                    setSelectedSessionId(table.session_id);
                    if (table.session_id) {
                      void loadSelectedSession(table.session_id);
                    }
                  }}
                  className={`pos-card flex w-full items-center justify-between rounded-xl p-4 text-left transition ${
                    isSelected
                      ? 'border-[#111827] bg-[#F3F4F6]'
                      : 'hover:border-[#111827]/35'
                  }`}
                >
                  <div>
                    <p className="text-base font-bold text-[#111827]">
                      {table.table_number === 0
                        ? 'Para Llevar (0)'
                        : table.table_number >= 14
                          ? table.label
                          : `Mesa ${table.table_number}`}
                    </p>
                    <p className="text-xs font-medium text-[#6B7280] tabular-nums">
                      {formatElapsedDuration(table.opened_at, nowMs)}
                    </p>
                  </div>

                  <p className="text-lg font-bold text-[#111827] tabular-nums">
                    {formatCop(table.total_cop)}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Desglose y cobro a la derecha */}
          <div className="space-y-4 lg:col-span-8">
            {sessionDetail && (
              <>
                <div className="pos-card rounded-2xl p-4 sm:p-5">
                  <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-3">
                    <div>
                      <h3 className="text-base font-bold text-[#111827]">
                        Detalle · {selectedTableLabel}
                      </h3>
                      <p className="text-xs font-medium text-[#6B7280] tabular-nums">
                        Abierta {formatColombiaTime(sessionDetail.session.opened_at)} ·{' '}
                        {sessionDetail.batches.length} ronda(s)
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowSplitBillModal(true)}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#1B7A56]/35 bg-[#ECF8F2] px-3 text-xs font-bold text-[#1B7A56] hover:bg-[#DCF3E7]"
                      >
                        <span>Dividir cuenta</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowTransferModal(true)}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3 text-xs font-semibold text-[#111827] hover:border-[#111827]/40 hover:bg-white"
                      >
                        <IconSwitch width={14} height={14} />
                        <span>Mover mesa</span>
                      </button>
                      {sessionDetail.session.paid_cop === 0 && (
                        <button
                          type="button"
                          onClick={() => setShowCancelSessionModal(true)}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] px-3 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEE2E2]"
                        >
                          <span>Anular mesa</span>
                        </button>
                      )}
                      <span className="ml-1 text-2xl font-bold text-[#111827] tabular-nums">
                        {formatCop(sessionDetail.session.total_cop)}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {sessionDetail.batches.map((batch) => {
                      const batchItems = sessionDetail.items.filter(
                        (i) => i.batch_id === batch.id
                      );
                      return (
                        <div
                          key={batch.id}
                          className="rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-3"
                        >
                          <p className="mb-2 text-xs font-bold uppercase text-[#6B7280] tabular-nums">
                            Ronda #{batch.batch_number} ·{' '}
                            {formatColombiaTime(batch.created_at)}
                          </p>
                          <div className="divide-y divide-[#E5E7EB]">
                            {batchItems.map((item) => {
                              const isCancelled = item.prep_status === 'CANCELLED';
                              const stBadge = CASHIER_ITEM_STATUS[item.prep_status];
                              return (
                                <div
                                  key={item.id}
                                  className="flex flex-wrap items-center justify-between gap-2 py-2.5"
                                >
                                  <div>
                                    <div className="flex flex-wrap items-center gap-2">
                                      <p
                                        className={`text-sm font-bold sm:text-base ${
                                          isCancelled
                                            ? 'text-[#B91C1C] line-through'
                                            : 'text-[#111827]'
                                        }`}
                                      >
                                        {item.quantity}x {item.product_name_snapshot}
                                      </p>
                                      <span
                                        className={`rounded-md px-2 py-0.5 text-xs font-semibold ${stBadge.style}`}
                                      >
                                        {stBadge.text}
                                      </span>
                                    </div>
                                    {item.notes && (
                                      <p className="mt-0.5 text-xs font-medium text-[#C96A09]">
                                        Nota: {item.notes}
                                      </p>
                                    )}
                                    {isCancelled && item.cancel_reason && (
                                      <p className="text-xs font-semibold text-[#B91C1C]">
                                        Anulado: {item.cancel_reason}
                                      </p>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-3">
                                    <span
                                      className={`text-sm font-bold tabular-nums sm:text-base ${
                                        isCancelled
                                          ? 'text-[#9CA3AF] line-through'
                                          : 'text-[#111827]'
                                      }`}
                                    >
                                      {formatCop(item.subtotal_cop)}
                                    </span>

                                    {!isCancelled && (
                                      <button
                                        type="button"
                                        onClick={() => setItemToCancel(item)}
                                        className="min-h-12 rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] px-3.5 text-xs font-bold text-[#B91C1C] hover:bg-[#FEE2E2]"
                                      >
                                        Anular
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {sessionDetail.cancellations.length > 0 && (
                    <div className="mt-3 rounded-xl border border-[#B91C1C]/25 bg-[#FEF2F2] p-3">
                      <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[#B91C1C]">
                        Auditoría de anulaciones ({sessionDetail.cancellations.length})
                      </p>
                      <div className="space-y-1 text-xs">
                        {sessionDetail.cancellations.map((c) => (
                          <div
                            key={c.id}
                            className="flex flex-wrap items-center justify-between gap-2 text-[#111827]"
                          >
                            <span>
                              <strong className="tabular-nums">{c.quantity}x</strong>{' '}
                              {c.product_name_snapshot} ·{' '}
                              <span className="text-[#B91C1C]">{c.reason}</span>
                            </span>
                            <span className="font-bold text-[#B91C1C] tabular-nums">
                              −{formatCop(c.subtotal_cop)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <PaymentPanel
                  key={`${sessionDetail.session.id}-${sessionDetail.session.remaining_cop}`}
                  sessionId={sessionDetail.session.id}
                  tableLabel={selectedTableLabel}
                  itemsSubtotalCop={sessionDetail.items
                    .filter((i) => i.prep_status !== 'CANCELLED')
                    .reduce((acc, i) => acc + i.subtotal_cop, 0)}
                  remainingCop={sessionDetail.session.remaining_cop}
                  serviceTipCop={
                    serviceTipSelection?.sessionId === sessionDetail.session.id
                      ? serviceTipSelection.amountCop
                      : 0
                  }
                  onServiceTipChange={(amountCop) =>
                    setServiceTipSelection({ sessionId: sessionDetail.session.id, amountCop })
                  }
                  ticketNumber={sessionDetail.session.ticket_number}
                  openedAt={sessionDetail.session.opened_at}
                  items={sessionDetail.items}
                  payments={sessionDetail.payments}
                  onPaymentCompleted={handlePaymentSuccess}
                />
              </>
            )}
          </div>
        </div>
      )}

      {itemToCancel && sessionDetail && (
        <CancelItemModal
          item={itemToCancel}
          tableLabel={selectedTableLabel}
          onConfirm={handleConfirmCancellation}
          onClose={() => setItemToCancel(null)}
        />
      )}

      {showTransferModal && sessionDetail && (
        <TransferTableModal
          sessionId={sessionDetail.session.id}
          currentTableNumber={sessionDetail.session.table_number}
          currentTableLabel={selectedTableLabel}
          onTransferred={() => {
            void Promise.all([
              loadSelectedSession(sessionDetail.session.id),
              loadOpenTables(),
            ]);
          }}
          onClose={() => setShowTransferModal(false)}
        />
      )}

      {showCancelSessionModal && sessionDetail && (
        <CancelSessionModal
          sessionId={sessionDetail.session.id}
          tableLabel={selectedTableLabel}
          activeItemsCount={sessionDetail.items
            .filter((i) => i.prep_status !== 'CANCELLED')
            .reduce((acc, i) => acc + i.quantity, 0)}
          totalCop={sessionDetail.session.total_cop}
          onCancelled={() => {
            setSessionDetail(null);
            setSelectedSessionId(null);
            void loadOpenTables();
          }}
          onClose={() => setShowCancelSessionModal(false)}
        />
      )}
      {showSplitBillModal && sessionDetail && (
        <SplitBillModal
          sessionId={sessionDetail.session.id}
          tableLabel={selectedTableLabel}
          items={sessionDetail.items}
          remainingCop={sessionDetail.session.remaining_cop}
          onPartialPaymentRecorded={(receipt) => {
            if (receipt.remaining_cop === 0) {
              handlePaymentSuccess(receipt);
            } else {
              void Promise.all([
                loadSelectedSession(sessionDetail.session.id),
                loadOpenTables(),
              ]);
            }
          }}
          onClose={() => setShowSplitBillModal(false)}
        />
      )}
      {tipDistribution && (
        <TipDistributionModal
          shiftId={tipDistribution.shiftId}
          businessDate={tipDistribution.businessDate}
          totalTipsCop={tipDistribution.totalTipsCop}
          isLateDistribution={tipDistribution.isLateDistribution}
          existingPayouts={tipDistribution.existingPayouts}
          onDistributed={(result) => {
            setTipNotice(
              `Propinas repartidas: ${formatCop(result.distribution.share_per_worker_cop)} por persona entre ${result.distribution.workers_count} trabajador(es).`
            );
            setTipDistribution(null);
            void refreshTipWorkerCount();
            void refreshTipStatus();
          }}
          onClose={() => setTipDistribution(null)}
        />
      )}
    </section>
  );
}
