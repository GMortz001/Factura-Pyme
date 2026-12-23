import { useEffect, useState } from 'react';
import { useBackHandler } from '../hooks/useBackHandler';
import { api } from '../services/api';
import type { LiveTableStatus, TransferTableResponse } from '../types';
import { IconSwitch, IconX } from './Icons';

interface TransferTableModalProps {
  sessionId: number;
  currentTableNumber: number;
  currentTableLabel: string;
  onTransferred: (result: TransferTableResponse) => void;
  onClose: () => void;
}

export function TransferTableModal({
  sessionId,
  currentTableNumber,
  currentTableLabel,
  onTransferred,
  onClose,
}: TransferTableModalProps) {
  const [freeTables, setFreeTables] = useState<LiveTableStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedTarget, setSelectedTarget] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useBackHandler(true, onClose);

  useEffect(() => {
    let active = true;
    api
      .getTables()
      .then((res) => {
        if (!active) return;
        const available = res.tables.filter(
          (t) => t.status === 'FREE' && t.table_number !== currentTableNumber
        );
        setFreeTables(available);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setErrorMsg(
          err instanceof Error ? err.message : 'No se pudieron consultar las mesas libres.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [currentTableNumber]);

  async function handleConfirmTransfer(): Promise<void> {
    if (selectedTarget === null || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const result = await api.transferSession(sessionId, selectedTarget);
      onTransferred(result);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo trasladar la cuenta.'
      );
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/25 backdrop-blur-md p-3 sm:items-center sm:p-5">
      <div className="pos-card animate-sheet w-full max-w-lg rounded-2xl p-5">
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-[#E5E7EB] pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F3F4F6] text-[#111827]">
              <IconSwitch width={18} height={18} />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
                Trasladar cuenta completa
              </p>
              <h3 className="text-base font-bold text-[#111827]">
                Mover {currentTableLabel} a otra mesa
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
          {errorMsg && (
            <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C]">
              {errorMsg}
            </div>
          )}

          {loading ? (
            <div className="rounded-xl bg-[#F3F4F6] py-8 text-center text-sm font-semibold text-[#6B7280]">
              Consultando mesas libres...
            </div>
          ) : freeTables.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#F3F4F6] p-6 text-center text-sm font-semibold text-[#6B7280]">
              No hay mesas libres disponibles en este momento.
            </div>
          ) : (
            <div>
              <p className="mb-2 text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                Selecciona la mesa destino libre
              </p>
              <div className="grid max-h-64 grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-4">
                {freeTables.map((t) => {
                  const chosen = selectedTarget === t.table_number;
                  return (
                    <button
                      key={t.table_number}
                      type="button"
                      onClick={() => setSelectedTarget(t.table_number)}
                      className={`min-h-14 rounded-xl border px-2 py-2 text-center text-sm font-bold transition ${
                        chosen
                          ? 'border-[#111827] bg-[#111827] text-white'
                          : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#111827] hover:border-[#111827]/40 hover:bg-white'
                      }`}
                    >
                      {t.table_number === 0
                        ? 'Para Llevar'
                        : t.table_number >= 14
                          ? t.label
                          : `Mesa ${t.table_number}`}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-[#E5E7EB] pt-3.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-12 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-4 text-sm font-semibold text-[#6B7280] hover:bg-[#E5E7EB]"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={selectedTarget === null || submitting}
              onClick={() => void handleConfirmTransfer()}
              className="min-h-12 rounded-xl bg-[#C83E2B] px-5 text-sm font-bold text-white transition hover:bg-[#B03221] disabled:cursor-not-allowed disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF]"
            >
              {submitting ? 'Moviendo...' : 'Confirmar traslado'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
