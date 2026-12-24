import { useState } from 'react';
import type {
  CashierShift,
  InheritedBaseInfo,
  ShiftTipDistribution,
} from '../types';
import { formatColombiaTime, formatCop, formatCopInput } from '../utils/format';
import { IconAlert, IconCheck } from './Icons';

function parseCopDigits(raw: string): number {
  const digits = raw.replace(/[^\d]/g, '');
  if (digits.length === 0) return 0;
  const parsed = Number.parseInt(digits, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

interface ShiftOpenConfirmationPanelProps {
  mode: 'OPEN_NEW' | 'CONFIRM_ACTIVE';
  inheritedBase: InheritedBaseInfo | null;
  activeShift?: CashierShift | null;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (payload: {
    openingBillsCop: number;
    openingCoinsCop: number;
    openingBaseConfirmed: boolean;
    openingVarianceNote?: string;
  }) => Promise<void>;
}

export function ShiftOpenConfirmationPanel({
  mode,
  inheritedBase,
  activeShift,
  busy,
  onCancel,
  onSubmit,
}: ShiftOpenConfirmationPanelProps) {
  const expectedTotal =
    mode === 'CONFIRM_ACTIVE'
      ? (activeShift?.inherited_opening_base_cop ?? inheritedBase?.total_cop ?? 0)
      : (inheritedBase?.total_cop ?? 0);

  const hasHandover =
    Boolean(inheritedBase?.has_previous_shift) || expectedTotal > 0;

  const initialBills =
    mode === 'CONFIRM_ACTIVE'
      ? (activeShift?.opening_bills_cop ?? inheritedBase?.bills_cop ?? 0)
      : (inheritedBase?.bills_cop ?? 0);

  const initialCoins =
    mode === 'CONFIRM_ACTIVE'
      ? (activeShift?.opening_coins_cop ?? inheritedBase?.coins_cop ?? 0)
      : (inheritedBase?.coins_cop ?? 0);

  const [handoverMode, setHandoverMode] = useState<'EXACT' | 'CUSTOM'>(() =>
    hasHandover && expectedTotal > 0 && initialBills + initialCoins === expectedTotal
      ? 'EXACT'
      : 'CUSTOM'
  );
  const [billsText, setBillsText] = useState(
    initialBills > 0 ? String(initialBills) : ''
  );
  const [coinsText, setCoinsText] = useState(
    initialCoins > 0 ? String(initialCoins) : ''
  );
  const [varianceNote, setVarianceNote] = useState(
    activeShift?.opening_variance_note ?? ''
  );
  const [localError, setLocalError] = useState<string | null>(null);

  const effectiveBills =
    hasHandover && handoverMode === 'EXACT'
      ? (inheritedBase?.bills_cop ?? initialBills)
      : parseCopDigits(billsText);
  const effectiveCoins =
    hasHandover && handoverMode === 'EXACT'
      ? (inheritedBase?.coins_cop ?? initialCoins)
      : parseCopDigits(coinsText);

  const declaredTotal = effectiveBills + effectiveCoins;
  const varianceCop = hasHandover ? declaredTotal - expectedTotal : 0;
  const requiresNote = hasHandover && varianceCop !== 0;
  const canConfirm =
    !busy && (!requiresNote || varianceNote.trim().length >= 3);

  async function handleConfirm(): Promise<void> {
    if (!canConfirm) {
      setLocalError(
        'Ingresa una nota explicativa de al menos 3 caracteres para la diferencia de base.'
      );
      return;
    }
    setLocalError(null);
    await onSubmit({
      openingBillsCop: effectiveBills,
      openingCoinsCop: effectiveCoins,
      openingBaseConfirmed: true,
      ...(varianceNote.trim().length > 0
        ? { openingVarianceNote: varianceNote.trim() }
        : {}),
    });
  }

  return (
    <div className="animate-sheet space-y-4 rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-extrabold text-[#111827]">
            {mode === 'OPEN_NEW'
              ? 'Apertura de jornada y confirmación de base'
              : 'Confirmación / ajuste de base de apertura'}
          </p>
          <p className="text-xs font-medium text-[#6B7280]">
            {hasHandover
              ? 'Verifica el efectivo dejado por el turno anterior y confirma si llegó completo o registra la diferencia.'
              : 'Define con cuánto efectivo (billetes y monedas) inicia la caja en esta primera jornada.'}
          </p>
        </div>
      </div>

      {hasHandover && (
        <div className="rounded-2xl border border-[#E5E7EB] bg-white p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="block text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
                Base heredada del último cierre
                {inheritedBase?.previous_business_date
                  ? ` (${inheritedBase.previous_business_date}${
                      inheritedBase.previous_closed_at
                        ? ` · ${formatColombiaTime(inheritedBase.previous_closed_at)}`
                        : ''
                    })`
                  : ''}
              </span>
              <span className="text-xl font-extrabold text-[#111827] tabular-nums">
                {formatCop(expectedTotal)}
              </span>
            </div>

            {inheritedBase && (
              <div className="text-right text-xs font-semibold text-[#6B7280] tabular-nums">
                <span className="block">
                  Billetes: <strong className="text-[#111827]">{formatCop(inheritedBase.bills_cop)}</strong>
                </span>
                <span className="block">
                  Monedas: <strong className="text-[#111827]">{formatCop(inheritedBase.coins_cop)}</strong>
                </span>
              </div>
            )}
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                setHandoverMode('EXACT');
                setBillsText(String(inheritedBase?.bills_cop ?? initialBills));
                setCoinsText(String(inheritedBase?.coins_cop ?? initialCoins));
                setLocalError(null);
              }}
              className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-3 text-xs font-bold transition ${
                handoverMode === 'EXACT'
                  ? 'border-[#1E7E5A] bg-[#ECF8F2] text-[#1E7E5A]'
                  : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              <IconCheck width={14} height={14} />
              <span>Sí, llegó completa ({formatCop(expectedTotal)})</span>
            </button>

            <button
              type="button"
              onClick={() => setHandoverMode('CUSTOM')}
              className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-3 text-xs font-bold transition ${
                handoverMode === 'CUSTOM'
                  ? 'border-[#111827] bg-[#111827] text-white'
                  : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              <span>Contar / Registrar diferencia</span>
            </button>
          </div>
        </div>
      )}

      {(!hasHandover || handoverMode === 'CUSTOM') && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="block text-xs font-bold uppercase text-[#6B7280]">
              Base recibida en billetes (COP)
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={formatCopInput(billsText)}
              onChange={(e) => setBillsText(e.target.value.replace(/[^\d]/g, ''))}
              placeholder="Ej: 180.000"
              className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-white px-3.5 text-base font-bold text-[#111827] tabular-nums focus:border-[#111827] focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-bold uppercase text-[#6B7280]">
              Base recibida en monedas (COP)
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={formatCopInput(coinsText)}
              onChange={(e) => setCoinsText(e.target.value.replace(/[^\d]/g, ''))}
              placeholder="Ej: 20.000"
              className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-white px-3.5 text-base font-bold text-[#111827] tabular-nums focus:border-[#111827] focus:outline-none"
            />
            <div className="flex flex-wrap gap-1.5 pt-1">
              {[10000, 20000, 30000, 50000].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setCoinsText(String(preset))}
                  className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-semibold text-[#6B7280] tabular-nums hover:border-[#111827]/40 hover:text-[#111827]"
                >
                  {formatCop(preset)}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {hasHandover && varianceCop !== 0 && (
        <div className="space-y-2 rounded-2xl border border-[#D97706]/35 bg-[#FEF6E7] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
            <span className="inline-flex items-center gap-1.5 text-[#B45309]">
              <IconAlert width={14} height={14} />
              <span>
                Diferencia detectada:{' '}
                {varianceCop > 0
                  ? `Sobrante +${formatCop(varianceCop)}`
                  : `Faltante −${formatCop(Math.abs(varianceCop))}`}
              </span>
            </span>
            <span className="text-[#6B7280] tabular-nums">
              Esperada {formatCop(expectedTotal)} vs. Recibida {formatCop(declaredTotal)}
            </span>
          </div>

          <input
            type="text"
            value={varianceNote}
            onChange={(e) => setVarianceNote(e.target.value)}
            placeholder="Nota obligatoria explicando la diferencia (ej: Faltaron $5.000 en monedas)..."
            maxLength={240}
            className="min-h-11 w-full rounded-xl border border-[#D97706]/40 bg-white px-3.5 text-sm text-[#111827] placeholder:text-[#6B7280] focus:border-[#111827] focus:outline-none"
          />
        </div>
      )}

      {localError && (
        <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-2.5 text-xs font-semibold text-[#B91C1C]">
          {localError}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] pt-3">
        <p className="text-sm font-bold text-[#111827] tabular-nums">
          Base inicial confirmada: {formatCop(declaredTotal)}
        </p>

        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-11 rounded-xl border border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#6B7280] hover:text-[#111827]"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={() => void handleConfirm()}
            className="min-h-11 rounded-xl bg-[#1E7E5A] px-4 text-xs font-bold text-white transition hover:bg-[#166246] disabled:cursor-not-allowed disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF]"
          >
            {busy
              ? 'Guardando...'
              : mode === 'OPEN_NEW'
                ? 'Confirmar base y abrir jornada'
                : 'Guardar y confirmar base'}
          </button>
        </div>
      </div>
    </div>
  );
}

interface ShiftCloseReconciliationPanelProps {
  businessDate: string;
  openSessionsCount: number;
  expectedCashInDrawerCop: number;
  openingBillsCop: number;
  openingCoinsCop: number;
  totalServiceTipsCop?: number;
  tipDistribution?: ShiftTipDistribution | null;
  tipWorkersCount?: number | null;
  tipDistributionBusy?: boolean;
  onOpenTipDistribution?: () => void;
  busy: boolean;
  onCancel: () => void;
  onConfirmClose: (payload: {
    countedCashCop: number;
    closingBaseBillsCop: number;
    closingBaseCoinsCop: number;
    externalCashReplenishmentCop: number;
    notes?: string;
  }) => Promise<void>;
}

export function ShiftCloseReconciliationPanel({
  businessDate,
  openSessionsCount,
  expectedCashInDrawerCop,
  openingBillsCop,
  openingCoinsCop,
  totalServiceTipsCop = 0,
  tipDistribution = null,
  tipWorkersCount = null,
  tipDistributionBusy = false,
  onOpenTipDistribution,
  busy,
  onCancel,
  onConfirmClose,
}: ShiftCloseReconciliationPanelProps) {
  const safeExpected = Math.max(0, expectedCashInDrawerCop);
  const defaultLeaveBills =
    openingBillsCop + openingCoinsCop <= safeExpected ? openingBillsCop : 0;
  const defaultLeaveCoins =
    openingBillsCop + openingCoinsCop <= safeExpected ? openingCoinsCop : 0;

  const [countedCashText, setCountedCashText] = useState('');
  const [closingBillsText, setClosingBillsText] = useState(
    defaultLeaveBills > 0 ? String(defaultLeaveBills) : ''
  );
  const [closingCoinsText, setClosingCoinsText] = useState(
    defaultLeaveCoins > 0 ? String(defaultLeaveCoins) : ''
  );
  const [externalCashText, setExternalCashText] = useState('');
  const [notes, setNotes] = useState('');
  const [countedCashEdited, setCountedCashEdited] = useState(false);

  const externalCashReplenishmentCop = parseCopDigits(externalCashText);
  const effectiveExpectedCashCop = safeExpected + externalCashReplenishmentCop;
  const openingBaseCop = openingBillsCop + openingCoinsCop;
  const initialBaseDifferenceCop = Math.max(0, openingBaseCop - safeExpected);
  const coveredBaseDifferenceCop = Math.min(
    initialBaseDifferenceCop,
    externalCashReplenishmentCop
  );
  const countedCashCop = parseCopDigits(
    countedCashEdited ? countedCashText : String(effectiveExpectedCashCop)
  );
  const closingBaseBillsCop = parseCopDigits(closingBillsText);
  const closingBaseCoinsCop = parseCopDigits(closingCoinsText);
  const closingBaseCop = closingBaseBillsCop + closingBaseCoinsCop;

  const closingVarianceCop = countedCashCop - effectiveExpectedCashCop;
  const baseExceedsCounted = closingBaseCop > countedCashCop;
  const cashToWithdrawCop = Math.max(0, countedCashCop - closingBaseCop);
  const pendingTipsCop = tipDistribution
    ? tipDistribution.pending_tips_cop
    : totalServiceTipsCop;

  const canClose =
    !busy && openSessionsCount === 0 && !baseExceedsCounted;

  return (
    <div className="animate-sheet space-y-4 rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-extrabold text-[#111827]">
            Cuadre final y cierre de jornada · {businessDate}
          </p>
          {openSessionsCount > 0 ? (
            <p className="text-xs font-semibold text-[#B91C1C]">
              Aún tienes {openSessionsCount} mesa(s) abierta(s). Cóbralas o anúlalas
              antes de cerrar el turno.
            </p>
          ) : (
            <p className="text-xs font-medium text-[#6B7280]">
              Registra el efectivo físico después de cualquier reposición externa y la
              base (billetes y monedas) que queda para el siguiente turno.
            </p>
          )}
        </div>
      </div>

      {/* 1. Conteo físico vs Efectivo esperado */}
      {totalServiceTipsCop > 0 && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border p-3.5 text-xs ${
            tipDistribution
              ? 'border-[#1E7E5A]/30 bg-[#ECF8F2] text-[#1E7E5A]'
              : 'border-[#E5E7EB] bg-white text-[#111827]'
          }`}
        >
          <div className="space-y-0.5">
            <span className="block font-bold uppercase tracking-wider">
              Propinas acumuladas del turno:{' '}
              <strong className="tabular-nums">{formatCop(totalServiceTipsCop)}</strong>
            </span>
            <span className="block font-medium text-[#6B7280] tabular-nums">
              {tipDistribution
                ? `Repartidas: ${formatCop(tipDistribution.distributed_total_cop)}${
                    pendingTipsCop > 0
                      ? ` · Propina pendiente nueva: +${formatCop(pendingTipsCop)}`
                      : ''
                  }`
                : 'Aún pendientes de repartir antes o después de cerrar el turno.'}
            </span>
          </div>
          {pendingTipsCop > 0 && onOpenTipDistribution && (
            <button
              type="button"
              disabled={
                tipDistributionBusy ||
                tipWorkersCount === null ||
                tipWorkersCount === 0
              }
              onClick={onOpenTipDistribution}
              className="min-h-10 rounded-xl bg-[#1E7E5A] px-3.5 text-xs font-bold text-white hover:bg-[#166246] disabled:cursor-not-allowed disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF]"
            >
              {tipDistributionBusy
                ? 'Cargando...'
                : tipWorkersCount === 0
                  ? 'Sin trabajadores registrados'
                  : tipWorkersCount === null
                    ? 'Verificando trabajadores...'
                    : tipDistribution
                      ? 'Repartir propina pendiente'
                      : 'Repartir propinas en partes iguales'}
            </button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[#E5E7EB] bg-white p-3.5 sm:grid-cols-3">
        <div>
          <span className="block text-[11px] font-bold uppercase text-[#6B7280]">
            Efectivo esperado en cajón
          </span>
          <span className="mt-1 block text-xl font-extrabold text-[#111827] tabular-nums">
            {formatCop(effectiveExpectedCashCop)}
          </span>
          <button
            type="button"
            onClick={() => {
              setCountedCashEdited(false);
            }}
            className="mt-1.5 rounded-lg border border-[#E5E7EB] bg-[#F3F4F6] px-2.5 py-1 text-[11px] font-bold text-[#111827] hover:bg-[#E5E7EB]"
          >
            Usar valor esperado
          </button>
          {initialBaseDifferenceCop > 0 && (
            <p className="mt-2 rounded-lg border border-[#D97706]/30 bg-[#FEF6E7] px-2.5 py-2 text-[11px] font-semibold text-[#A85605]">
              {externalCashReplenishmentCop > 0
                ? `Diferencia cubierta con menuda externa: ${formatCop(coveredBaseDifferenceCop)}${
                    coveredBaseDifferenceCop < initialBaseDifferenceCop
                      ? ` · Restan ${formatCop(initialBaseDifferenceCop - coveredBaseDifferenceCop)}`
                      : ''
                  }`
                : `Efectivo esperado inferior a la base inicial por ${formatCop(initialBaseDifferenceCop)}. Registra la reposición externa si aplica.`}
            </p>
          )}
        </div>

        <div className="space-y-1">
          <label className="block text-[11px] font-bold uppercase text-[#6B7280]">
            Efectivo físico contado (COP)
          </label>
          <input
            type="text"
            inputMode="numeric"
            value={formatCopInput(
              countedCashEdited ? countedCashText : String(effectiveExpectedCashCop)
            )}
            onChange={(e) => {
              setCountedCashEdited(true);
              setCountedCashText(e.target.value.replace(/[^\d]/g, ''));
            }}
            placeholder="0"
            className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-base font-extrabold text-[#111827] tabular-nums focus:border-[#111827] focus:bg-white focus:outline-none"
          />
        </div>

        <div
          className={`flex flex-col justify-center rounded-xl border p-3 ${
            closingVarianceCop === 0
              ? 'border-[#1E7E5A]/30 bg-[#ECF8F2] text-[#1E7E5A]'
              : closingVarianceCop > 0
                ? 'border-[#D97706]/35 bg-[#FEF6E7] text-[#B45309]'
                : 'border-[#B91C1C]/30 bg-[#FEF2F2] text-[#B91C1C]'
          }`}
        >
          <span className="text-[11px] font-bold uppercase">
            Diferencia de cierre
          </span>
          <span className="text-lg font-extrabold tabular-nums">
            {closingVarianceCop === 0
              ? 'Caja cuadrada ($ 0)'
              : closingVarianceCop > 0
                ? `Sobrante +${formatCop(closingVarianceCop)}`
                : `Faltante −${formatCop(Math.abs(closingVarianceCop))}`}
          </span>
        </div>
      </div>

      {/* 2. Base dejada para el siguiente turno */}
      <div className="space-y-3 rounded-2xl border border-[#E5E7EB] bg-white p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#111827]">
              Base que queda en cajón para el siguiente turno
            </p>
            <p className="text-xs font-medium text-[#6B7280]">
              El próximo cajero verá este monto como base heredada y deberá confirmarla al abrir.
            </p>
          </div>
          {openingBillsCop + openingCoinsCop > 0 &&
            openingBillsCop + openingCoinsCop <= countedCashCop && (
              <button
                type="button"
                onClick={() => {
                  setClosingBillsText(String(openingBillsCop));
                  setClosingCoinsText(String(openingCoinsCop));
                }}
                className="rounded-lg border border-[#E5E7EB] bg-[#F3F4F6] px-3 py-1.5 text-xs font-bold text-[#111827] hover:bg-[#E5E7EB]"
              >
                Mantener base inicial ({formatCop(openingBillsCop + openingCoinsCop)})
              </button>
            )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <label className="block text-xs font-bold uppercase text-[#6B7280]">
              Base dejada en billetes (COP)
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={formatCopInput(closingBillsText)}
              onChange={(e) =>
                setClosingBillsText(e.target.value.replace(/[^\d]/g, ''))
              }
              placeholder="Ej: 180.000"
              className="min-h-11 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-base font-bold text-[#111827] tabular-nums focus:border-[#111827] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-bold uppercase text-[#6B7280]">
              Base dejada en monedas (COP)
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={formatCopInput(closingCoinsText)}
              onChange={(e) =>
                setClosingCoinsText(e.target.value.replace(/[^\d]/g, ''))
              }
              placeholder="Ej: 20.000"
              className="min-h-11 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-base font-bold text-[#111827] tabular-nums focus:border-[#111827] focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        {baseExceedsCounted ? (
          <p className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#B91C1C]">
            La base dejada ({formatCop(closingBaseCop)}) no puede superar el efectivo
            contado en caja ({formatCop(countedCashCop)}).
          </p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F3F4F6] px-3.5 py-2.5 text-xs font-bold tabular-nums">
            <span className="text-[#111827]">
              Base para siguiente turno: {formatCop(closingBaseCop)}
            </span>
            <span className="text-[#1E7E5A]">
              Efectivo neto a retirar / entregar: {formatCop(cashToWithdrawCop)}
            </span>
          </div>
        )}
      </div>

      <div className="space-y-1 rounded-2xl border border-[#E5E7EB] bg-white p-3.5">
        <label className="block text-xs font-bold uppercase text-[#6B7280]">
          Reposición / Menuda externa (COP, opcional)
        </label>
        <input
          type="text"
          inputMode="numeric"
          value={formatCopInput(externalCashText)}
          onChange={(e) => setExternalCashText(e.target.value.replace(/[^\d]/g, ''))}
          placeholder="0"
          className="min-h-11 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-base font-bold text-[#111827] tabular-nums focus:border-[#111827] focus:bg-white focus:outline-none"
        />
        <p className="text-[11px] font-medium text-[#6B7280]">
          Se suma al efectivo esperado, se registra por separado y no incrementa las ventas.
          Cuenta el efectivo físico después de agregarla.
        </p>
      </div>

      <input
        type="text"
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder="Observación de cierre (opcional, ej: Cierre 2:45 a.m., entrega a gerencia)"
        maxLength={300}
        className="min-h-11 w-full rounded-xl border border-[#E5E7EB] bg-white px-3.5 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:outline-none"
      />

      <div className="flex justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="min-h-11 rounded-xl border border-[#E5E7EB] bg-white px-4 text-xs font-semibold text-[#6B7280] hover:text-[#111827]"
        >
          Cancelar
        </button>
        <button
          type="button"
          disabled={!canClose}
          onClick={() =>
            void onConfirmClose({
              countedCashCop,
              closingBaseBillsCop,
              closingBaseCoinsCop,
              externalCashReplenishmentCop,
              notes: notes.trim() || undefined,
            })
          }
          className="min-h-11 rounded-xl bg-[#C83E2B] px-5 text-xs font-bold text-white transition hover:bg-[#B03221] disabled:cursor-not-allowed disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF]"
        >
          {busy ? 'Cerrando...' : 'Finalizar y cerrar jornada'}
        </button>
      </div>
    </div>
  );
}
