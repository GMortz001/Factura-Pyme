import { useMemo, useState } from 'react';
import { useBackHandler } from '../hooks/useBackHandler';
import { api } from '../services/api';
import {
  DIGITAL_PAYMENT_CHANNELS,
  type DigitalPaymentChannel,
  type DistributeTipsResponse,
  type ExpenseSourceMethod,
  type WorkerPayoutRecord,
} from '../types';
import { formatCop } from '../utils/format';
import { getWorkerPayoutBaseAmount } from '../utils/workerPayouts';
import { IconX } from './Icons';

interface TipDistributionModalProps {
  shiftId: number;
  businessDate: string;
  totalTipsCop: number;
  isLateDistribution?: boolean;
  existingPayouts: readonly WorkerPayoutRecord[];
  onDistributed: (result: DistributeTipsResponse) => void;
  onClose: () => void;
}

interface WorkerDraftRow {
  payoutId: number;
  workerName: string;
  roleLabel: string;
  baseAmountCop: number;
  shareCop: number;
}

export function TipDistributionModal({
  shiftId,
  businessDate,
  totalTipsCop,
  isLateDistribution = false,
  existingPayouts,
  onDistributed,
  onClose,
}: TipDistributionModalProps) {
  useBackHandler(true, onClose);

  const workers = useMemo(() => {
    const byName = new Map<string, Omit<WorkerDraftRow, 'shareCop'>>();
    for (const payout of existingPayouts) {
      const baseAmountCop = getWorkerPayoutBaseAmount(payout);
      const workerName = payout.worker_name.trim();
      if (baseAmountCop <= 0 || workerName.length < 2) continue;

      const key = workerName.toLocaleLowerCase();
      const current = byName.get(key);
      if (current) {
        current.baseAmountCop += baseAmountCop;
      } else {
        byName.set(key, {
          payoutId: payout.id,
          workerName,
          roleLabel: payout.role_label ?? 'Personal',
          baseAmountCop,
        });
      }
    }

    const registered = Array.from(byName.values());
    const sharePerWorkerCop =
      registered.length > 0 ? Math.floor(totalTipsCop / registered.length) : 0;
    const remainderCop =
      registered.length > 0
        ? totalTipsCop - sharePerWorkerCop * registered.length
        : 0;
    return registered.map((worker, index) => ({
      ...worker,
      shareCop: sharePerWorkerCop + (index < remainderCop ? 1 : 0),
    }));
  }, [existingPayouts, totalTipsCop]);
  const [sourceMethod, setSourceMethod] = useState<ExpenseSourceMethod>('EFECTIVO');
  const [paymentChannel, setPaymentChannel] = useState<DigitalPaymentChannel | ''>('Nequi');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const workersCount = workers.length;
  const sharePerWorkerCop =
    workersCount > 0 ? Math.floor(totalTipsCop / workersCount) : 0;
  const remainderCop =
    workersCount > 0 ? Math.max(0, totalTipsCop - sharePerWorkerCop * workersCount) : 0;
  async function handleConfirm(): Promise<void> {
    if (workersCount === 0 || sharePerWorkerCop <= 0 || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const result = await api.distributeTips({
        shift_id: shiftId,
        workers: workers.map((w) => ({
          payout_id: w.payoutId,
          worker_name: w.workerName.trim(),
          role_label: w.roleLabel.trim() || undefined,
        })),
        source_method: sourceMethod,
        ...(sourceMethod === 'PAGO_DIGITAL' && paymentChannel
          ? { payment_channel: paymentChannel }
          : {}),
      });
      onDistributed(result);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo completar el reparto de propinas.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/25 backdrop-blur-md p-3 sm:items-center sm:p-5"
    >
      <div className="pos-card animate-sheet max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-[#E5E7EB] pb-3.5">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
              Cierre de Propina · Jornada {businessDate}
            </p>
            <h3 className="text-lg font-extrabold text-[#111827]">
              {isLateDistribution
                ? 'Repartir propina pendiente'
                : 'Repartir propinas en partes iguales'}
            </h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Cerrar reparto de propinas"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:bg-[#E5E7EB] hover:text-[#111827]"
          >
            <IconX width={18} height={18} />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {/* Resumen en vivo del reparto */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <div className="rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-3">
              <span className="block text-[11px] font-bold uppercase text-[#6B7280]">
                {isLateDistribution ? 'Propina pendiente nueva' : 'Propina pendiente'}
              </span>
              <span className="mt-0.5 block text-lg font-extrabold text-[#111827] tabular-nums">
                {formatCop(totalTipsCop)}
              </span>
            </div>

            <div className="rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-3">
              <span className="block text-[11px] font-bold uppercase text-[#6B7280]">
                Trabajadores
              </span>
              <span className="mt-0.5 block text-lg font-extrabold text-[#111827] tabular-nums">
                {workersCount}
              </span>
            </div>

            <div className="col-span-2 rounded-2xl border border-[#1B7A56]/30 bg-[#ECF8F2] p-3 sm:col-span-1">
              <span className="block text-[11px] font-bold uppercase text-[#1B7A56]">
                Por persona
              </span>
              <span className="mt-0.5 block text-lg font-extrabold text-[#1B7A56] tabular-nums">
                {formatCop(sharePerWorkerCop)}
              </span>
            </div>
          </div>

          {remainderCop > 0 && (
            <p className="rounded-xl border border-[#1B7A56]/35 bg-[#ECF8F2] px-3 py-2 text-xs font-semibold text-[#1B7A56] tabular-nums">
              Reparto al 100% sin perder pesos: residuo de {formatCop(remainderCop)} asignado
              (+$1 COP a los primeros {remainderCop} trabajador(es)).
            </p>
          )}

          {/* Solo participan trabajadores con pago base registrado */}
          <div className="space-y-2">
            <span className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
              Trabajadores con pago base
            </span>

            {workers.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#E5E7EB] bg-[#F3F4F6] p-5 text-center text-xs font-semibold text-[#6B7280]">
                No hay trabajadores registrados con un pago base en esta jornada. Registra
                sus pagos antes de repartir las propinas.
              </div>
            ) : (
              <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                {workers.map((w) => (
                  <div
                    key={w.payoutId}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[#1B7A56]/35 bg-[#ECF8F2]/60 p-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-[#111827]">
                        {w.workerName}
                      </p>
                      <p className="text-[11px] font-semibold text-[#6B7280]">
                        {w.roleLabel} · Base {formatCop(w.baseAmountCop)}
                      </p>
                    </div>
                    <span className="text-xs font-extrabold text-[#1B7A56] tabular-nums">
                      +{formatCop(w.shareCop)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Medio por el que se entrega el excedente */}
          <div className="space-y-2">
            <span className="block text-xs font-bold uppercase tracking-wider text-[#6B7280]">
              Medio de entrega del excedente
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSourceMethod('EFECTIVO')}
                className={`min-h-11 rounded-xl border px-3 text-xs font-bold transition ${
                  sourceMethod === 'EFECTIVO'
                    ? 'border-[#1E7E5A] bg-[#ECF8F2] text-[#1E7E5A]'
                    : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280]'
                }`}
              >
                Efectivo caja
              </button>
              <button
                type="button"
                onClick={() => setSourceMethod('PAGO_DIGITAL')}
                className={`min-h-11 rounded-xl border px-3 text-xs font-bold transition ${
                  sourceMethod === 'PAGO_DIGITAL'
                    ? 'border-[#1E7E5A] bg-[#ECF8F2] text-[#1E7E5A]'
                    : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280]'
                }`}
              >
                Pago digital
              </button>
            </div>
            {sourceMethod === 'PAGO_DIGITAL' && (
              <div className="flex flex-wrap items-center gap-1.5">
                {DIGITAL_PAYMENT_CHANNELS.map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setPaymentChannel(paymentChannel === ch ? '' : ch)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${
                      paymentChannel === ch
                        ? 'border-[#111827] bg-[#111827] text-white'
                        : 'border-[#E5E7EB] bg-white text-[#6B7280]'
                    }`}
                  >
                    {ch}
                  </button>
                ))}
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C]">
              {errorMsg}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2 border-t border-[#E5E7EB] pt-3.5">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-12 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-4 text-sm font-semibold text-[#6B7280] hover:bg-[#E5E7EB] hover:text-[#111827]"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={workersCount === 0 || sharePerWorkerCop <= 0 || submitting}
              onClick={() => void handleConfirm()}
              className="min-h-12 rounded-xl bg-[#1E7E5A] px-5 text-sm font-bold text-white transition hover:bg-[#166246] disabled:cursor-not-allowed disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF]"
            >
              {submitting
                ? 'Repartiendo...'
                : isLateDistribution
                  ? `Repartir propina pendiente (${formatCop(sharePerWorkerCop)} c/u)`
                  : `Confirmar reparto (${formatCop(sharePerWorkerCop)} c/u)`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
