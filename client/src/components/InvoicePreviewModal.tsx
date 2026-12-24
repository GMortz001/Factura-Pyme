import { useEffect, useMemo, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { useBackHandler } from '../hooks/useBackHandler';
import type { OrderItemDetail, PaymentRecord } from '../types';
import {
  formatColombiaTime,
  formatCop,
  formatPaymentMethodLabel,
} from '../utils/format';
import { printTicket } from '../utils/printTicket';
import { IconReceipt, IconX } from './Icons';

interface InvoicePreviewModalProps {
  sessionId: number;
  ticketNumber?: number | null;
  tableLabel: string;
  openedAt: string;
  closedAt?: string | null;
  items: readonly OrderItemDetail[];
  payments?: readonly PaymentRecord[];
  initialServiceTipCop?: number;
  isPaid?: boolean;
  autoPrint?: boolean;
  isConfirming?: boolean;
  errorMessage?: string | null;
  onConfirmPayment?: () => Promise<void>;
  onPrintComplete?: () => void;
  onClose: () => void;
}

type PreviewTipMode = 'NONE' | 'FIXED_5000';
const FIXED_PREVIEW_TIP_COP = 5000;

function formatConsecutiveNumber(ticketNumber: number | null | undefined): string | null {
  if (typeof ticketNumber !== 'number' || !Number.isInteger(ticketNumber) || ticketNumber <= 0) {
    return null;
  }
  return String(ticketNumber).padStart(4, '0');
}

export function InvoicePreviewModal({
  sessionId,
  ticketNumber,
  tableLabel,
  openedAt,
  closedAt,
  items,
  payments = [],
  initialServiceTipCop = 0,
  isPaid = false,
  autoPrint = false,
  isConfirming = false,
  errorMessage,
  onConfirmPayment,
  onPrintComplete,
  onClose,
}: InvoicePreviewModalProps) {
  const [tipMode, setTipMode] = useState<PreviewTipMode>('NONE');
  const [printNotice, setPrintNotice] = useState<string | null>(() =>
    Capacitor.isNativePlatform()
      ? 'La impresión directa no está disponible en esta versión de la app. El ticket queda disponible en pantalla y el cobro no se afecta.'
      : null
  );
  const onPrintCompleteRef = useRef(onPrintComplete);
  const printStartedRef = useRef(false);

  const nativePlatform = Capacitor.isNativePlatform();
  const browserAutoPrint = autoPrint && !nativePlatform;

  useBackHandler(!browserAutoPrint && !isConfirming, onClose);

  useEffect(() => {
    onPrintCompleteRef.current = onPrintComplete;
  }, [onPrintComplete]);

  const activeItems = useMemo(
    () => items.filter((item) => item.prep_status !== 'CANCELLED'),
    [items]
  );

  const itemsSubtotalCop = useMemo(
    () => activeItems.reduce((sum, item) => sum + item.subtotal_cop, 0),
    [activeItems]
  );

  const serviceTipCop = useMemo(() => {
    if (isPaid) return initialServiceTipCop;
    if (tipMode === 'FIXED_5000') return FIXED_PREVIEW_TIP_COP;
    return initialServiceTipCop;
  }, [isPaid, initialServiceTipCop, tipMode]);

  const grandTotalCop = itemsSubtotalCop + serviceTipCop;

  const paymentSummary = useMemo(() => {
    const totalPaidCop = payments.reduce((sum, p) => sum + p.amount_cop, 0);
    const totalChangeCop = payments.reduce((sum, p) => sum + p.change_cop, 0);
    const hasSplitPayers = payments.some(
      (p) => typeof p.payer_label === 'string' && p.payer_label.trim().length > 0
    );
    const distinctMethods = new Set(payments.map((p) => p.method));
    const isMixed = distinctMethods.size > 1;
    const remainingCop = Math.max(0, grandTotalCop - totalPaidCop);
    return {
      totalPaidCop,
      totalChangeCop,
      hasSplitPayers,
      isMixed,
      remainingCop,
    };
  }, [payments, grandTotalCop]);

  const formattedDate = new Intl.DateTimeFormat('es-CO', {
    dateStyle: 'medium',
    timeZone: 'America/Bogota',
  }).format(new Date(closedAt ?? openedAt));

  const formattedTicketCode = formatConsecutiveNumber(ticketNumber);
  const ticketOrder = useMemo(
    () => ({
      sessionId,
      ticketNumber,
      tableLabel,
      openedAt,
      closedAt,
      items: activeItems,
      payments,
      serviceTipCop,
      totalCop: grandTotalCop,
    }),
    [
      activeItems,
      closedAt,
      grandTotalCop,
      openedAt,
      payments,
      sessionId,
      tableLabel,
      ticketNumber,
      serviceTipCop,
    ]
  );

  useEffect(() => {
    if (!autoPrint || printStartedRef.current) return;
    printStartedRef.current = true;
    if (nativePlatform) return;

    const printFrame = window.requestAnimationFrame(() => {
      try {
        printTicket(ticketOrder);
        onPrintCompleteRef.current?.();
      } catch (err) {
        setPrintNotice(
          err instanceof Error
            ? `No se pudo abrir la impresión: ${err.message}`
            : 'No se pudo abrir la impresión del ticket.'
        );
      }
    });

    return () => window.cancelAnimationFrame(printFrame);
  }, [autoPrint, nativePlatform, ticketOrder]);

  function handlePrintTicket(): void {
    try {
      if (!printTicket(ticketOrder)) {
        setPrintNotice(
          'La impresión directa no está disponible en esta versión de la app. El ticket queda disponible en pantalla y el cobro no se afecta.'
        );
      }
    } catch (err) {
      setPrintNotice(
        err instanceof Error
          ? `No se pudo abrir la impresión: ${err.message}`
          : 'No se pudo abrir la impresión del ticket.'
      );
    }
  }

  return (
    <div
      onClick={(e) => {
        if (
          e.target === e.currentTarget &&
          !isConfirming &&
          !browserAutoPrint
        ) {
          onClose();
        }
      }}
      className="invoice-print-backdrop fixed inset-0 z-50 flex items-end justify-center bg-black/25 backdrop-blur-md p-3 sm:items-center sm:p-5"
    >
      <div className="invoice-print-sheet animate-sheet max-h-[92vh] w-full max-w-md overflow-y-auto rounded-xl border border-[#E5E7EB] bg-white p-5 shadow-xl">
        {/* Controles superiores (se ocultan al imprimir) */}
        <div className="no-print mb-4 flex items-center justify-between border-b border-[#E5E7EB] pb-3">
          <div className="flex items-center gap-2">
            <IconReceipt width={18} height={18} className="text-[#C83E2B]" />
            <h3 className="text-base font-bold text-[#111827]">
              {isPaid ? 'Tirilla térmica 80 mm' : 'Precuenta térmica 80 mm'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isConfirming || browserAutoPrint}
            aria-label="Cerrar vista de ticket"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:bg-[#E5E7EB] hover:text-[#111827] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <IconX width={18} height={18} />
          </button>
        </div>

        {/* Selector rápido de vista previa del servicio voluntario (solo en precuenta abierta) */}
        {!isPaid &&
          !browserAutoPrint &&
          !onConfirmPayment &&
          initialServiceTipCop === 0 && (
          <div className="no-print mb-4 space-y-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
              Mostrar propina voluntaria en precuenta:
            </p>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setTipMode('NONE')}
                className={`min-h-10 rounded-lg border text-xs font-bold transition ${
                  tipMode === 'NONE'
                    ? 'border-[#111827] bg-[#111827] text-white'
                    : 'border-[#E5E7EB] bg-white text-[#6B7280]'
                }`}
              >
                Sin propina
              </button>
              <button
                type="button"
                onClick={() => setTipMode('FIXED_5000')}
                className={`min-h-10 rounded-lg border text-xs font-bold tabular-nums transition ${
                  tipMode === 'FIXED_5000'
                    ? 'border-[#1E7E5A] bg-[#1E7E5A] text-white'
                    : 'border-[#E5E7EB] bg-white text-[#6B7280]'
                }`}
              >
                + Propina {formatCop(FIXED_PREVIEW_TIP_COP)}
              </button>
            </div>
          </div>
        )}

        {/* Cuerpo imprimible estilo tirilla POS 80mm */}
        <div className="invoice-thermal-body space-y-3 rounded-xl border border-[#E5E7EB] bg-white p-4 text-[#111827]">
          <div className="border-b border-dashed border-[#E5E7EB] pb-3 text-center">
            <p className="text-lg font-extrabold tracking-tight text-[#111827]">
              BUONA PIZZA
            </p>
            <p className="text-xs font-bold text-[#111827] tabular-nums">
              NIT 66852083-7
            </p>
            <p className="mt-0.5 text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
              Ticket de control interno
            </p>
            <p className="mt-1.5 text-sm font-extrabold text-[#111827] tabular-nums">
              {formattedTicketCode
                ? `Consecutivo N.° ${formattedTicketCode}`
                : `Precuenta · Cuenta #${sessionId}`}
            </p>
            <p className="mt-0.5 text-xs font-semibold text-[#6B7280] tabular-nums">
              {tableLabel} · {formattedDate} · {formatColombiaTime(closedAt ?? openedAt)}
            </p>
          </div>

          <div className="space-y-2 border-b border-dashed border-[#E5E7EB] pb-3">
            <div className="flex justify-between text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
              <span>Detalle</span>
              <span>Valor</span>
            </div>

            {activeItems.map((item) => (
              <div key={item.id} className="flex items-start justify-between gap-2 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold leading-snug text-[#111827]">
                    <span className="mr-1 font-bold tabular-nums">{item.quantity}x</span>
                    {item.product_name_snapshot}
                  </p>
                  {item.quantity > 1 && (
                    <p className="text-[11px] text-[#6B7280] tabular-nums">
                      ({formatCop(item.unit_price_cop)} c/u)
                    </p>
                  )}
                </div>
                <span className="shrink-0 font-bold tabular-nums">
                  {formatCop(item.subtotal_cop)}
                </span>
              </div>
            ))}
          </div>

          <div className="space-y-1.5 text-sm">
            <div className="flex justify-between font-semibold text-[#6B7280]">
              <span>Subtotal consumo</span>
              <span className="tabular-nums">{formatCop(itemsSubtotalCop)}</span>
            </div>

            {serviceTipCop > 0 && (
              <div className="flex justify-between font-semibold text-[#1E7E5A]">
                <span>Propina voluntaria</span>
                <span className="tabular-nums">{formatCop(serviceTipCop)}</span>
              </div>
            )}

            <div className="flex justify-between border-t border-[#E5E7EB] pt-2 text-lg font-extrabold text-[#111827]">
              <span>TOTAL A PAGAR</span>
              <span className="tabular-nums">{formatCop(grandTotalCop)}</span>
            </div>
          </div>

          {/* Desglose de pagos y devuelta */}
          {payments.length > 0 && (
            <div className="space-y-2 border-t border-dashed border-[#E5E7EB] pt-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold uppercase tracking-wider text-[#6B7280]">
                  {paymentSummary.hasSplitPayers
                    ? 'Cuenta dividida · Pagos'
                    : paymentSummary.isMixed
                      ? 'Pago mixto · Detalle'
                      : 'Forma de pago'}
                </span>
                <span className="font-semibold text-[#6B7280] tabular-nums">
                  {payments.length} registro(s)
                </span>
              </div>

              <div className="space-y-1.5">
                {payments.map((pay) => (
                  <div
                    key={pay.id}
                    className="rounded-lg bg-[#F3F4F6] px-2.5 py-2 text-[#111827]"
                  >
                    {pay.payer_label && (
                      <p className="mb-0.5 text-[11px] font-bold text-[#111827]">
                        {pay.payer_label}
                      </p>
                    )}
                    <div className="flex items-center justify-between font-semibold">
                      <span>{formatPaymentMethodLabel(pay.method, pay.payment_channel)}</span>
                      <span className="font-bold tabular-nums">
                        {formatCop(pay.amount_cop)}
                      </span>
                    </div>
                    {pay.method === 'EFECTIVO' &&
                      (pay.cash_received_cop > pay.amount_cop || pay.change_cop > 0) && (
                        <div className="mt-0.5 flex items-center justify-between text-[11px] text-[#6B7280] tabular-nums">
                          <span>Recibido: {formatCop(pay.cash_received_cop)}</span>
                          <span className="font-bold text-[#1E7E5A]">
                            Devuelta: {formatCop(pay.change_cop)}
                          </span>
                        </div>
                      )}
                  </div>
                ))}
              </div>

              <div className="space-y-0.5 border-t border-[#E5E7EB] pt-1.5 text-xs">
                <div className="flex justify-between font-bold text-[#111827]">
                  <span>Total pagado</span>
                  <span className="tabular-nums">
                    {formatCop(paymentSummary.totalPaidCop)}
                  </span>
                </div>
                {paymentSummary.totalChangeCop > 0 && (
                  <div className="flex justify-between font-bold text-[#1E7E5A]">
                    <span>Total devuelta</span>
                    <span className="tabular-nums">
                      {formatCop(paymentSummary.totalChangeCop)}
                    </span>
                  </div>
                )}
                {paymentSummary.remainingCop > 0 && (
                  <div className="flex justify-between font-bold text-[#B91C1C]">
                    <span>Saldo pendiente</span>
                    <span className="tabular-nums">
                      {formatCop(paymentSummary.remainingCop)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Aviso legal obligatorio en Colombia (Ley 1935 de 2018) */}
          <p className="border-t border-dashed border-[#E5E7EB] pt-3 text-[11px] leading-relaxed text-[#6B7280]">
            <strong>Aviso legal (Ley 1935 de 2018 - Colombia):</strong> Este establecimiento
            sugiere una propina voluntaria de $ 5.000 COP, la cual puede ser aceptada o
            rechazada libremente por el cliente.
          </p>
        </div>

        {errorMessage && (
          <div className="no-print mt-3 rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C]">
            {errorMessage}
          </div>
        )}
        {printNotice && (
          <div
            role="status"
            className="no-print mt-3 rounded-xl border border-[#D1D5DB] bg-[#F3F4F6] p-3 text-xs font-semibold text-[#4B5563]"
          >
            {printNotice}
          </div>
        )}

        {/* Botones inferiores enfocados en impresión térmica 80mm */}
        {!browserAutoPrint && (
          <div className="no-print mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={isConfirming}
              className="min-h-12 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-4 text-sm font-semibold text-[#6B7280] hover:bg-[#E5E7EB] hover:text-[#111827] disabled:cursor-not-allowed disabled:opacity-50"
            >
              Cerrar
            </button>
            {onConfirmPayment ? (
              <button
                type="button"
                onClick={() => void onConfirmPayment()}
                disabled={isConfirming}
                className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#C83E2B] px-5 text-sm font-bold text-white transition hover:bg-[#B03221] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <IconReceipt width={16} height={16} />
                <span>
                  {isConfirming
                    ? 'Registrando pago...'
                    : 'Confirmar pago e imprimir'}
                </span>
              </button>
            ) : !nativePlatform ? (
              <button
                type="button"
                onClick={handlePrintTicket}
                className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#C83E2B] px-5 text-sm font-bold text-white transition hover:bg-[#B03221]"
              >
                <IconReceipt width={16} height={16} />
                <span>Imprimir tirilla 80mm</span>
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
