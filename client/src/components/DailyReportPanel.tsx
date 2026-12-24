import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../services/api';
import type {
  AvailableReportPeriodsResponse,
  DailyReportResponse,
  ExportPeriod,
  InheritedBaseInfo,
  PaymentMethodSummary,
  ReportMonthOption,
  ReportWeekOption,
  ShiftSummary,
  UnifiedPaymentGroup,
  UnifiedPaymentSummary,
  WorkerPayoutRecord,
} from '../types';
import { extractBogotaHhMm, formatColombiaTime, formatCop } from '../utils/format';
import { CashExpensesPanel } from './CashExpensesPanel';
import {
  IconAlert,
  IconCheck,
  IconClock,
  IconDatabase,
  IconLock,
  IconMinus,
  IconReceipt,
  IconRefresh,
} from './Icons';
import {
  ShiftCloseReconciliationPanel,
  ShiftOpenConfirmationPanel,
} from './ShiftHandoverPanels';
import { TipDistributionModal } from './TipDistributionModal';
import { WorkerPayoutsPanel } from './WorkerPayoutsPanel';
import { countRegisteredWorkers } from '../utils/workerPayouts';

const UNIFIED_GROUP_LABELS: Record<
  UnifiedPaymentGroup,
  { title: string; subtitle?: string }
> = {
  EFECTIVO: { title: 'Efectivo' },
  PAGO_DIGITAL: {
    title: 'Pago digital',
    subtitle: 'Nequi · Llave · Transferencia',
  },
  TARJETA: { title: 'Tarjeta' },
};

interface NormalizedUnifiedBreakdownItem {
  group: UnifiedPaymentGroup;
  title: string;
  subtitle?: string;
  total_cop: number;
  transactions_count: number;
  total_cash_received_cop: number;
  total_change_cop: number;
}

function isUnifiedPaymentGroup(value: unknown): value is UnifiedPaymentGroup {
  return value === 'EFECTIVO' || value === 'PAGO_DIGITAL' || value === 'TARJETA';
}

export function DailyReportPanel() {
  const [selectedDate, setSelectedDate] = useState('');
  const [selectedShiftId, setSelectedShiftId] = useState<number | null>(null);
  const [report, setReport] = useState<DailyReportResponse | null>(null);
  const [shifts, setShifts] = useState<ShiftSummary[]>([]);
  const [inheritedBase, setInheritedBase] = useState<InheritedBaseInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const [showOpenForm, setShowOpenForm] = useState(false);
  const [showCloseForm, setShowCloseForm] = useState(false);
  const [shiftBusy, setShiftBusy] = useState(false);

  const [showBaseForm, setShowBaseForm] = useState(false);
  const [showExpensesSection, setShowExpensesSection] = useState(false);
  const [showWorkerPayoutsSection, setShowWorkerPayoutsSection] = useState(false);
  const [showTipDistributionModal, setShowTipDistributionModal] = useState(false);
  const [shiftPayoutsForTips, setShiftPayoutsForTips] = useState<WorkerPayoutRecord[]>([]);
  const [registeredTipWorkerCount, setRegisteredTipWorkerCount] = useState<number | null>(
    null
  );
  const [loadingTipPayouts, setLoadingTipPayouts] = useState(false);
  const [savingBase, setSavingBase] = useState(false);

  const [exportingPeriod, setExportingPeriod] = useState<ExportPeriod | null>(null);
  const [reportPeriods, setReportPeriods] =
    useState<AvailableReportPeriodsResponse | null>(null);
  const [userSelectedWeekKey, setUserSelectedWeekKey] = useState<string | null>(null);
  const [userSelectedMonth, setUserSelectedMonth] = useState<string | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);

  const loadData = useCallback(
    async (opts?: { date?: string; shiftId?: number | null; silent?: boolean }) => {
      if (!opts?.silent) setLoading(true);
      try {
        const query: { date?: string; shiftId?: number } = {};
        if (opts?.shiftId) {
          query.shiftId = opts.shiftId;
        } else if (opts?.date) {
          query.date = opts.date;
        }

        const [reportData, shiftsData, periodsData] = await Promise.all([
          api.getDailyReport(query),
          api.getShifts(),
          opts?.silent
            ? Promise.resolve(null)
            : api
                .getReportPeriods()
                .catch((): AvailableReportPeriodsResponse => ({ months: [], weeks: [] })),
        ]);

        setReport(reportData);
        setShifts(
          Array.isArray(shiftsData?.shifts)
            ? shiftsData.shifts.filter((sh): sh is ShiftSummary => Boolean(sh))
            : []
        );
        if (periodsData) {
          setReportPeriods({
            months: Array.isArray(periodsData.months) ? periodsData.months : [],
            weeks: Array.isArray(periodsData.weeks) ? periodsData.weeks : [],
          });
        }
        setInheritedBase(
          shiftsData?.inherited_base ?? reportData?.inherited_base ?? null
        );
        setSelectedDate(reportData?.date ?? '');
        setSelectedShiftId(reportData?.shift?.id ?? null);
        setErrorMsg(null);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'No se pudo cargar el arqueo.'
        );
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    let active = true;
    Promise.all([
      api.getDailyReport(),
      api.getShifts(),
      api
        .getReportPeriods()
        .catch((): AvailableReportPeriodsResponse => ({ months: [], weeks: [] })),
    ])
      .then(([reportData, shiftsData, periodsData]) => {
        if (!active) return;
        setReport(reportData);
        setShifts(
          Array.isArray(shiftsData?.shifts)
            ? shiftsData.shifts.filter((sh): sh is ShiftSummary => Boolean(sh))
            : []
        );
        setReportPeriods({
          months: Array.isArray(periodsData?.months) ? periodsData.months : [],
          weeks: Array.isArray(periodsData?.weeks) ? periodsData.weeks : [],
        });
        setInheritedBase(
          shiftsData?.inherited_base ?? reportData?.inherited_base ?? null
        );
        setSelectedDate(reportData?.date ?? '');
        setSelectedShiftId(reportData?.shift?.id ?? null);
        setErrorMsg(null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoading(false);
        setErrorMsg(
          err instanceof Error ? err.message : 'No se pudo cargar el arqueo.'
        );
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleCloseShift(payload: {
    countedCashCop: number;
    closingBaseBillsCop: number;
    closingBaseCoinsCop: number;
    externalCashReplenishmentCop: number;
    notes?: string;
  }): Promise<void> {
    if (shiftBusy) return;
    setShiftBusy(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const { shift } = await api.closeShift({
        countedCashCop: payload.countedCashCop,
        closingBaseBillsCop: payload.closingBaseBillsCop,
        closingBaseCoinsCop: payload.closingBaseCoinsCop,
        externalCashReplenishmentCop: payload.externalCashReplenishmentCop,
        notes: payload.notes,
      });
      setShowCloseForm(false);
      setStatusNotice(
        `Jornada ${shift.business_date} cerrada. Base dejada para siguiente turno: ${formatCop(shift.closing_base_cop)}.`
      );
      await loadData({ shiftId: shift.id });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo cerrar la jornada.'
      );
    } finally {
      setShiftBusy(false);
    }
  }

  async function handleOpenNewShift(payload: {
    openingBillsCop: number;
    openingCoinsCop: number;
    openingBaseConfirmed: boolean;
    openingVarianceNote?: string;
  }): Promise<void> {
    if (shiftBusy) return;
    setShiftBusy(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const { shift } = await api.openShift(payload);
      setShowOpenForm(false);
      setStatusNotice(
        `Jornada ${shift.business_date} abierta con base confirmada de ${formatCop(
          (shift.opening_bills_cop ?? 0) + (shift.opening_coins_cop ?? 0)
        )}.`
      );
      await loadData({ shiftId: shift.id });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo abrir la jornada.'
      );
    } finally {
      setShiftBusy(false);
    }
  }

  async function handleSaveBase(payload: {
    openingBillsCop: number;
    openingCoinsCop: number;
    openingBaseConfirmed: boolean;
    openingVarianceNote?: string;
  }): Promise<void> {
    if (savingBase) return;
    setSavingBase(true);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const { shift } = await api.updateShiftBase(payload);
      setShowBaseForm(false);
      setStatusNotice(
        `Base de caja confirmada: ${formatCop(
          payload.openingBillsCop + payload.openingCoinsCop
        )} (${formatCop(payload.openingBillsCop)} billetes + ${formatCop(
          payload.openingCoinsCop
        )} monedas).`
      );
      await loadData({ shiftId: shift.id });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo guardar la base de caja.'
      );
    } finally {
      setSavingBase(false);
    }
  }

  const availableMonths = useMemo<ReportMonthOption[]>(
    () =>
      (reportPeriods?.months ?? []).filter(
        (mo): mo is ReportMonthOption =>
          Boolean(mo) && typeof mo.month === 'string' && mo.month.length > 0
      ),
    [reportPeriods]
  );
  const availableWeeks = useMemo<ReportWeekOption[]>(
    () =>
      (reportPeriods?.weeks ?? []).filter(
        (wk): wk is ReportWeekOption =>
          Boolean(wk) && typeof wk.week_key === 'string' && wk.week_key.length > 0
      ),
    [reportPeriods]
  );

  const effectiveSelectedMonth = useMemo(() => {
    if (
      userSelectedMonth &&
      availableMonths.some((m) => m.month === userSelectedMonth)
    ) {
      return userSelectedMonth;
    }
    const datePrefix = selectedDate ? selectedDate.slice(0, 7) : '';
    if (datePrefix && availableMonths.some((m) => m.month === datePrefix)) {
      return datePrefix;
    }
    return availableMonths[0]?.month ?? datePrefix;
  }, [userSelectedMonth, availableMonths, selectedDate]);

  const effectiveSelectedWeek = useMemo(() => {
    if (userSelectedWeekKey) {
      const explicit = availableWeeks.find(
        (w) => w.week_key === userSelectedWeekKey
      );
      if (explicit) return explicit;
    }
    if (selectedDate) {
      const containing = availableWeeks.find(
        (w) => selectedDate >= w.start_date && selectedDate <= w.end_date
      );
      if (containing) return containing;
    }
    return availableWeeks[0] ?? null;
  }, [userSelectedWeekKey, availableWeeks, selectedDate]);

  const unifiedBreakdown = useMemo<NormalizedUnifiedBreakdownItem[]>(() => {
    if (!report) return [];
    const rawGrouped = Array.isArray(report.grouped_methods_breakdown)
      ? report.grouped_methods_breakdown.filter(
          (item): item is UnifiedPaymentSummary => Boolean(item)
        )
      : [];

    if (rawGrouped.length > 0) {
      const normalized = rawGrouped
        .map((item): NormalizedUnifiedBreakdownItem | null => {
          const candidateKey = item.group ?? item.method;
          if (!isUnifiedPaymentGroup(candidateKey)) {
            return null;
          }
          const meta = UNIFIED_GROUP_LABELS[candidateKey];
          return {
            group: candidateKey,
            title: meta?.title ?? 'Sin título',
            subtitle: meta?.subtitle,
            total_cop: item.total_cop ?? 0,
            transactions_count: item.transactions_count ?? 0,
            total_cash_received_cop: item.total_cash_received_cop ?? 0,
            total_change_cop: item.total_change_cop ?? 0,
          };
        })
        .filter(
          (item): item is NormalizedUnifiedBreakdownItem => Boolean(item)
        );

      if (normalized.length > 0) {
        return normalized;
      }
    }

    const map: Record<UnifiedPaymentGroup, NormalizedUnifiedBreakdownItem> = {
      EFECTIVO: {
        group: 'EFECTIVO',
        title: UNIFIED_GROUP_LABELS.EFECTIVO.title,
        total_cop: 0,
        transactions_count: 0,
        total_cash_received_cop: 0,
        total_change_cop: 0,
      },
      PAGO_DIGITAL: {
        group: 'PAGO_DIGITAL',
        title: UNIFIED_GROUP_LABELS.PAGO_DIGITAL.title,
        subtitle: UNIFIED_GROUP_LABELS.PAGO_DIGITAL.subtitle,
        total_cop: 0,
        transactions_count: 0,
        total_cash_received_cop: 0,
        total_change_cop: 0,
      },
      TARJETA: {
        group: 'TARJETA',
        title: UNIFIED_GROUP_LABELS.TARJETA.title,
        total_cop: 0,
        transactions_count: 0,
        total_cash_received_cop: 0,
        total_change_cop: 0,
      },
    };

    const rawMethods = Array.isArray(report.methods_breakdown)
      ? report.methods_breakdown.filter(
          (entry): entry is PaymentMethodSummary => Boolean(entry)
        )
      : [];

    for (const entry of rawMethods) {
      const group: UnifiedPaymentGroup =
        entry.method === 'EFECTIVO'
          ? 'EFECTIVO'
          : entry.method === 'TARJETA'
            ? 'TARJETA'
            : 'PAGO_DIGITAL';
      map[group].total_cop += entry.total_cop ?? 0;
      map[group].transactions_count += entry.transactions_count ?? 0;
      map[group].total_cash_received_cop += entry.total_cash_received_cop ?? 0;
      map[group].total_change_cop += entry.total_change_cop ?? 0;
    }
    return [map.EFECTIVO, map.PAGO_DIGITAL, map.TARJETA];
  }, [report]);

  async function handleExportExcel(period: ExportPeriod): Promise<void> {
    if (exportingPeriod) return;
    setExportingPeriod(period);
    setErrorMsg(null);
    setStatusNotice(null);
    try {
      const filename = await api.downloadArqueoExcel({
        period,
        date: selectedDate || undefined,
        shiftId: period === 'DAY' ? selectedShiftId ?? undefined : undefined,
        ...(period === 'MONTH' && effectiveSelectedMonth
          ? { month: effectiveSelectedMonth }
          : {}),
        ...(period === 'WEEK' && effectiveSelectedWeek
          ? {
              startDate: effectiveSelectedWeek.start_date,
              endDate: effectiveSelectedWeek.end_date,
            }
          : {}),
      });
      setStatusNotice(`Excel listo para guardar: ${filename}`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo exportar el archivo Excel.'
      );
    } finally {
      setExportingPeriod(null);
    }
  }

  async function handleOpenTipDistribution(targetShiftId: number): Promise<void> {
    if (loadingTipPayouts) return;
    setLoadingTipPayouts(true);
    setErrorMsg(null);
    try {
      const [reportData, payoutsRes] = await Promise.all([
        api.getDailyReport({ shiftId: targetShiftId }),
        api.getWorkerPayouts({ shiftId: targetShiftId }),
      ]);
      setReport(reportData);
      const payouts = Array.isArray(payoutsRes?.payouts)
        ? payoutsRes.payouts.filter((p): p is WorkerPayoutRecord => Boolean(p))
        : [];
      const workerCount = countRegisteredWorkers(payouts);
      setShiftPayoutsForTips(payouts);
      setRegisteredTipWorkerCount(workerCount);
      if (workerCount === 0) {
        setStatusNotice(
          'Registra al menos un pago base de trabajador antes de repartir las propinas.'
        );
        return;
      }
      const pendingTipsCop = reportData.tip_distribution
        ? reportData.tip_distribution.pending_tips_cop
        : reportData.total_service_tips_cop ?? 0;
      if (pendingTipsCop <= 0) {
        setStatusNotice('No hay propinas nuevas pendientes de repartir.');
        return;
      }
      setShowTipDistributionModal(true);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudieron cargar los trabajadores del turno.'
      );
    } finally {
      setLoadingTipPayouts(false);
    }
  }

  async function handleRunManualBackup(): Promise<void> {
    if (backingUp) return;
    setBackingUp(true);
    setErrorMsg(null);
    setBackupNotice(null);
    try {
      const { backup } = await api.createBackup();
      setBackupNotice(
        `Respaldo guardado (${backup.filename} · ${Math.max(1, Math.round(backup.size_bytes / 1024))} KB)`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo generar el respaldo.'
      );
    } finally {
      setBackingUp(false);
    }
  }

  const activeShift = report?.active_shift ?? null;
  const viewingShift = report?.shift ?? null;
  const viewingShiftId = viewingShift?.id ?? null;

  const refreshTipWorkers = useCallback(async (shiftId: number) => {
    try {
      const payoutsRes = await api.getWorkerPayouts({ shiftId });
      const payouts = Array.isArray(payoutsRes?.payouts)
        ? payoutsRes.payouts.filter((p): p is WorkerPayoutRecord => Boolean(p))
        : [];
      setShiftPayoutsForTips(payouts);
      setRegisteredTipWorkerCount(countRegisteredWorkers(payouts));
    } catch (err) {
      setRegisteredTipWorkerCount(null);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudieron verificar los trabajadores registrados.'
      );
    }
  }, []);

  useEffect(() => {
    if (viewingShiftId === null) {
      const emptyShiftResetId = window.setTimeout(() => {
        setShiftPayoutsForTips([]);
        setRegisteredTipWorkerCount(0);
      }, 0);
      return () => window.clearTimeout(emptyShiftResetId);
    }

    let active = true;
    let refreshing = false;
    const resetWorkerCountId = window.setTimeout(
      () => setRegisteredTipWorkerCount(null),
      0
    );
    const refresh = async (): Promise<void> => {
      if (refreshing || document.visibilityState !== 'visible') return;
      refreshing = true;
      try {
        const payoutsRes = await api.getWorkerPayouts({ shiftId: viewingShiftId });
        if (!active) return;
        const payouts = Array.isArray(payoutsRes?.payouts)
          ? payoutsRes.payouts.filter((p): p is WorkerPayoutRecord => Boolean(p))
          : [];
        setShiftPayoutsForTips(payouts);
        setRegisteredTipWorkerCount(countRegisteredWorkers(payouts));
      } catch (err) {
        if (active) {
          setRegisteredTipWorkerCount(null);
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'No se pudieron verificar los trabajadores registrados.'
          );
        }
      } finally {
        refreshing = false;
      }
    };

    void refresh();
    const intervalId = window.setInterval(() => void refresh(), 15000);
    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      active = false;
      window.clearTimeout(resetWorkerCountId);
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [viewingShiftId]);

  useEffect(() => {
    let refreshing = false;
    const refresh = async (): Promise<void> => {
      if (refreshing || document.visibilityState !== 'visible') return;
      refreshing = true;
      try {
        await loadData({
          ...(selectedShiftId ? { shiftId: selectedShiftId } : {}),
          ...(!selectedShiftId && selectedDate ? { date: selectedDate } : {}),
          silent: true,
        });
      } finally {
        refreshing = false;
      }
    };

    const intervalId = window.setInterval(() => void refresh(), 15000);
    const onVisibilityChange = (): void => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [loadData, selectedDate, selectedShiftId]);

  return (
    <div className="space-y-4">
      {/* Control de Jornada Operativa (no corta a medianoche hasta cierre manual) */}
      <div className="pos-card space-y-3 rounded-xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-bold uppercase ${
                  activeShift
                    ? 'bg-[#ECF8F2] text-[#1B7A56]'
                    : 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280]'
                }`}
              >
                <IconClock width={13} height={13} />
                <span>
                  {activeShift
                    ? `Jornada abierta · ${activeShift.business_date}`
                    : 'Jornada cerrada'}
                </span>
              </span>
              {activeShift && (
                <span className="text-xs font-medium text-[#6B7280] tabular-nums">
                  Inicio {formatColombiaTime(activeShift.opened_at)}
                </span>
              )}
            </div>
            <p className="text-xs font-medium text-[#6B7280]">
              {activeShift
                ? 'Las ventas siguen sumando a esta misma jornada aunque pase medianoche (ej. 3:00 a. m.) hasta que hagas el cierre manual.'
                : 'No hay turno activo. Al registrar el próximo pedido o abrir jornada iniciará el nuevo arqueo.'}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {activeShift && (
              <button
                type="button"
                onClick={() => {
                  setShowExpensesSection(false);
                  setShowWorkerPayoutsSection(false);
                  setShowCloseForm(false);
                  setShowBaseForm((prev) => !prev);
                }}
                className={`inline-flex min-h-12 items-center gap-2 rounded-xl border px-4 text-sm font-semibold transition ${
                  showBaseForm
                    ? 'border-[#111827] bg-[#111827] text-white'
                    : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#111827] hover:border-[#111827]/40 hover:bg-white'
                }`}
              >
                <span>
                  Base caja:{' '}
                  <strong className="tabular-nums">
                    {formatCop(
                      (activeShift.opening_bills_cop ?? 0) +
                        (activeShift.opening_coins_cop ?? 0)
                    )}
                  </strong>
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setShowBaseForm(false);
                setShowWorkerPayoutsSection(false);
                setShowExpensesSection((prev) => !prev);
              }}
              className={`inline-flex min-h-12 items-center gap-2 rounded-xl border px-4 text-sm font-semibold transition ${
                showExpensesSection
                  ? 'border-[#111827] bg-[#111827] text-white'
                  : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#111827] hover:border-[#111827]/40 hover:bg-white'
              }`}
            >
              <IconMinus width={15} height={15} />
              <span>
                Gastos:{' '}
                <strong className="tabular-nums">
                  {formatCop(report?.total_expenses_cop ?? 0)}
                </strong>
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowBaseForm(false);
                setShowExpensesSection(false);
                setShowWorkerPayoutsSection((prev) => !prev);
              }}
              className={`inline-flex min-h-12 items-center gap-2 rounded-xl border px-4 text-sm font-semibold transition ${
                showWorkerPayoutsSection
                  ? 'border-[#111827] bg-[#111827] text-white'
                  : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#111827] hover:border-[#111827]/40 hover:bg-white'
              }`}
            >
              <IconMinus width={15} height={15} />
              <span>
                Pagos personal:{' '}
                <strong className="tabular-nums">
                  {formatCop(report?.total_worker_payouts_cop ?? 0)}
                </strong>
              </span>
            </button>

            {activeShift ? (
              <button
                type="button"
                disabled={shiftBusy}
                onClick={() => {
                  setShowBaseForm(false);
                  setShowCloseForm((prev) => !prev);
                }}
                className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#C83E2B] px-4 text-sm font-bold text-white transition hover:bg-[#B03221] disabled:opacity-50"
              >
                <IconLock width={15} height={15} />
                <span>Cerrar jornada de caja</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={shiftBusy}
                onClick={() => setShowOpenForm((prev) => !prev)}
                className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#1B7A56] px-4 text-sm font-bold text-white transition hover:bg-[#156245] disabled:opacity-50"
              >
                <IconCheck width={15} height={15} />
                <span>Abrir nueva jornada</span>
              </button>
            )}
          </div>
        </div>

        {/* Alerta de relevo pendiente cuando un pedido auto-abrió la jornada */}
        {activeShift &&
          !activeShift.opening_base_confirmed &&
          (activeShift.inherited_opening_base_cop ?? 0) > 0 &&
          !showBaseForm && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#D97706]/35 bg-[#FEF6E7] px-4 py-3">
              <div className="flex items-center gap-2.5 text-xs font-semibold text-[#B45309]">
                <IconAlert width={16} height={16} />
                <span>
                  Base heredada del turno anterior pendiente de confirmar:{' '}
                  <strong className="font-extrabold tabular-nums">
                    {formatCop(activeShift.inherited_opening_base_cop ?? 0)}
                  </strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowBaseForm(true)}
                className="min-h-10 rounded-xl bg-[#111827] px-3.5 text-xs font-bold text-white hover:bg-[#1F2937]"
              >
                Confirmar base recibida
              </button>
            </div>
          )}

        {!activeShift && showOpenForm && (
          <ShiftOpenConfirmationPanel
            mode="OPEN_NEW"
            inheritedBase={inheritedBase}
            busy={shiftBusy}
            onCancel={() => setShowOpenForm(false)}
            onSubmit={handleOpenNewShift}
          />
        )}

        {activeShift && showBaseForm && (
          <ShiftOpenConfirmationPanel
            mode="CONFIRM_ACTIVE"
            inheritedBase={inheritedBase}
            activeShift={activeShift}
            busy={savingBase}
            onCancel={() => setShowBaseForm(false)}
            onSubmit={handleSaveBase}
          />
        )}

        {showCloseForm && activeShift && (
          <ShiftCloseReconciliationPanel
            businessDate={activeShift.business_date}
            openSessionsCount={report?.open_sessions_count ?? 0}
            expectedCashInDrawerCop={
              selectedShiftId === activeShift.id
                ? (report?.expected_cash_in_drawer_cop ?? 0)
                : (shifts.find((s) => s.id === activeShift.id)
                    ?.expected_cash_in_drawer_cop ??
                  report?.expected_cash_in_drawer_cop ??
                  0)
            }
            openingBillsCop={activeShift.opening_bills_cop ?? 0}
            openingCoinsCop={activeShift.opening_coins_cop ?? 0}
            totalServiceTipsCop={
              selectedShiftId === activeShift.id
                ? (report?.total_service_tips_cop ?? 0)
                : (shifts.find((s) => s.id === activeShift.id)?.total_service_tips_cop ??
                  report?.total_service_tips_cop ??
                  0)
            }
            tipDistribution={
              selectedShiftId === activeShift.id ? (report?.tip_distribution ?? null) : null
            }
            tipWorkersCount={registeredTipWorkerCount}
            tipDistributionBusy={loadingTipPayouts}
            onOpenTipDistribution={() => void handleOpenTipDistribution(activeShift.id)}
            busy={shiftBusy}
            onCancel={() => setShowCloseForm(false)}
            onConfirmClose={handleCloseShift}
          />
        )}

        {statusNotice && (
          <div className="inline-flex items-center gap-2 rounded-xl border border-[#1B7A56]/25 bg-[#ECF8F2] px-3.5 py-2 text-xs font-semibold text-[#1B7A56]">
            <IconCheck width={14} height={14} />
            <span>{statusNotice}</span>
          </div>
        )}
      </div>

      {/* Panel integrado de Gastos Hormiga dentro de Arqueo diario */}
      {showExpensesSection && (
        <CashExpensesPanel
          onChanged={() => {
            void loadData(
              selectedShiftId ? { shiftId: selectedShiftId } : { date: selectedDate }
            );
            if (selectedShiftId) void refreshTipWorkers(selectedShiftId);
          }}
        />
      )}

      {/* Panel integrado de Pagos diarios a trabajadores */}
      {showWorkerPayoutsSection && (
        <WorkerPayoutsPanel
          shiftId={selectedShiftId}
          date={selectedDate}
          defaultExitTime={extractBogotaHhMm(viewingShift?.closed_at) ?? '00:00'}
          onChanged={() => {
            void loadData(
              selectedShiftId ? { shiftId: selectedShiftId } : { date: selectedDate }
            );
            if (selectedShiftId) void refreshTipWorkers(selectedShiftId);
          }}
        />
      )}

      {/* Arqueo principal */}
      <div className="pos-card space-y-4 rounded-xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB] pb-3">
          <div>
            <h3 className="text-base font-bold text-[#111827]">
              {viewingShift
                ? `Arqueo · Jornada ${viewingShift.business_date} (#${viewingShift.id})`
                : `Arqueo · ${selectedDate}`}
            </h3>
            <p className="text-xs font-medium text-[#6B7280]">
              {viewingShift
                ? viewingShift.status === 'OPEN'
                  ? `En curso desde ${formatColombiaTime(viewingShift.opened_at)}`
                  : `Cerrada: ${formatColombiaTime(viewingShift.opened_at)} → ${formatColombiaTime(viewingShift.closed_at)}`
                : 'Resumen exacto por método de pago'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeShift && selectedShiftId !== activeShift.id && (
              <button
                type="button"
                onClick={() => void loadData({ shiftId: activeShift.id })}
                className="min-h-12 rounded-xl border border-[#1B7A56]/30 bg-[#ECF8F2] px-3.5 text-xs font-bold text-[#1B7A56]"
              >
                Volver a jornada activa
              </button>
            )}
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedDate(val);
                setSelectedShiftId(null);
                void loadData({ date: val });
              }}
              className="min-h-12 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3 text-sm font-semibold text-[#111827] focus:border-[#111827] focus:outline-none"
            />
            <button
              type="button"
              onClick={() =>
                void loadData(
                  selectedShiftId ? { shiftId: selectedShiftId } : { date: selectedDate }
                )
              }
              disabled={loading}
              className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm font-semibold text-[#111827] hover:bg-[#E5E7EB] disabled:opacity-50"
            >
              <IconRefresh width={15} height={15} />
              <span>{loading ? '...' : 'Actualizar'}</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C]">
            {errorMsg}
          </div>
        )}

        {report && (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-[#C83E2B]/25 bg-[#FDF2F0] p-4">
                <span className="text-xs font-bold uppercase text-[#C83E2B]">
                  Total recaudado
                </span>
                <p className="mt-1 text-2xl font-bold text-[#111827] tabular-nums">
                  {formatCop(report.total_collected_cop)}
                </p>
                {(report.total_service_tips_cop ?? 0) > 0 && (
                  <p className="mt-0.5 text-xs font-semibold text-[#1B7A56] tabular-nums">
                    Incluye propinas:{' '}
                    {formatCop(report.total_service_tips_cop ?? 0)}
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-[#1B7A56]/25 bg-[#ECF8F2] p-4">
                <span className="text-xs font-bold uppercase text-[#1B7A56]">
                  Propinas del turno
                </span>
                <p className="mt-1 text-2xl font-bold text-[#111827] tabular-nums">
                  {formatCop(report.total_service_tips_cop ?? 0)}
                </p>
                {report.tip_distribution && (
                  <p className="mt-1 text-[11px] font-bold text-[#1B7A56] tabular-nums">
                    Repartidas: {formatCop(report.tip_distribution.distributed_total_cop)}
                    {report.tip_distribution.pending_tips_cop > 0
                      ? ` · Pendiente: ${formatCop(report.tip_distribution.pending_tips_cop)}`
                      : ''}
                  </p>
                )}
                {!report.tip_distribution && (report.total_service_tips_cop ?? 0) > 0 && viewingShift ? (
                  <button
                    type="button"
                    disabled={
                      loadingTipPayouts ||
                      registeredTipWorkerCount === null ||
                      registeredTipWorkerCount === 0
                    }
                    onClick={() => void handleOpenTipDistribution(viewingShift.id)}
                    className="mt-2 min-h-9 rounded-lg bg-[#1E7E5A] px-3 text-[11px] font-bold text-white hover:bg-[#166246] disabled:opacity-50"
                  >
                    {loadingTipPayouts
                      ? 'Cargando...'
                      : registeredTipWorkerCount === null
                        ? 'Verificando trabajadores...'
                        : registeredTipWorkerCount === 0
                          ? 'Sin trabajadores registrados'
                          : 'Repartir propinas en partes iguales'}
                  </button>
                ) : report.tip_distribution &&
                  report.tip_distribution.pending_tips_cop > 0 &&
                  viewingShift ? (
                  <button
                    type="button"
                    disabled={
                      loadingTipPayouts ||
                      registeredTipWorkerCount === null ||
                      registeredTipWorkerCount === 0
                    }
                    onClick={() => void handleOpenTipDistribution(viewingShift.id)}
                    className="mt-2 min-h-9 rounded-lg bg-[#1E7E5A] px-3 text-[11px] font-bold text-white hover:bg-[#166246] disabled:opacity-50"
                  >
                    {loadingTipPayouts
                      ? 'Cargando...'
                      : registeredTipWorkerCount === null
                        ? 'Verificando trabajadores...'
                        : registeredTipWorkerCount === 0
                          ? 'Sin trabajadores registrados'
                          : 'Reaplicar excedente pendiente'}
                  </button>
                ) : (
                  <p className="mt-0.5 text-xs font-medium text-[#6B7280]">
                    Sin propinas por repartir
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-4">
                <span className="text-xs font-bold uppercase text-[#6B7280]">
                  Cuentas cerradas / abiertas
                </span>
                <p className="mt-1 text-2xl font-bold text-[#111827] tabular-nums">
                  {report.attended_sessions_count}{' '}
                  <span className="text-base font-semibold text-[#6B7280]">
                    / {report.open_sessions_count} abierta(s)
                  </span>
                </p>
              </div>
            </div>

            {/* Cuadre de efectivo físico en cajón (Base + Ventas Efectivo - Gastos Efectivo) */}
            <div className="rounded-xl border border-[#1B7A56]/30 bg-[#ECF8F2] p-4">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-[#1B7A56]">
                  Cuadre de efectivo en cajón
                </p>
                <span className="text-xs font-semibold text-[#6B7280] tabular-nums">
                  Base: {formatCop(report.opening_bills_cop ?? 0)} billetes +{' '}
                  {formatCop(report.opening_coins_cop ?? 0)} monedas
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                <div className="rounded-lg bg-white p-3">
                  <span className="block text-[11px] font-bold uppercase text-[#6B7280]">
                    Base inicial
                  </span>
                  <span className="text-base font-bold text-[#111827] tabular-nums">
                    {formatCop(report.opening_base_cop ?? 0)}
                  </span>
                </div>
                <div className="rounded-lg bg-white p-3">
                  <span className="block text-[11px] font-bold uppercase text-[#6B7280]">
                    + Ventas efectivo
                  </span>
                  <span className="text-base font-bold text-[#1B7A56] tabular-nums">
                    {formatCop(report.by_method?.EFECTIVO ?? 0)}
                  </span>
                </div>
                <div className="rounded-lg bg-white p-3">
                  <span className="block text-[11px] font-bold uppercase text-[#6B7280]">
                    − Gastos caja
                  </span>
                  <span className="text-base font-bold text-[#B91C1C] tabular-nums">
                    {formatCop(report.cash_expenses_cop ?? 0)}
                  </span>
                </div>
                <div className="rounded-lg bg-white p-3">
                  <span className="block text-[11px] font-bold uppercase text-[#6B7280]">
                    − Pagos personal
                  </span>
                  <span className="text-base font-bold text-[#B91C1C] tabular-nums">
                    {formatCop(report.cash_worker_payouts_cop ?? 0)}
                  </span>
                </div>
                <div className="col-span-2 rounded-lg border border-[#1B7A56]/40 bg-white p-3 sm:col-span-1">
                  <span className="block text-[11px] font-bold uppercase text-[#1B7A56]">
                    = Total en cajón
                  </span>
                  <span className="text-lg font-extrabold text-[#111827] tabular-nums">
                    {formatCop(
                      report.expected_cash_in_drawer_cop ??
                        (report.opening_base_cop ?? 0) +
                          (report.by_method?.EFECTIVO ?? 0) -
                          (report.cash_expenses_cop ?? 0) -
                          (report.cash_worker_payouts_cop ?? 0)
                    )}
                  </span>
                </div>
              </div>

              {/* Resumen de relevo de apertura y conteo de cierre cuando aplica */}
              {viewingShift && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#1B7A56]/20 pt-2.5 text-xs">
                  <span className="font-semibold text-[#111827] tabular-nums">
                    Base heredada:{' '}
                    <strong>{formatCop(viewingShift.inherited_opening_base_cop ?? 0)}</strong>
                    {viewingShift.opening_base_confirmed ? (
                      (viewingShift.opening_variance_cop ?? 0) === 0 ? (
                        <span className="ml-1.5 text-[#1B7A56]">· Confirmada completa</span>
                      ) : (
                        <span className="ml-1.5 text-[#B45309]">
                          · Diferencia apertura:{' '}
                          {(viewingShift.opening_variance_cop ?? 0) > 0 ? '+' : '−'}
                          {formatCop(Math.abs(viewingShift.opening_variance_cop ?? 0))}
                          {viewingShift.opening_variance_note
                            ? ` (${viewingShift.opening_variance_note})`
                            : ''}
                        </span>
                      )
                    ) : (viewingShift.inherited_opening_base_cop ?? 0) > 0 ? (
                      <span className="ml-1.5 text-[#B45309]">· Pendiente confirmar</span>
                    ) : null}
                  </span>

                  {viewingShift.status === 'CLOSED' && (
                    <span className="font-semibold text-[#111827] tabular-nums">
                      Contado cierre:{' '}
                      <strong>{formatCop(viewingShift.counted_cash_cop ?? 0)}</strong>
                      {' · '}Diferencia:{' '}
                      <strong
                        className={
                          (viewingShift.closing_variance_cop ?? 0) === 0
                            ? 'text-[#1B7A56]'
                            : 'text-[#B91C1C]'
                        }
                      >
                        {(viewingShift.closing_variance_cop ?? 0) === 0
                          ? '$ 0'
                          : `${(viewingShift.closing_variance_cop ?? 0) > 0 ? '+' : '−'}${formatCop(
                              Math.abs(viewingShift.closing_variance_cop ?? 0)
                            )}`}
                      </strong>
                      {' · '}Base dejada:{' '}
                      <strong>{formatCop(viewingShift.closing_base_cop ?? 0)}</strong>
                      {' · '}Menuda externa:{' '}
                      <strong>
                        {formatCop(viewingShift.external_cash_replenishment_cop ?? 0)}
                      </strong>
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {(unifiedBreakdown ?? [])
                .filter(
                  (entry): entry is NormalizedUnifiedBreakdownItem => Boolean(entry)
                )
                .map((entry, idx) => (
                  <div
                    key={entry.group ?? idx}
                    className="rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-3.5"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-1">
                      <p className="text-xs font-bold uppercase text-[#6B7280]">
                        {entry?.title ?? 'Sin título'}
                      </p>
                      {entry?.subtitle && (
                        <span className="text-[11px] font-medium text-[#6B7280]">
                          {entry.subtitle}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-lg font-bold text-[#111827] tabular-nums">
                      {formatCop(entry?.total_cop ?? 0)}
                    </p>
                    <p className="mt-0.5 text-xs font-medium text-[#6B7280] tabular-nums">
                      {entry?.transactions_count ?? 0} pago(s)
                      {entry?.group === 'EFECTIVO' && (entry?.total_change_cop ?? 0) > 0
                        ? ` · Devueltas: ${formatCop(entry.total_change_cop)}`
                        : ''}
                    </p>
                  </div>
                ))}
            </div>

            {/* Historial de jornadas recientes */}
            {(shifts ?? []).length > 0 && (
              <div className="space-y-2 border-t border-[#E5E7EB] pt-3.5">
                <p className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                  Jornadas recientes (toca para consultar)
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {(shifts ?? [])
                    .filter((sh): sh is ShiftSummary => Boolean(sh))
                    .slice(0, 6)
                    .map((sh) => {
                      const isSelected = selectedShiftId === sh.id;
                      return (
                        <button
                          key={sh.id}
                          type="button"
                          onClick={() => void loadData({ shiftId: sh.id })}
                          className={`flex items-center justify-between rounded-xl border p-3 text-left transition ${
                            isSelected
                              ? 'border-[#111827] bg-[#111827] text-white'
                              : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#111827] hover:border-[#111827]/40 hover:bg-white'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-bold tabular-nums">
                              {sh.business_date} ·{' '}
                              <span
                                className={
                                  isSelected
                                    ? 'text-white/80'
                                    : sh.status === 'OPEN'
                                      ? 'text-[#1B7A56]'
                                      : 'text-[#6B7280]'
                                }
                              >
                                {sh.status === 'OPEN' ? 'Activa' : 'Cerrada'}
                              </span>
                            </p>
                            <p
                              className={`text-xs font-medium tabular-nums ${
                                isSelected ? 'text-white/75' : 'text-[#6B7280]'
                              }`}
                            >
                              {formatColombiaTime(sh.opened_at)}
                              {sh.closed_at ? ` → ${formatColombiaTime(sh.closed_at)}` : ''} ·{' '}
                              {sh.attended_sessions_count ?? 0} cuenta(s)
                            </p>
                          </div>
                          <span className="shrink-0 text-sm font-bold tabular-nums">
                            {formatCop(sh.total_collected_cop ?? 0)}
                          </span>
                        </button>
                      );
                    })}
                </div>
              </div>
            )}

            {/* Exportación Excel con selectores explícitos de Turno/Día, Semana y Mes */}
            <div className="space-y-3 border-t border-[#E5E7EB] pt-3.5">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                  Exportación Excel con Fórmulas y Auditoría
                </p>
                <p className="text-xs font-medium text-[#6B7280]">
                  Día exporta la jornada seleccionada; elige explícitamente la Semana o el
                  Mes (`YYYY-MM`) registrado en base de datos para descargar su consolidado local.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                {/* Exportar Día / Turno */}
                <div className="flex flex-col justify-between gap-2.5 rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-3.5">
                  <div>
                    <span className="block text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
                      Jornada / Día
                    </span>
                    <p className="mt-1 text-sm font-bold text-[#111827] tabular-nums">
                      {viewingShift
                        ? `${viewingShift.business_date} (Turno #${viewingShift.id})`
                        : selectedDate}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={exportingPeriod !== null}
                    onClick={() => void handleExportExcel('DAY')}
                    className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-[#1E7E5A] px-4 text-xs font-bold text-white transition hover:bg-[#166246] disabled:opacity-50"
                  >
                    <IconReceipt width={15} height={15} />
                    <span>
                      {exportingPeriod === 'DAY' ? 'Exportando...' : 'Excel Día (Turno)'}
                    </span>
                  </button>
                </div>

                {/* Exportar Semana / Rango */}
                <div className="flex flex-col justify-between gap-2.5 rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-3.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="export-week-select"
                      className="block text-[11px] font-bold uppercase tracking-wider text-[#6B7280]"
                    >
                      Semana / Rango en BD
                    </label>
                    <select
                      id="export-week-select"
                      value={effectiveSelectedWeek?.week_key ?? ''}
                      onChange={(e) => setUserSelectedWeekKey(e.target.value)}
                      className="min-h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-bold text-[#111827] focus:border-[#111827] focus:outline-none"
                    >
                      {(availableWeeks ?? []).length === 0 ? (
                        <option value="">
                          Semana actual ({selectedDate || 'En curso'})
                        </option>
                      ) : (
                        (availableWeeks ?? [])
                          .filter((wk): wk is ReportWeekOption => Boolean(wk))
                          .map((wk) => (
                            <option key={wk.week_key} value={wk.week_key}>
                              {wk?.label ?? wk?.week_key ?? 'Semana'}
                            </option>
                          ))
                      )}
                    </select>
                  </div>
                  <button
                    type="button"
                    disabled={exportingPeriod !== null}
                    onClick={() => void handleExportExcel('WEEK')}
                    className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-4 text-xs font-bold text-[#111827] transition hover:border-[#111827]/40 disabled:opacity-50"
                  >
                    <IconReceipt width={15} height={15} />
                    <span>
                      {exportingPeriod === 'WEEK' ? 'Exportando...' : 'Excel Semana'}
                    </span>
                  </button>
                </div>

                {/* Exportar Mes (YYYY-MM) */}
                <div className="flex flex-col justify-between gap-2.5 rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-3.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="export-month-select"
                      className="block text-[11px] font-bold uppercase tracking-wider text-[#6B7280]"
                    >
                      Mes (YYYY-MM) en BD
                    </label>
                    <select
                      id="export-month-select"
                      value={effectiveSelectedMonth}
                      onChange={(e) => setUserSelectedMonth(e.target.value)}
                      className="min-h-10 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-bold text-[#111827] focus:border-[#111827] focus:outline-none"
                    >
                      {(availableMonths ?? []).length === 0 ? (
                        <option value={(selectedDate || '').slice(0, 7)}>
                          {(selectedDate || '').slice(0, 7) || 'Mes actual'}
                        </option>
                      ) : (
                        (availableMonths ?? [])
                          .filter((mo): mo is ReportMonthOption => Boolean(mo))
                          .map((mo) => {
                            const daysCount = mo?.worked_days_count ?? 0;
                            return (
                              <option key={mo.month} value={mo.month}>
                                {mo.month} · {mo?.label ?? mo.month} ({daysCount} día
                                {daysCount === 1 ? '' : 's'})
                              </option>
                            );
                          })
                      )}
                    </select>
                  </div>
                  <button
                    type="button"
                    disabled={exportingPeriod !== null}
                    onClick={() => void handleExportExcel('MONTH')}
                    className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-white px-4 text-xs font-bold text-[#111827] transition hover:border-[#111827]/40 disabled:opacity-50"
                  >
                    <IconReceipt width={15} height={15} />
                    <span>
                      {exportingPeriod === 'MONTH' ? 'Exportando...' : 'Excel Mes'}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] pt-3.5">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                  Respaldo de base de datos
                </p>
                <p className="text-xs font-medium text-[#6B7280]">
                  Se crean copias automáticas al cerrar jornada y cada 6 horas (retención 14 días).
                </p>
                {backupNotice && (
                  <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#1B7A56]">
                    <IconCheck width={14} height={14} />
                    <span>{backupNotice}</span>
                  </p>
                )}
              </div>

              <button
                type="button"
                disabled={backingUp}
                onClick={() => void handleRunManualBackup()}
                className="inline-flex min-h-12 items-center gap-2 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-4 text-sm font-semibold text-[#111827] transition hover:border-[#111827]/40 hover:bg-white disabled:opacity-50"
              >
                <IconDatabase width={16} height={16} />
                <span>{backingUp ? 'Respaldando...' : 'Crear respaldo ahora'}</span>
              </button>
            </div>
          </>
        )}
      </div>

      {showTipDistributionModal && viewingShift && (
        <TipDistributionModal
          shiftId={viewingShift.id}
          businessDate={viewingShift.business_date}
          totalTipsCop={
            report?.tip_distribution
              ? report.tip_distribution.pending_tips_cop
              : report?.total_service_tips_cop ?? 0
          }
          isLateDistribution={Boolean(report?.tip_distribution)}
          existingPayouts={shiftPayoutsForTips}
          onDistributed={(res) => {
            setStatusNotice(
              `Propinas repartidas: ${formatCop(res.distribution.share_per_worker_cop)} c/u entre ${res.distribution.workers_count} trabajador(es).`
            );
            void loadData({ shiftId: viewingShift.id });
          }}
          onClose={() => setShowTipDistributionModal(false)}
        />
      )}
    </div>
  );
}
