import { useState } from 'react';
import { useBackHandler } from '../hooks/useBackHandler';
import type { OrderItemDetail } from '../types';
import { formatCop } from '../utils/format';
import { IconMinus, IconPlus, IconX } from './Icons';

interface CancelItemModalProps {
  item: OrderItemDetail;
  tableLabel: string;
  onConfirm: (reason: string, quantity: number) => Promise<void>;
  onClose: () => void;
}

const PRESET_REASONS: readonly string[] = [
  'Error de digitación del mesero',
  'Cliente cambió o canceló antes de marchar',
  'Producto agotado en estación',
  'Cortesía autorizada',
];

export function CancelItemModal({
  item,
  tableLabel,
  onConfirm,
  onClose,
}: CancelItemModalProps) {
  const [reason, setReason] = useState('');
  const [cancelQuantity, setCancelQuantity] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useBackHandler(true, onClose);

  const safeQty = Math.min(Math.max(1, cancelQuantity), item.quantity);
  const discountCop = item.unit_price_cop * safeQty;
  const remainingQty = item.quantity - safeQty;

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setErrorMsg('Ingresa un motivo válido de al menos 3 caracteres.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      await onConfirm(trimmed, safeQty);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo anular el ítem.'
      );
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 backdrop-blur-md p-4">
      <div className="pos-card animate-sheet w-full max-w-md rounded-2xl p-5">
        <div className="mb-3 flex items-start justify-between gap-2 border-b border-[#E5E7EB] pb-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#B91C1C]">
              Anulación auditada · {tableLabel}
            </p>
            <h3 className="text-lg font-bold text-[#111827]">
              Anular producto
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:text-[#111827]"
          >
            <IconX width={16} height={16} />
          </button>
        </div>

        <div className="mb-4 space-y-2.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-3.5">
          <div>
            <p className="text-sm font-bold text-[#111827]">
              {item.quantity}x {item.product_name_snapshot}
            </p>
            <p className="mt-0.5 text-sm font-bold text-[#B91C1C] tabular-nums">
              Descuento ({safeQty} ud{safeQty > 1 ? 's' : ''}): −{formatCop(discountCop)}
            </p>
            {remainingQty > 0 && (
              <p className="mt-0.5 text-xs font-semibold text-[#6B7280] tabular-nums">
                Quedarán {remainingQty}x ({formatCop(item.unit_price_cop * remainingQty)}) en la cuenta.
              </p>
            )}
          </div>

          {item.quantity > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E5E7EB] pt-2.5">
              <span className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                Cantidad a anular
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safeQty <= 1}
                  onClick={() => setCancelQuantity((q) => Math.max(1, q - 1))}
                  aria-label="Disminuir cantidad a anular"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#111827] disabled:opacity-40"
                >
                  <IconMinus width={15} height={15} />
                </button>
                <span className="min-w-10 text-center text-base font-extrabold text-[#111827] tabular-nums">
                  {safeQty}
                </span>
                <button
                  type="button"
                  disabled={safeQty >= item.quantity}
                  onClick={() => setCancelQuantity((q) => Math.min(item.quantity, q + 1))}
                  aria-label="Aumentar cantidad a anular"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#111827] disabled:opacity-40"
                >
                  <IconPlus width={15} height={15} />
                </button>
                {safeQty < item.quantity && (
                  <button
                    type="button"
                    onClick={() => setCancelQuantity(item.quantity)}
                    className="ml-1 min-h-10 rounded-lg border border-[#B91C1C]/30 bg-white px-2.5 text-xs font-bold text-[#B91C1C] hover:bg-[#FEF2F2]"
                  >
                    Todas ({item.quantity})
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3.5">
          <div>
            <label
              htmlFor="cancel-reason-input"
              className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-[#6B7280]"
            >
              Motivo obligatorio
            </label>
            <textarea
              id="cancel-reason-input"
              rows={2}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Escribe el motivo de anulación..."
              className="w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-3 text-sm text-[#111827] placeholder:text-[#6B7280]/70 focus:border-[#B91C1C] focus:bg-white focus:outline-none"
              required
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {PRESET_REASONS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setReason(preset)}
                className="rounded-lg border border-[#E5E7EB] bg-[#F3F4F6] px-2.5 py-1.5 text-xs font-semibold text-[#6B7280] hover:border-[#B91C1C] hover:text-[#111827]"
              >
                {preset}
              </button>
            ))}
          </div>

          {errorMsg && (
            <p className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-2.5 text-xs font-semibold text-[#B91C1C]">
              {errorMsg}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="min-h-12 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-4 text-sm font-semibold text-[#6B7280]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting || reason.trim().length < 3}
              className="min-h-12 rounded-xl bg-[#B91C1C] px-4 text-sm font-bold text-white hover:bg-[#991B1B] disabled:opacity-40"
            >
              {submitting
                ? 'Anulando...'
                : remainingQty > 0
                  ? `Anular ${safeQty} unidad${safeQty > 1 ? 'es' : ''}`
                  : 'Confirmar anulación'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
