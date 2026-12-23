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
import { IconCheck, IconPlus, IconX } from './Icons';

interface TipDistributionModalProps {
  shiftId: number;
  businessDate: string;
  totalTipsCop: number;
  existingPayouts: readonly WorkerPayoutRecord[];
  onDistributed: (result: DistributeTipsResponse) => void;
  onClose: () => void;
}

interface WorkerDraftRow {
  localId: string;
  selected: boolean;
  payoutId?: number;
  workerName: string;
  roleLabel: string;
}

const ROLE_PRESETS: readonly string[] = [
  'Mesero',
  'Caja',
  'Pizzero',
  'Cocina',
  'Domiciliario',
];

export function TipDistributionModal({
  shiftId,
  businessDate,
  totalTipsCop,
  existingPayouts,
  onDistributed,
  onClose,
}: TipDistributionModalProps) {
  useBackHandler(true, onClose);

  const [workers, setWorkers] = useState<WorkerDraftRow[]>(() =>
    existingPayouts
      .filter((p): p is WorkerPayoutRecord => Boolean(p) && p.worker_name.trim().length > 0)
      .map((p) => ({
        localId: `payout-${p.id}`,
        selected: true,
        payoutId: p.id,
        workerName: p.worker_name,
        roleLabel: p.role_label ?? 'Personal',
      }))
  );
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState('Mesero');
  const [sourceMethod, setSourceMethod] = useState<ExpenseSourceMethod>('EFECTIVO');
  const [paymentChannel, setPaymentChannel] = useState<DigitalPaymentChannel | ''>('Nequi');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedWorkers = useMemo(
    () =>
      workers.filter(
        (w) => w.selected && w.workerName.trim().length >= 2
      ),
    [workers]
  );

  const workersCount = selectedWorkers.length;
  const sharePerWorkerCop =
    workersCount > 0 ? Math.floor(totalTipsCop / workersCount) : 0;
  const remainderCop =
    workersCount > 0 ? Math.max(0, totalTipsCop - sharePerWorkerCop * workersCount) : 0;
  const selectedShareByLocalId = useMemo(() => {
    const map = new Map<string, number>();
    selectedWorkers.forEach((w, idx) => {
      map.set(w.localId, sharePerWorkerCop + (idx < remainderCop ? 1 : 0));
    });
    return map;
  }, [selectedWorkers, sharePerWorkerCop, remainderCop]);

  function handleAddWorker(): void {
    const clean = newName.trim();
    if (clean.length < 2) return;
    setErrorMsg(null);
    setWorkers((prev) => [
      ...prev,
      {
        localId: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        selected: true,
        workerName: clean,
        roleLabel: newRole,
      },
    ]);
    setNewName('');
  }

  function handleLoadBaseFourRoles(): void {
    setErrorMsg(null);
    setWorkers([
      { localId: 'base-mesero', selected: true, workerName: 'Mesero', roleLabel: 'Mesero' },
      { localId: 'base-caja', selected: true, workerName: 'Caja', roleLabel: 'Caja' },
      { localId: 'base-pizzero', selected: true, workerName: 'Pizzero', roleLabel: 'Pizzero' },
      { localId: 'base-cocina', selected: true, workerName: 'Cocina', roleLabel: 'Cocina' },
    ]);
  }

  function handleToggleWorker(localId: string): void {
    setWorkers((prev) =>
      prev.map((w) => (w.localId === localId ? { ...w, selected: !w.selected } : w))
    );
  }

  function handleRemoveWorker(localId: string): void {
    setWorkers((prev) => prev.filter((w) => w.localId !== localId));
  }

  async function handleConfirm(): Promise<void> {
    if (workersCount === 0 || sharePerWorkerCop <= 0 || submitting) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const result = await api.distributeTips({
        shift_id: shiftId,
        workers: selectedWorkers.map((w) => ({
          ...(w.payoutId ? { payout_id: w.payoutId } : {}),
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
              Repartir propinas en partes iguales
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
                Total propinas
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

          {/* Lista de trabajadores del turno */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                Trabajadores participantes
              </span>
              {workers.length === 0 && (
                <button
                  type="button"
                  onClick={handleLoadBaseFourRoles}
                  className="rounded-lg border border-[#E5E7EB] bg-[#F3F4F6] px-2.5 py-1 text-xs font-bold text-[#111827] hover:bg-[#E5E7EB]"
                >
                  Cargar 4 cargos base del turno
                </button>
              )}
            </div>

            {workers.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#E5E7EB] bg-[#F3F4F6] p-5 text-center text-xs font-semibold text-[#6B7280]">
                No hay pagos registrados aún. Agrega abajo los trabajadores que recibirán
                su parte de la propina.
              </div>
            ) : (
              <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                {workers.map((w) => (
                  <div
                    key={w.localId}
                    className={`flex items-center justify-between gap-2 rounded-xl border p-2.5 transition ${
                      w.selected
                        ? 'border-[#1B7A56]/35 bg-[#ECF8F2]/60'
                        : 'border-[#E5E7EB] bg-[#F3F4F6] opacity-70'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleWorker(w.localId)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <span
                        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                          w.selected
                            ? 'border-[#1B7A56] bg-[#1B7A56] text-white'
                            : 'border-[#D1D5DB] bg-white'
                        }`}
                      >
                        {w.selected && <IconCheck width={12} height={12} />}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[#111827]">
                          {w.workerName}
                        </p>
                        <p className="text-[11px] font-semibold text-[#6B7280]">
                          {w.roleLabel}
                          {w.payoutId ? ' · Suma a su pago del turno' : ' · Nuevo registro'}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-2">
                      {w.selected && sharePerWorkerCop > 0 && (
                        <span className="text-xs font-extrabold text-[#1B7A56] tabular-nums">
                          +{formatCop(selectedShareByLocalId.get(w.localId) ?? sharePerWorkerCop)}
                        </span>
                      )}
                      {!w.payoutId && (
                        <button
                          type="button"
                          onClick={() => handleRemoveWorker(w.localId)}
                          aria-label="Quitar trabajador"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#6B7280] hover:text-[#B91C1C]"
                        >
                          <IconX width={13} height={13} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Agregar trabajador manualmente */}
            <div className="space-y-2 rounded-2xl border border-[#E5E7EB] bg-[#F3F4F6] p-3">
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddWorker();
                    }
                  }}
                  placeholder="Agregar trabajador (ej: Juan David)..."
                  maxLength={80}
                  className="min-h-11 flex-1 rounded-xl border border-[#E5E7EB] bg-white px-3 text-sm font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={newName.trim().length < 2}
                  onClick={handleAddWorker}
                  className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1 rounded-xl bg-[#111827] px-3.5 text-xs font-bold text-white hover:bg-[#1F2937] disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF]"
                >
                  <IconPlus width={14} height={14} />
                  <span>Agregar</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ROLE_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setNewRole(preset)}
                    className={`rounded-lg border px-2 py-1 text-[11px] font-bold transition ${
                      newRole === preset
                        ? 'border-[#111827] bg-[#111827] text-white'
                        : 'border-[#E5E7EB] bg-white text-[#6B7280] hover:text-[#111827]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Medio de pago si se crean filas nuevas de pago de propina */}
          <div className="space-y-2">
            <span className="block text-xs font-bold uppercase tracking-wider text-[#6B7280]">
              Origen de entrega para registros nuevos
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
                : `Confirmar reparto (${formatCop(sharePerWorkerCop)} c/u)`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
