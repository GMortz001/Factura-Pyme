import { useRef, useState } from 'react';
import { useBackHandler } from '../hooks/useBackHandler';
import { api } from '../services/api';
import { formatCop } from '../utils/format';
import { IconAlert, IconX } from './Icons';

interface CancelSessionModalProps {
  sessionId: number;
  tableLabel: string;
  activeItemsCount: number;
  totalCop: number;
  onCancelled: () => void;
  onClose: () => void;
}

const QUICK_REASONS: readonly string[] = [
  'Clientes se retiraron',
  'No les gustó la ubicación',
  'Producto agotado / demora',
  'Mesa abierta por error',
];

/**
 * Modal de anulación completa de mesa. Uso exclusivo para Caja y Gerente.
 */
export function CancelSessionModal({
  sessionId,
  tableLabel,
  activeItemsCount,
  totalCop,
  onCancelled,
  onClose,
}: CancelSessionModalProps) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const busyRef = useRef(false);

  useBackHandler(true, onClose);

  const canConfirm = reason.trim().length >= 3 && !submitting;

  async function handleConfirm(): Promise<void> {
    if (!canConfirm || busyRef.current) return;
    busyRef.current = true;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      await api.cancelSession(sessionId, reason.trim());
      onCancelled();
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo anular la mesa.'
      );
      busyRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/25 backdrop-blur-md p-3 sm:items-center sm:p-5">
      <div className="pos-card animate-sheet w-full max-w-md rounded-2xl p-5">
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-[#E5E7EB] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#FEF2F2] text-[#B91C1C]">
              <IconAlert width={18} height={18} />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#B91C1C]">
                Anulación completa · Caja / Gerente
              </p>
              <h3 className="text-base font-bold text-[#111827]">
                Anular {tableLabel}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:bg-[#E5E7EB] hover:text-[#111827]"
          >
            <IconX width={18} height={18} />
          </button>
        </div>

        <div className="space-y-4">
          <div className="rounded-xl border border-[#B91C1C]/25 bg-[#FEF2F2] p-3.5 text-xs font-medium text-[#B91C1C] sm:text-sm">
            Se anularán{' '}
            <strong className="font-bold">
              {activeItemsCount} producto(s) ({formatCop(totalCop)})
            </strong>{' '}
            de esta cuenta, se quitarán de Pizzería/Cocina y la mesa quedará libre de
            inmediato.
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-bold uppercase tracking-wider text-[#6B7280]">
              Motivo de anulación (obligatorio)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_REASONS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReason(preset)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                    reason === preset
                      ? 'border-[#111827] bg-[#111827] text-white'
                      : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:border-[#111827]/40 hover:text-[#111827]'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Escribe el motivo exacto..."
              className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm font-medium text-[#111827] placeholder:text-[#6B7280]/70 focus:border-[#111827] focus:bg-white focus:outline-none"
            />
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C]">
              {errorMsg}
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-[#E5E7EB] pt-3.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-12 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-4 text-sm font-semibold text-[#6B7280] hover:bg-[#E5E7EB]"
            >
              Volver
            </button>
            <button
              type="button"
              disabled={!canConfirm}
              onClick={() => void handleConfirm()}
              className="min-h-12 rounded-xl bg-[#B91C1C] px-5 text-sm font-bold text-white transition hover:bg-[#991B1B] disabled:cursor-not-allowed disabled:bg-[#E5E7EB] disabled:text-[#6B7280]"
            >
              {submitting ? 'Anulando...' : 'Confirmar anulación'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
