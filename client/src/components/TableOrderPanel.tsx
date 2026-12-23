import { useCallback, useEffect, useState } from 'react';
import { api } from '../services/api';
import type {
  LiveTableStatus,
  MenuCategory,
  MenuProduct,
  OrderBatchResponse,
  PizzaConfig,
  PrepStatus,
  SessionDetailResponse,
  TransferTableResponse,
} from '../types';
import { formatColombiaTime, formatCop } from '../utils/format';
import { AddProductsModal } from './AddProductsModal';
import {
  IconAlert,
  IconCheck,
  IconChevronLeft,
  IconPlus,
  IconReceipt,
  IconSwitch,
} from './Icons';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import { TransferTableModal } from './TransferTableModal';

interface TableOrderPanelProps {
  table: LiveTableStatus;
  categories: readonly MenuCategory[];
  products: readonly MenuProduct[];
  pizzaConfig: PizzaConfig | null;
  juiceFlavors: readonly string[];
  micheladaSurchargeCop: number;
  onClose: () => void;
  onOrderSubmitted: () => void;
  onTableTransferred?: (result: TransferTableResponse) => void;
}

const PREP_STATUS_UI: Record<PrepStatus, { label: string; badgeClass: string }> = {
  PENDING: {
    label: 'Pendiente',
    badgeClass: 'border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280]',
  },
  PREPARING: {
    label: 'Preparando',
    badgeClass: 'bg-[#FEF6E7] text-[#A85605]',
  },
  READY: {
    label: 'Listo',
    badgeClass: 'bg-[#1B7A56] text-white',
  },
  DELIVERED: {
    label: 'Entregado',
    badgeClass: 'bg-[#ECF8F2] text-[#1B7A56]',
  },
  CANCELLED: {
    label: 'Anulado',
    badgeClass: 'bg-[#FEF2F2] text-[#B91C1C]',
  },
};

export function TableOrderPanel({
  table,
  categories,
  products,
  pizzaConfig,
  juiceFlavors,
  micheladaSurchargeCop,
  onClose,
  onOrderSubmitted,
  onTableTransferred,
}: TableOrderPanelProps) {
  const [sessionDetail, setSessionDetail] = useState<SessionDetailResponse | null>(null);
  const [showAddProducts, setShowAddProducts] = useState(false);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const loadAccountDetail = useCallback(async (sessionId: number) => {
    try {
      const detail = await api.getSessionDetail(sessionId);
      setSessionDetail(detail);
    } catch {
      // Mantiene el último estado conocido si hay microcorte Wi-Fi
    }
  }, []);

  useEffect(() => {
    const activeSessionId = table.session_id;
    if (!activeSessionId) return;

    let active = true;
    api
      .getSessionDetail(activeSessionId)
      .then((detail) => {
        if (active) setSessionDetail(detail);
      })
      .catch(() => undefined);

    const timer = setInterval(() => {
      void loadAccountDetail(activeSessionId);
    }, 3500);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [table.session_id, loadAccountDetail]);

  async function handleMarkDelivered(itemId: number): Promise<void> {
    try {
      await api.updateKdsItemStatus(itemId, 'DELIVERED');
      if (sessionDetail) {
        await loadAccountDetail(sessionDetail.session.id);
      }
      onOrderSubmitted();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo marcar como entregado.'
      );
    }
  }

  function handleOrderCreated(response: OrderBatchResponse): void {
    setToastMsg(`Ronda #${response.batch.batch_number} enviada`);
    setTimeout(() => setToastMsg(null), 4000);
    setErrorMsg(null);
    void loadAccountDetail(response.session.id);
    onOrderSubmitted();
  }

  const tableLabel =
    table.table_number === 0
      ? 'Para Llevar (0)'
      : table.table_number >= 14
        ? table.label
        : `Mesa ${table.table_number}`;
  const currentTotalCop = sessionDetail?.session.total_cop ?? table.total_cop;
  const readyCount =
    sessionDetail?.items.filter((i) => i.prep_status === 'READY').length ?? 0;

  return (
    <div className="space-y-4">
      {/* Resumen de cuenta + única acción principal roja */}
      <section className="pos-card rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E7EB]/70 pb-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-12 items-center gap-1 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm font-semibold text-[#111827] hover:bg-[#E5E7EB]"
            >
              <IconChevronLeft width={16} height={16} />
              <span>Mesas</span>
            </button>
            <div>
              <h2 className="text-xl font-bold tracking-tight text-[#111827]">
                {tableLabel}
              </h2>
              <p className="text-xs font-medium text-[#6B7280] sm:text-sm">
                {sessionDetail
                  ? `Abierta ${formatColombiaTime(sessionDetail.session.opened_at)} · ${sessionDetail.batches.length} ronda(s)`
                  : 'Mesa libre · Sin pedidos aún'}
              </p>
            </div>
          </div>

          <div className="text-right">
            <span className="block text-xs font-semibold uppercase tracking-wide text-[#6B7280]">
              Total cuenta
            </span>
            <span className="text-2xl font-bold text-[#111827] tabular-nums sm:text-3xl">
              {formatCop(currentTotalCop)}
            </span>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowAddProducts(true)}
              className="inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-xl bg-[#C83E2B] px-6 text-base font-bold text-white transition hover:bg-[#B03221] active:scale-[0.99] sm:w-auto"
            >
              <IconPlus width={18} height={18} />
              <span>Agregar productos</span>
            </button>

            {sessionDetail && (
              <button
                type="button"
                onClick={() => setShowInvoiceModal(true)}
                className="inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-4 text-sm font-semibold text-[#111827] transition hover:border-[#111827]/40 hover:bg-white sm:w-auto"
              >
                <IconReceipt width={16} height={16} />
                <span>Ver factura</span>
              </button>
            )}

            {sessionDetail && (
              <button
                type="button"
                onClick={() => setShowTransferModal(true)}
                className="inline-flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-4 text-sm font-semibold text-[#111827] transition hover:border-[#111827]/40 hover:bg-white sm:w-auto"
              >
                <IconSwitch width={16} height={16} />
                <span>Mover mesa</span>
              </button>
            )}
          </div>

          {readyCount > 0 && (
            <div className="inline-flex items-center gap-2 rounded-xl border border-[#1B7A56]/25 bg-[#ECF8F2] px-4 py-2.5 text-sm font-semibold text-[#1B7A56]">
              <IconCheck width={16} height={16} />
              <span>{readyCount} producto(s) listo(s) para entregar</span>
            </div>
          )}
        </div>
      </section>

      {errorMsg && (
        <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3.5 text-sm font-semibold text-[#B91C1C]">
          {errorMsg}
        </div>
      )}

      {/* Lista amplia de ítems pedidos */}
      <section className="pos-card rounded-2xl p-4 sm:p-5">
        <div className="mb-3 flex items-center justify-between border-b border-[#E5E7EB] pb-3">
          <h3 className="text-base font-bold text-[#111827]">
            Pedidos de la cuenta
          </h3>
          {sessionDetail?.session.has_cross_station && (
            <span className="rounded-lg bg-[#FEF6E7] px-2.5 py-1 text-xs font-semibold text-[#A85605]">
              Pizzería + Cocina
            </span>
          )}
        </div>

        {!sessionDetail || sessionDetail.items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#F3F4F6] p-10 text-center">
            <p className="text-sm font-semibold text-[#6B7280]">
              Esta mesa aún no tiene productos. Toca <strong>Agregar productos</strong> para empezar.
            </p>
          </div>
        ) : (
          <div className="space-y-3.5">
            {sessionDetail.batches.map((batch) => {
              const batchItems = sessionDetail.items.filter(
                (i) => i.batch_id === batch.id
              );

              return (
                <div
                  key={batch.id}
                  className="rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-3"
                >
                  <p className="mb-2 px-1 text-xs font-bold uppercase tracking-wider text-[#6B7280] tabular-nums">
                    Ronda #{batch.batch_number} · {formatColombiaTime(batch.created_at)}
                  </p>

                  <div className="space-y-2">
                    {batchItems.map((item) => {
                      const st = PREP_STATUS_UI[item.prep_status];
                      const isCancelled = item.prep_status === 'CANCELLED';

                      return (
                        <div
                          key={item.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5E7EB] bg-white p-3.5"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p
                              className={`text-sm font-bold sm:text-base ${
                                isCancelled
                                  ? 'text-[#B91C1C] line-through'
                                  : 'text-[#111827]'
                              }`}
                            >
                              <span className="mr-1.5 inline-block rounded-md border border-[#E5E7EB] bg-[#F3F4F6] px-2 py-0.5 text-xs font-bold text-[#111827] tabular-nums">
                                {item.quantity}x
                              </span>
                              {item.product_name_snapshot}
                            </p>

                            {item.notes && (
                              <p className="text-xs font-semibold text-[#C96A09] sm:text-sm">
                                Nota: {item.notes}
                              </p>
                            )}

                            {(item.missing_ingredients?.length ?? 0) > 0 && (
                              <div className="mt-1 flex flex-wrap gap-1">
                                {item.missing_ingredients?.map((badge) => (
                                  <span
                                    key={badge}
                                    className="inline-flex items-center gap-1 rounded-md border border-[#D97706]/35 bg-[#FEF6E7] px-2 py-0.5 text-[11px] font-bold text-[#B45309]"
                                  >
                                    <IconAlert width={11} height={11} />
                                    <span>{badge}</span>
                                  </span>
                                ))}
                              </div>
                            )}

                            {isCancelled && item.cancel_reason && (
                              <p className="text-xs font-semibold text-[#B91C1C]">
                                Anulado: {item.cancel_reason}
                              </p>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="text-sm font-bold text-[#111827] tabular-nums sm:text-base">
                              {formatCop(item.subtotal_cop)}
                            </span>

                            <span
                              className={`rounded-lg px-2.5 py-1 text-xs font-bold ${st.badgeClass}`}
                            >
                              {st.label}
                            </span>

                            {item.prep_status === 'READY' && (
                              <button
                                type="button"
                                onClick={() => void handleMarkDelivered(item.id)}
                                className="inline-flex min-h-12 items-center gap-1.5 rounded-xl bg-[#1B7A56] px-4 text-sm font-semibold text-white transition hover:bg-[#156245]"
                              >
                                <IconCheck width={15} height={15} />
                                <span>Entregar</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Toast flotante discreto */}
      {toastMsg && (
        <div
          role="status"
          className="animate-sheet fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 rounded-xl bg-[#111827] px-4 py-3 text-sm font-semibold text-white shadow-lg"
        >
          <IconCheck width={16} height={16} className="text-[#4ADE80]" />
          <span>{toastMsg}</span>
        </div>
      )}

      {showAddProducts && (
        <AddProductsModal
          tableNumber={table.table_number}
          tableLabel={tableLabel}
          currentTotalCop={currentTotalCop}
          categories={categories}
          products={products}
          pizzaConfig={pizzaConfig}
          juiceFlavors={juiceFlavors}
          micheladaSurchargeCop={micheladaSurchargeCop}
          onOrderCreated={handleOrderCreated}
          onClose={() => setShowAddProducts(false)}
        />
      )}

      {showTransferModal && sessionDetail && (
        <TransferTableModal
          sessionId={sessionDetail.session.id}
          currentTableNumber={table.table_number}
          currentTableLabel={tableLabel}
          onTransferred={(result) => {
            onOrderSubmitted();
            onTableTransferred?.(result);
          }}
          onClose={() => setShowTransferModal(false)}
        />
      )}

      {showInvoiceModal && sessionDetail && (
        <InvoicePreviewModal
          sessionId={sessionDetail.session.id}
          ticketNumber={sessionDetail.session.ticket_number}
          tableLabel={tableLabel}
          openedAt={sessionDetail.session.opened_at}
          items={sessionDetail.items}
          payments={sessionDetail.payments}
          initialServiceTipCop={sessionDetail.session.service_tip_cop ?? 0}
          onClose={() => setShowInvoiceModal(false)}
        />
      )}
    </div>
  );
}
