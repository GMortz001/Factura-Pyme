import { useMemo, useState } from 'react';
import { useBackHandler } from '../hooks/useBackHandler';
import { api, generateIdempotencyKey } from '../services/api';
import {
  DIGITAL_PAYMENT_CHANNELS,
  PAYMENT_METHODS,
  type DigitalPaymentChannel,
  type OrderItemDetail,
  type PaySessionResponse,
  type PaymentMethod,
} from '../types';
import { formatCop } from '../utils/format';
import { IconCheck, IconPlus, IconX } from './Icons';

interface SplitBillModalProps {
  sessionId: number;
  tableLabel: string;
  items: readonly OrderItemDetail[];
  remainingCop: number;
  onPartialPaymentRecorded: (receipt: PaySessionResponse) => void;
  onClose: () => void;
}

interface ExpandableUnit {
  unitKey: string;
  itemId: number;
  name: string;
  unitPriceCop: number;
}

const METHOD_LABELS: Record<PaymentMethod, string> = {
  EFECTIVO: 'Efectivo',
  PAGO_DIGITAL: 'Pago digital',
  NEQUI: 'Pago digital · Nequi',
  DAVIPLATA: 'Pago digital · Daviplata',
  TARJETA: 'Tarjeta',
  TRANSFERENCIA: 'Pago digital · Transferencia',
};

export function SplitBillModal({
  sessionId,
  tableLabel,
  items,
  remainingCop,
  onPartialPaymentRecorded,
  onClose,
}: SplitBillModalProps) {
  const [splitMode, setSplitMode] = useState<'BY_ITEMS' | 'EQUAL'>('BY_ITEMS');
  const [peopleCount, setPeopleCount] = useState(2);
  const [activePersonIdx, setActivePersonIdx] = useState(0);
  // unitKey -> personIdx (0..peopleCount-1)
  const [assignments, setAssignments] = useState<Record<string, number>>({});
  const [paidPersons, setPaidPersons] = useState<Set<number>>(() => new Set());
  const [chargingPersonIdx, setChargingPersonIdx] = useState<number | null>(null);
  const [chargeMethod, setChargeMethod] = useState<PaymentMethod>('EFECTIVO');
  const [chargeChannel, setChargeChannel] = useState<DigitalPaymentChannel | ''>('Nequi');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useBackHandler(true, onClose);

  // Expande cantidades (ej. 2x Limonada -> 2 unidades asignables a distintas personas)
  const units = useMemo<ExpandableUnit[]>(() => {
    const result: ExpandableUnit[] = [];
    for (const item of items) {
      if (item.prep_status === 'CANCELLED') continue;
      for (let i = 0; i < item.quantity; i++) {
        result.push({
          unitKey: `${item.id}-${i}`,
          itemId: item.id,
          name: item.product_name_snapshot,
          unitPriceCop: item.unit_price_cop,
        });
      }
    }
    return result;
  }, [items]);

  const totalItemsCop = useMemo(
    () => units.reduce((sum, u) => sum + u.unitPriceCop, 0),
    [units]
  );

  const personTotals = useMemo(() => {
    const totals = Array.from({ length: peopleCount }, () => ({
      itemsCount: 0,
      subtotalCop: 0,
      itemNames: [] as string[],
    }));
    let unassignedCount = 0;
    let unassignedCop = 0;

    for (const unit of units) {
      const owner = assignments[unit.unitKey];
      if (owner !== undefined && owner >= 0 && owner < peopleCount) {
        const bucket = totals[owner]!;
        bucket.itemsCount += 1;
        bucket.subtotalCop += unit.unitPriceCop;
        bucket.itemNames.push(unit.name);
      } else {
        unassignedCount += 1;
        unassignedCop += unit.unitPriceCop;
      }
    }

    return { totals, unassignedCount, unassignedCop };
  }, [units, assignments, peopleCount]);

  function handleToggleUnit(unitKey: string): void {
    setErrorMsg(null);
    setAssignments((prev) => {
      const current = prev[unitKey];
      if (current === activePersonIdx) {
        const copy = { ...prev };
        delete copy[unitKey];
        return copy;
      }
      return { ...prev, [unitKey]: activePersonIdx };
    });
  }

  function handleAddPerson(): void {
    if (peopleCount >= 10) return;
    setPeopleCount((n) => n + 1);
    setActivePersonIdx(peopleCount);
  }

  async function handleChargeShare(personIdx: number, amountCop: number): Promise<void> {
    if (amountCop <= 0 || submitting) return;
    const cappedAmount = Math.min(amountCop, remainingCop);
    if (cappedAmount <= 0) {
      setErrorMsg('No queda saldo pendiente por cobrar en esta cuenta.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    const bucket = personTotals.totals[personIdx];
    const payerLabel = bucket
      ? `Persona ${personIdx + 1}: ${bucket.itemNames.join(', ')}`
      : `Persona ${personIdx + 1}`;
    try {
      const isFinalPayment = cappedAmount === remainingCop;
      const receipt = await api.paySession({
        sessionId,
        payments: [
          {
            method: chargeMethod,
            amount_cop: cappedAmount,
            ...(chargeMethod === 'EFECTIVO'
              ? { cash_received_cop: cappedAmount }
              : {}),
            ...(chargeMethod === 'PAGO_DIGITAL' && chargeChannel
              ? { payment_channel: chargeChannel }
              : {}),
            payer_label: payerLabel,
          },
        ],
        idempotencyKey: generateIdempotencyKey(),
        closeSession: isFinalPayment,
      });

      setPaidPersons((prev) => new Set(prev).add(personIdx));
      setChargingPersonIdx(null);
      onPartialPaymentRecorded(receipt);

      if (receipt.remaining_cop === 0) {
        onClose();
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo registrar el abono.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  const equalShareCop =
    peopleCount > 0 ? Math.ceil(remainingCop / peopleCount) : remainingCop;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/25 backdrop-blur-md p-3 sm:items-center sm:p-5">
      <div className="pos-card animate-sheet max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl p-5">
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-[#E5E7EB] pb-3.5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              Calculadora de Caja · {tableLabel}
            </p>
            <h3 className="text-lg font-bold text-[#111827]">
              Dividir cuenta por persona
            </h3>
            <p className="text-xs font-medium text-[#6B7280] tabular-nums">
              Total cuenta: {formatCop(totalItemsCop)} · Saldo pendiente:{' '}
              <strong className="text-[#111827]">{formatCop(remainingCop)}</strong>
            </p>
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
          {/* Modo de división */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-1">
            <button
              type="button"
              onClick={() => setSplitMode('BY_ITEMS')}
              className={`min-h-11 rounded-lg text-xs font-bold transition sm:text-sm ${
                splitMode === 'BY_ITEMS'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Por productos (cada quien lo suyo)
            </button>
            <button
              type="button"
              onClick={() => setSplitMode('EQUAL')}
              className={`min-h-11 rounded-lg text-xs font-bold transition sm:text-sm ${
                splitMode === 'EQUAL'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Partes iguales
            </button>
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C]">
              {errorMsg}
            </div>
          )}

          {splitMode === 'EQUAL' ? (
            <div className="space-y-4 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-4">
              <div className="space-y-2">
                <p className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                  ¿Entre cuántas personas se divide?
                </p>
                <div className="flex flex-wrap gap-2">
                  {[2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setPeopleCount(n)}
                      className={`min-h-12 min-w-12 rounded-xl border text-base font-bold tabular-nums transition ${
                        peopleCount === n
                          ? 'border-[#111827] bg-[#111827] text-white'
                          : 'border-[#E5E7EB] bg-white text-[#111827] hover:border-[#111827]/40'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-[#1B7A56]/30 bg-[#ECF8F2] p-4 text-center">
                <p className="text-xs font-bold uppercase text-[#1B7A56]">
                  Cada persona paga ({peopleCount} personas)
                </p>
                <p className="mt-1 text-3xl font-extrabold text-[#111827] tabular-nums">
                  {formatCop(equalShareCop)}
                </p>
              </div>
            </div>
          ) : (
            <>
              {/* Selector de persona activa */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                    1. Elige una persona y toca los productos que va a pagar
                  </p>
                  {Object.keys(assignments).length > 0 && (
                    <button
                      type="button"
                      onClick={() => setAssignments({})}
                      className="text-xs font-semibold text-[#B91C1C] underline"
                    >
                      Reiniciar
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {Array.from({ length: peopleCount }, (_, idx) => {
                    const active = activePersonIdx === idx;
                    const bucket = personTotals.totals[idx]!;
                    const isPaid = paidPersons.has(idx);
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setActivePersonIdx(idx)}
                        className={`inline-flex min-h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-bold tabular-nums transition ${
                          active
                            ? 'border-[#111827] bg-[#111827] text-white'
                            : isPaid
                              ? 'border-[#1B7A56]/30 bg-[#ECF8F2] text-[#1B7A56]'
                              : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#111827] hover:border-[#111827]/40'
                        }`}
                      >
                        {isPaid && <IconCheck width={13} height={13} />}
                        <span>Persona {idx + 1}</span>
                        <span className={active ? 'text-white/80' : 'text-[#6B7280]'}>
                          ({formatCop(bucket.subtotalCop)})
                        </span>
                      </button>
                    );
                  })}

                  {peopleCount < 10 && (
                    <button
                      type="button"
                      onClick={handleAddPerson}
                      className="inline-flex min-h-11 items-center gap-1 rounded-xl border border-dashed border-[#E5E7EB] bg-white px-3 text-xs font-bold text-[#6B7280] hover:border-[#111827] hover:text-[#111827]"
                    >
                      <IconPlus width={13} height={13} />
                      <span>Persona</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Lista de productos asignables */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-[#6B7280]">
                  <span>
                    2. Toca los ítems para <strong>Persona {activePersonIdx + 1}</strong>
                  </span>
                  <span className="tabular-nums">
                    Sin asignar: {personTotals.unassignedCount} (
                    {formatCop(personTotals.unassignedCop)})
                  </span>
                </div>

                <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
                  {units.map((unit) => {
                    const owner = assignments[unit.unitKey];
                    const belongsToActive = owner === activePersonIdx;
                    const belongsToOther = owner !== undefined && !belongsToActive;

                    return (
                      <button
                        key={unit.unitKey}
                        type="button"
                        onClick={() => handleToggleUnit(unit.unitKey)}
                        className={`flex min-h-12 w-full items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-left transition ${
                          belongsToActive
                            ? 'border-[#1B7A56] bg-[#ECF8F2] text-[#111827]'
                            : belongsToOther
                              ? 'border-[#E5E7EB] bg-white text-[#6B7280]'
                              : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#111827] hover:border-[#111827]/40'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-bold">{unit.name}</p>
                          {owner !== undefined && (
                            <span
                              className={`text-[11px] font-bold ${
                                belongsToActive ? 'text-[#1B7A56]' : 'text-[#A85605]'
                              }`}
                            >
                              Asignado a Persona {owner + 1}
                            </span>
                          )}
                        </div>
                        <span className="shrink-0 text-sm font-bold tabular-nums">
                          {formatCop(unit.unitPriceCop)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Resumen por persona con opción de registrar abono directo */}
              <div className="space-y-2 border-t border-[#E5E7EB] pt-3.5">
                <p className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                  Resumen por persona
                </p>
                <div className="space-y-2">
                  {personTotals.totals.map((bucket, idx) => {
                    if (bucket.itemsCount === 0) return null;
                    const isPaid = paidPersons.has(idx);
                    const isCharging = chargingPersonIdx === idx;
                    return (
                      <div
                        key={idx}
                        className="space-y-2 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-bold text-[#111827]">
                              Persona {idx + 1} · {bucket.itemsCount} ítem(s)
                            </p>
                            <p className="text-xs font-medium text-[#6B7280]">
                              {bucket.itemNames.join(', ')}
                            </p>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className="text-lg font-extrabold text-[#111827] tabular-nums">
                              {formatCop(bucket.subtotalCop)}
                            </span>
                            {isPaid ? (
                              <span className="inline-flex items-center gap-1 rounded-lg bg-[#ECF8F2] px-2.5 py-1 text-xs font-bold text-[#1B7A56]">
                                <IconCheck width={13} height={13} />
                                <span>Pagado</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() =>
                                  setChargingPersonIdx(isCharging ? null : idx)
                                }
                                className="min-h-10 rounded-xl bg-[#111827] px-3 text-xs font-bold text-white hover:bg-[#1F2937]"
                              >
                                {isCharging ? 'Cancelar' : 'Cobrar parte'}
                              </button>
                            )}
                          </div>
                        </div>

                        {isCharging && !isPaid && (
                          <div className="space-y-2 border-t border-[#E5E7EB] pt-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap gap-1.5">
                                {PAYMENT_METHODS.map((m) => (
                                  <button
                                    key={m}
                                    type="button"
                                    onClick={() => setChargeMethod(m)}
                                    className={`min-h-9 rounded-lg border px-2.5 text-xs font-bold ${
                                      chargeMethod === m
                                        ? 'border-[#1B7A56] bg-[#1B7A56] text-white'
                                        : 'border-[#E5E7EB] bg-white text-[#111827]'
                                    }`}
                                  >
                                    {METHOD_LABELS[m]}
                                  </button>
                                ))}
                              </div>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() =>
                                  void handleChargeShare(idx, bucket.subtotalCop)
                                }
                                className="min-h-10 rounded-xl bg-[#C83E2B] px-4 text-xs font-bold text-white hover:bg-[#B03221] disabled:opacity-50"
                              >
                                {submitting
                                  ? 'Registrando...'
                                  : `Registrar ${formatCop(Math.min(bucket.subtotalCop, remainingCop))}`}
                              </button>
                            </div>

                            {chargeMethod === 'PAGO_DIGITAL' && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-bold uppercase text-[#6B7280]">
                                  Canal:
                                </span>
                                {DIGITAL_PAYMENT_CHANNELS.map((ch) => {
                                  const active = chargeChannel === ch;
                                  return (
                                    <button
                                      key={ch}
                                      type="button"
                                      onClick={() =>
                                        setChargeChannel(active ? '' : ch)
                                      }
                                      className={`rounded-lg border px-2 py-0.5 text-xs font-bold ${
                                        active
                                          ? 'border-[#111827] bg-[#111827] text-white'
                                          : 'border-[#E5E7EB] bg-white text-[#6B7280]'
                                      }`}
                                    >
                                      {ch}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          <div className="flex justify-end border-t border-[#E5E7EB] pt-3">
            <button
              type="button"
              onClick={onClose}
              className="min-h-12 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-5 text-sm font-bold text-[#111827] hover:bg-[#E5E7EB]"
            >
              Cerrar calculadora
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
