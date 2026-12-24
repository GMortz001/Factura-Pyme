import { useMemo, useRef, useState } from 'react';
import { api, generateIdempotencyKey } from '../services/api';
import {
  DIGITAL_PAYMENT_CHANNELS,
  PAYMENT_METHODS,
  type DigitalPaymentChannel,
  type PaySessionResponse,
  type PaymentEntryPayload,
  type PaymentMethod,
  type OrderItemDetail,
  type PaymentRecord,
} from '../types';
import { formatCop, formatCopInput } from '../utils/format';
import { IconPlus } from './Icons';
import { InvoicePreviewModal } from './InvoicePreviewModal';

interface PaymentLineDraft {
  id: string;
  method: PaymentMethod;
  paymentChannel: DigitalPaymentChannel | '';
  amountCopText: string;
}

interface PaymentPanelProps {
  sessionId: number;
  tableLabel: string;
  itemsSubtotalCop: number;
  remainingCop: number;
  ticketNumber?: number | null;
  openedAt: string;
  items: readonly OrderItemDetail[];
  payments: readonly PaymentRecord[];
  serviceTipCop: number;
  onServiceTipChange: (serviceTipCop: number) => void;
  onPaymentCompleted: (receipt: PaySessionResponse) => void;
}

type ServiceTipMode = 'NONE' | 'FIXED_5000';
type PaymentMode = 'EFECTIVO' | 'PAGO_DIGITAL' | 'TARJETA' | 'MIXTO';

const FIXED_TIP_COP = 5000;
const CASH_BILLS: readonly number[] = [20000, 50000, 100000, 150000, 200000];

const METHOD_LABELS: Record<PaymentMethod, string> = {
  EFECTIVO: 'Efectivo',
  PAGO_DIGITAL: 'Pago digital',
  NEQUI: 'Pago digital · Nequi',
  DAVIPLATA: 'Pago digital · Daviplata',
  TARJETA: 'Tarjeta',
  TRANSFERENCIA: 'Pago digital · Transferencia',
};

function parsePositiveInt(text: string): number {
  const digitsOnly = text.replace(/[^\d]/g, '');
  if (digitsOnly.length === 0) return 0;
  const parsed = Number.parseInt(digitsOnly, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}

export function PaymentPanel({
  sessionId,
  tableLabel,
  itemsSubtotalCop: _itemsSubtotalCop,
  remainingCop,
  ticketNumber,
  openedAt,
  items,
  payments,
  serviceTipCop,
  onServiceTipChange,
  onPaymentCompleted,
}: PaymentPanelProps) {
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('EFECTIVO');
  const [digitalChannel, setDigitalChannel] = useState<DigitalPaymentChannel | ''>('Nequi');
  const [singleCashReceivedText, setSingleCashReceivedText] = useState(() =>
    String(remainingCop)
  );
  const [mixedLines, setMixedLines] = useState<PaymentLineDraft[]>(() => [
    {
      id: 'mix-1',
      method: 'EFECTIVO',
      paymentChannel: '',
      amountCopText: '',
    },
    {
      id: 'mix-2',
      method: 'PAGO_DIGITAL',
      paymentChannel: 'Nequi',
      amountCopText: '',
    },
  ]);
  const [checkoutKey, setCheckoutKey] = useState(() => generateIdempotencyKey());
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [ticketPreviewOpen, setTicketPreviewOpen] = useState(false);
  const [paymentReceipt, setPaymentReceipt] = useState<PaySessionResponse | null>(
    null
  );
  const submittingRef = useRef(false);

  function rotateKey(): void {
    setCheckoutKey(generateIdempotencyKey());
  }

  const effectiveTotalCop = remainingCop + serviceTipCop;

  function handleSelectTipMode(nextMode: ServiceTipMode): void {
    rotateKey();
    setErrorMsg(null);
    const nextTip = nextMode === 'FIXED_5000' ? FIXED_TIP_COP : 0;
    onServiceTipChange(nextTip);
    setSingleCashReceivedText(String(remainingCop + nextTip));
  }

  function handleSelectPaymentMode(mode: PaymentMode): void {
    rotateKey();
    setErrorMsg(null);
    setPaymentMode(mode);
    if (mode === 'EFECTIVO') {
      setSingleCashReceivedText(String(effectiveTotalCop));
    }
  }

  const singleCashReceived = useMemo(() => {
    if (singleCashReceivedText.trim().length === 0) return effectiveTotalCop;
    return parsePositiveInt(singleCashReceivedText);
  }, [singleCashReceivedText, effectiveTotalCop]);

  const singleCashValid =
    paymentMode !== 'EFECTIVO' || singleCashReceived >= effectiveTotalCop;
  const singleCashChange =
    paymentMode === 'EFECTIVO'
      ? Math.max(0, singleCashReceived - effectiveTotalCop)
      : 0;

  const mixedComputed = useMemo(() => {
    let nonCashSum = 0;
    let cashSum = 0;
    let hasZeroLine = false;

    for (const line of mixedLines) {
      const val = parsePositiveInt(line.amountCopText);
      if (val <= 0) hasZeroLine = true;
      if (line.method === 'EFECTIVO') {
        cashSum += val;
      } else {
        nonCashSum += val;
      }
    }

    const assignedSum = nonCashSum + cashSum;
    const nonCashOverflow = Math.max(0, nonCashSum - effectiveTotalCop);
    const missingCop = Math.max(0, effectiveTotalCop - assignedSum);
    const cashNeeded = Math.max(0, effectiveTotalCop - nonCashSum);
    const totalChange =
      nonCashOverflow === 0 && cashSum > cashNeeded ? cashSum - cashNeeded : 0;

    return {
      assignedSum,
      nonCashOverflow,
      missingCop,
      totalChange,
      hasZeroLine,
      isExactMatch:
        effectiveTotalCop > 0 &&
        nonCashOverflow === 0 &&
        missingCop === 0 &&
        !hasZeroLine,
    };
  }, [mixedLines, effectiveTotalCop]);

  function handleMixedChangeMethod(id: string, method: PaymentMethod): void {
    rotateKey();
    setErrorMsg(null);
    setMixedLines((prev) =>
      prev.map((line) =>
        line.id === id
          ? {
              ...line,
              method,
              paymentChannel:
                method === 'PAGO_DIGITAL'
                  ? line.paymentChannel || 'Nequi'
                  : '',
            }
          : line
      )
    );
  }

  function handleMixedChangeChannel(
    id: string,
    channel: DigitalPaymentChannel
  ): void {
    rotateKey();
    setErrorMsg(null);
    setMixedLines((prev) =>
      prev.map((line) =>
        line.id === id
          ? {
              ...line,
              paymentChannel: line.paymentChannel === channel ? '' : channel,
            }
          : line
      )
    );
  }

  function handleMixedChangeAmount(id: string, raw: string): void {
    rotateKey();
    setErrorMsg(null);
    const digits = raw.replace(/[^\d]/g, '');
    setMixedLines((prev) =>
      prev.map((line) =>
        line.id === id ? { ...line, amountCopText: digits } : line
      )
    );
  }

  function handleMixedFillRemaining(id: string): void {
    rotateKey();
    const othersSum = mixedLines
      .filter((l) => l.id !== id)
      .reduce((acc, l) => acc + parsePositiveInt(l.amountCopText), 0);
    const target = Math.max(0, effectiveTotalCop - othersSum);

    setMixedLines((prev) =>
      prev.map((l) =>
        l.id === id ? { ...l, amountCopText: String(target) } : l
      )
    );
  }

  function handleAddMixedLine(): void {
    rotateKey();
    const missing = mixedComputed.missingCop;
    const used = new Set(mixedLines.map((l) => l.method));
    const nextMethod = PAYMENT_METHODS.find((m) => !used.has(m)) ?? 'PAGO_DIGITAL';
    setMixedLines((prev) => [
      ...prev,
      {
        id: `mix-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        method: nextMethod,
        paymentChannel: nextMethod === 'PAGO_DIGITAL' ? 'Transferencia' : '',
        amountCopText: missing > 0 ? String(missing) : '',
      },
    ]);
  }

  function handleRemoveMixedLine(id: string): void {
    if (mixedLines.length <= 2) return;
    rotateKey();
    setMixedLines((prev) => prev.filter((l) => l.id !== id));
  }

  const canConfirm =
    effectiveTotalCop > 0 &&
    (paymentMode === 'MIXTO' ? mixedComputed.isExactMatch : singleCashValid);

  async function handleConfirmPayment(): Promise<void> {
    if (!canConfirm || submitting || submittingRef.current) return;

    submittingRef.current = true;
    setSubmitting(true);
    setErrorMsg(null);

    let payloadEntries: PaymentEntryPayload[];
    if (paymentMode === 'MIXTO') {
      let remainingForCash = effectiveTotalCop;
      const nonCashPayloads: PaymentEntryPayload[] = [];
      const cashLines: number[] = [];

      for (const line of mixedLines) {
        const val = parsePositiveInt(line.amountCopText);
        if (val <= 0) continue;
        if (line.method === 'EFECTIVO') {
          cashLines.push(val);
        } else {
          remainingForCash = Math.max(0, remainingForCash - val);
          nonCashPayloads.push({
            method: line.method,
            amount_cop: val,
            ...(line.method === 'PAGO_DIGITAL' && line.paymentChannel
              ? { payment_channel: line.paymentChannel }
              : {}),
          });
        }
      }

      payloadEntries = [...nonCashPayloads];
      for (const cashEntered of cashLines) {
        if (remainingForCash <= 0) break;
        const applied = Math.min(cashEntered, remainingForCash);
        remainingForCash -= applied;
        payloadEntries.push({
          method: 'EFECTIVO',
          amount_cop: applied,
          cash_received_cop: cashEntered,
        });
      }
    } else if (paymentMode === 'EFECTIVO') {
      payloadEntries = [
        {
          method: 'EFECTIVO',
          amount_cop: effectiveTotalCop,
          cash_received_cop: singleCashReceived,
        },
      ];
    } else {
      payloadEntries = [
        {
          method: paymentMode,
          amount_cop: effectiveTotalCop,
          ...(paymentMode === 'PAGO_DIGITAL' && digitalChannel
            ? { payment_channel: digitalChannel }
            : {}),
        },
      ];
    }

    try {
      const receipt = await api.paySession({
        sessionId,
        payments: payloadEntries,
        idempotencyKey: checkoutKey,
        closeSession: true,
        ...(serviceTipCop > 0 ? { serviceTipCop } : {}),
      });
      setPaymentReceipt(receipt);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Error registrando el pago.'
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div className="pos-card space-y-4 rounded-2xl p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-3">
        <div>
          <h3 className="text-base font-bold text-[#111827]">
            Cobro · {tableLabel}
          </h3>
          <p className="text-xs font-medium text-[#6B7280]">
            Efectivo predeterminado, Pago digital (Nequi / Llave / Transferencia), Tarjeta o Mixto
          </p>
        </div>

        <div className="text-right">
          <span className="block text-xs font-semibold uppercase text-[#6B7280]">
            Total a cobrar
          </span>
          <span className="text-2xl font-bold text-[#111827] tabular-nums">
            {formatCop(effectiveTotalCop)}
          </span>
          {serviceTipCop > 0 && (
            <span className="block text-xs font-semibold text-[#1B7A56] tabular-nums">
              Incluye servicio {formatCop(serviceTipCop)}
            </span>
          )}
        </div>
      </div>

      {remainingCop <= 0 ? (
        <p className="rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-4 text-center text-sm font-semibold text-[#6B7280]">
          Esta cuenta no tiene saldo pendiente por cobrar.
        </p>
      ) : (
        <>
          {/* Propina voluntaria única de $5.000 COP (sin 10%) */}
          <div className="space-y-2.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#111827]">
                  Servicio voluntario (Opcional · Ley 1935/2018)
                </p>
                <p className="text-[11px] font-medium text-[#6B7280]">
                  Pregunta al cliente si desea incluir propina voluntaria de $ 5.000 COP.
                </p>
              </div>
              {serviceTipCop > 0 && (
                <span className="rounded-lg bg-[#ECF8F2] px-2.5 py-1 text-xs font-bold text-[#1B7A56] tabular-nums">
                  +{formatCop(serviceTipCop)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleSelectTipMode('NONE')}
                className={`min-h-12 rounded-xl border px-3 text-xs font-bold transition sm:text-sm ${
                  serviceTipCop === 0
                    ? 'border-[#111827] bg-[#111827] text-white'
                    : 'border-[#E5E7EB] bg-white text-[#6B7280] hover:border-[#111827]/40'
                }`}
              >
                Sin servicio
              </button>
              <button
                type="button"
                onClick={() => handleSelectTipMode('FIXED_5000')}
                className={`min-h-12 rounded-xl border px-3 text-xs font-bold tabular-nums transition sm:text-sm ${
                  serviceTipCop === FIXED_TIP_COP
                    ? 'border-[#1B7A56] bg-[#1B7A56] text-white'
                    : 'border-[#E5E7EB] bg-white text-[#111827] hover:border-[#1B7A56]'
                }`}
              >
                Propina {formatCop(FIXED_TIP_COP)}
              </button>
            </div>
          </div>

          {/* Selector principal de método de pago unificado */}
          <div className="space-y-2">
            <p className="px-1 text-xs font-bold uppercase tracking-wider text-[#6B7280]">
              Medio de pago
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(
                [
                  { id: 'EFECTIVO', label: 'Efectivo' },
                  { id: 'PAGO_DIGITAL', label: 'Pago digital' },
                  { id: 'TARJETA', label: 'Tarjeta' },
                  { id: 'MIXTO', label: 'Mixto' },
                ] as const
              ).map((opt) => {
                const active = paymentMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleSelectPaymentMode(opt.id)}
                    className={`min-h-12 rounded-xl border px-3 text-xs font-bold transition sm:text-sm ${
                      active
                        ? 'border-[#111827] bg-[#111827] text-white'
                        : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#111827] hover:border-[#111827]/40 hover:bg-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Modo EFECTIVO (predeterminado) */}
          {paymentMode === 'EFECTIVO' && (
            <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-4">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#6B7280]">
                  Efectivo recibido (COP)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={formatCopInput(singleCashReceivedText)}
                  onChange={(e) => {
                    rotateKey();
                    setErrorMsg(null);
                    setSingleCashReceivedText(e.target.value.replace(/[^\d]/g, ''));
                  }}
                  placeholder={formatCopInput(String(effectiveTotalCop))}
                  className={`min-h-12 w-full rounded-xl border bg-white px-3.5 text-xl font-bold text-[#111827] tabular-nums focus:outline-none ${
                    singleCashValid
                      ? 'border-[#E5E7EB] focus:border-[#1B7A56]'
                      : 'border-[#B91C1C]'
                  }`}
                />
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setSingleCashReceivedText(String(effectiveTotalCop))}
                  className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#111827] tabular-nums hover:border-[#111827]/40"
                >
                  Exacto ({formatCop(effectiveTotalCop)})
                </button>
                {CASH_BILLS.filter((b) => b >= effectiveTotalCop).map((bill) => (
                  <button
                    key={bill}
                    type="button"
                    onClick={() => setSingleCashReceivedText(String(bill))}
                    className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 text-xs font-semibold text-[#1B7A56] tabular-nums hover:border-[#1B7A56]"
                  >
                    {formatCop(bill)}
                  </button>
                ))}
              </div>

              {!singleCashValid && (
                <p className="text-xs font-semibold text-[#B91C1C]">
                  El efectivo recibido es menor al total a cobrar ({formatCop(effectiveTotalCop)}).
                </p>
              )}

              {singleCashChange > 0 && (
                <div className="flex items-center justify-between rounded-xl border border-[#1B7A56]/25 bg-[#ECF8F2] px-4 py-3">
                  <span className="text-sm font-bold uppercase text-[#1B7A56]">
                    Devuelta a entregar
                  </span>
                  <span className="text-3xl font-bold text-[#1B7A56] tabular-nums">
                    {formatCop(singleCashChange)}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Modo PAGO_DIGITAL con canal opcional */}
          {paymentMode === 'PAGO_DIGITAL' && (
            <div className="space-y-3 rounded-xl border border-[#1B7A56]/25 bg-[#ECF8F2] p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold uppercase text-[#1B7A56]">
                    Pago completo digital
                    {digitalChannel ? ` · ${digitalChannel}` : ''}
                  </p>
                  <p className="text-xs font-medium text-[#6B7280]">
                    Selecciona el canal opcional y verifica el comprobante del cliente.
                  </p>
                </div>
                <span className="text-xl font-bold text-[#111827] tabular-nums">
                  {formatCop(effectiveTotalCop)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold uppercase text-[#6B7280]">
                  Canal opcional:
                </span>
                {DIGITAL_PAYMENT_CHANNELS.map((ch) => {
                  const active = digitalChannel === ch;
                  return (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => {
                        rotateKey();
                        setDigitalChannel(active ? '' : ch);
                      }}
                      className={`min-h-9 rounded-xl border px-3 text-xs font-bold transition ${
                        active
                          ? 'border-[#111827] bg-[#111827] text-white'
                          : 'border-[#E5E7EB] bg-white text-[#111827] hover:border-[#111827]/40'
                      }`}
                    >
                      {ch}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Modo TARJETA */}
          {paymentMode === 'TARJETA' && (
            <div className="flex items-center justify-between rounded-xl border border-[#1B7A56]/25 bg-[#ECF8F2] p-4">
              <div>
                <p className="text-xs font-bold uppercase text-[#1B7A56]">
                  Pago completo por Tarjeta
                </p>
                <p className="text-xs font-medium text-[#6B7280]">
                  Confirma cuando verifiques el voucher del datáfono.
                </p>
              </div>
              <span className="text-xl font-bold text-[#111827] tabular-nums">
                {formatCop(effectiveTotalCop)}
              </span>
            </div>
          )}

          {/* Modo MIXTO (2 o más medios de pago) */}
          {paymentMode === 'MIXTO' && (
            <div className="space-y-3">
              {mixedLines.map((line, idx) => (
                <div
                  key={line.id}
                  className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase text-[#6B7280]">
                      Pago #{idx + 1}
                    </span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => handleMixedFillRemaining(line.id)}
                        className="text-xs font-semibold text-[#C83E2B] underline"
                      >
                        Cubrir saldo restante
                      </button>
                      {mixedLines.length > 2 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveMixedLine(line.id)}
                          className="text-xs font-semibold text-[#B91C1C]"
                        >
                          Quitar
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    {PAYMENT_METHODS.map((method) => {
                      const active = line.method === method;
                      return (
                        <button
                          key={method}
                          type="button"
                          onClick={() => handleMixedChangeMethod(line.id, method)}
                          className={`min-h-11 rounded-xl border px-2 text-xs font-bold transition ${
                            active
                              ? 'border-[#111827] bg-[#111827] text-white'
                              : 'border-[#E5E7EB] bg-white text-[#111827] hover:border-[#111827]/40'
                          }`}
                        >
                          {METHOD_LABELS[method]}
                        </button>
                      );
                    })}
                  </div>

                  {line.method === 'PAGO_DIGITAL' && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] font-bold uppercase text-[#6B7280]">
                        Canal:
                      </span>
                      {DIGITAL_PAYMENT_CHANNELS.map((ch) => {
                        const active = line.paymentChannel === ch;
                        return (
                          <button
                            key={ch}
                            type="button"
                            onClick={() => handleMixedChangeChannel(line.id, ch)}
                            className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                              active
                                ? 'border-[#111827] bg-[#111827] text-white'
                                : 'border-[#E5E7EB] bg-white text-[#6B7280] hover:text-[#111827]'
                            }`}
                          >
                            {ch}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#6B7280]">
                      Valor en {METHOD_LABELS[line.method]}
                      {line.method === 'PAGO_DIGITAL' && line.paymentChannel
                        ? ` (${line.paymentChannel})`
                        : ''}{' '}
                      (COP)
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={formatCopInput(line.amountCopText)}
                      onChange={(e) =>
                        handleMixedChangeAmount(line.id, e.target.value)
                      }
                      placeholder="Ej: 50.000"
                      className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-white px-3.5 text-lg font-bold text-[#111827] tabular-nums focus:border-[#111827] focus:outline-none"
                    />
                  </div>
                </div>
              ))}

              <button
                type="button"
                onClick={handleAddMixedLine}
                className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#E5E7EB] bg-[#F3F4F6] px-3 text-xs font-semibold text-[#111827] hover:border-[#111827]/40 hover:bg-white"
              >
                <IconPlus width={14} height={14} />
                <span>Agregar tercer medio de pago</span>
              </button>

              <div className="space-y-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-3.5">
                <div className="flex justify-between text-sm font-semibold text-[#6B7280]">
                  <span>Total ingresado</span>
                  <span className="font-bold text-[#111827] tabular-nums">
                    {formatCop(mixedComputed.assignedSum)}
                  </span>
                </div>
                {mixedComputed.missingCop > 0 && (
                  <div className="flex justify-between text-sm font-bold text-[#B91C1C]">
                    <span>Falta por cubrir</span>
                    <span className="tabular-nums">
                      {formatCop(mixedComputed.missingCop)}
                    </span>
                  </div>
                )}
                {mixedComputed.nonCashOverflow > 0 && (
                  <div className="flex justify-between text-sm font-bold text-[#B91C1C]">
                    <span>Exceso en pagos digitales / tarjeta</span>
                    <span className="tabular-nums">
                      +{formatCop(mixedComputed.nonCashOverflow)}
                    </span>
                  </div>
                )}
                {mixedComputed.isExactMatch && mixedComputed.totalChange === 0 && (
                  <div className="flex justify-between text-sm font-bold text-[#1B7A56]">
                    <span>Cuadre</span>
                    <span>Exacto</span>
                  </div>
                )}
                {mixedComputed.totalChange > 0 && (
                  <div className="mt-2 flex items-center justify-between rounded-xl border border-[#1B7A56]/25 bg-[#ECF8F2] px-4 py-3">
                    <span className="text-sm font-bold uppercase text-[#1B7A56]">
                      Devuelta a entregar
                    </span>
                    <span className="text-3xl font-bold text-[#1B7A56] tabular-nums">
                      {formatCop(mixedComputed.totalChange)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C]">
              {errorMsg}
            </div>
          )}

          <button
            type="button"
            disabled={!canConfirm || submitting}
            onClick={() => {
              setErrorMsg(null);
              setTicketPreviewOpen(true);
            }}
            className="min-h-14 w-full rounded-2xl bg-[#C83E2B] px-4 text-base font-bold text-white transition hover:bg-[#B03221] active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF]"
          >
            Pagar ({formatCop(effectiveTotalCop)})
          </button>
        </>
      )}
      {ticketPreviewOpen && (
        <InvoicePreviewModal
          sessionId={sessionId}
          ticketNumber={paymentReceipt?.session.ticket_number ?? ticketNumber}
          tableLabel={tableLabel}
          openedAt={openedAt}
          closedAt={paymentReceipt?.session.closed_at}
          items={items}
          payments={paymentReceipt?.all_session_payments ?? payments}
          initialServiceTipCop={serviceTipCop}
          isPaid={paymentReceipt !== null}
          autoPrint={paymentReceipt !== null}
          isConfirming={submitting}
          errorMessage={errorMsg}
          onConfirmPayment={paymentReceipt ? undefined : handleConfirmPayment}
          onPrintComplete={
            paymentReceipt
              ? () => {
                  setTicketPreviewOpen(false);
                  onPaymentCompleted(paymentReceipt);
                }
              : undefined
          }
          onClose={() => {
            if (!submitting) {
              setTicketPreviewOpen(false);
              if (paymentReceipt) onPaymentCompleted(paymentReceipt);
            }
          }}
        />
      )}
    </div>
  );
}
