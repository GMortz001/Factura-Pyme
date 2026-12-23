import { useState } from 'react';
import { api } from '../services/api';
import type { LiveTableStatus } from '../types';
import {
  computeLiveMinutes,
  formatCop,
  formatElapsedDuration,
  getDelaySemaphore,
} from '../utils/format';
import { IconBag, IconCheck, IconPlus, IconRefresh, IconX } from './Icons';

interface TableMapGridProps {
  tables: readonly LiveTableStatus[];
  nowMs: number;
  onSelectTable: (table: LiveTableStatus) => void;
  onRefresh: () => void;
  loading: boolean;
}

export function TableMapGrid({
  tables,
  nowMs,
  onSelectTable,
  onRefresh,
  loading,
}: TableMapGridProps) {
  const [showAddExtra, setShowAddExtra] = useState(false);
  const [extraLabel, setExtraLabel] = useState('');
  const [creatingExtra, setCreatingExtra] = useState(false);
  const [removingTableNum, setRemovingTableNum] = useState<number | null>(null);
  const [extraError, setExtraError] = useState<string | null>(null);

  const takeawayTable = tables.find((t) => t.table_number === 0) ?? null;
  const diningTables = tables.filter((t) => t.table_number >= 1);
  const occupiedCount = tables.filter((t) => t.status === 'OCCUPIED').length;
  const totalReadyItems = tables.reduce((sum, t) => sum + (t.ready_items_count ?? 0), 0);

  async function handleCreateExtraTable(): Promise<void> {
    if (creatingExtra) return;
    setCreatingExtra(true);
    setExtraError(null);
    try {
      await api.addExtraTable(extraLabel.trim() || undefined);
      setExtraLabel('');
      setShowAddExtra(false);
      onRefresh();
    } catch (err) {
      setExtraError(
        err instanceof Error ? err.message : 'No se pudo agregar la mesa extra.'
      );
    } finally {
      setCreatingExtra(false);
    }
  }

  async function handleRemoveExtraTable(
    e: React.MouseEvent,
    tableNumber: number
  ): Promise<void> {
    e.stopPropagation();
    if (removingTableNum !== null) return;
    setRemovingTableNum(tableNumber);
    setExtraError(null);
    try {
      await api.removeExtraTable(tableNumber);
      onRefresh();
    } catch (err) {
      setExtraError(
        err instanceof Error ? err.message : 'No se pudo quitar la mesa extra.'
      );
    } finally {
      setRemovingTableNum(null);
    }
  }

  /**
   * Máximo 3 datos por tarjeta:
   * 1) Número/etiqueta de mesa, 2) Estado / Cronómetro, 3) Total COP (tabular-nums).
   */
  function renderTableCard(table: LiveTableStatus, isTakeaway: boolean) {
    const isOccupied = table.status === 'OCCUPIED';
    const isExtra = table.table_number >= 14;
    const liveMinutes = isOccupied ? computeLiveMinutes(table.opened_at, nowMs) : 0;
    const semaphore = getDelaySemaphore(liveMinutes);

    let indicatorColor = 'bg-[#E5E7EB]';
    let badgeClass = 'bg-[#F3F4F6] text-[#6B7280]';
    let statusLabel = 'Libre';

    if (isOccupied) {
      statusLabel = formatElapsedDuration(table.opened_at, nowMs);
      if (semaphore === 'GREEN') {
        indicatorColor = 'bg-[#1B7A56]';
        badgeClass = 'bg-[#ECF8F2] text-[#1B7A56]';
      } else if (semaphore === 'AMBER') {
        indicatorColor = 'bg-[#C96A09]';
        badgeClass = 'bg-[#FEF6E7] text-[#A85605]';
      } else {
        indicatorColor = 'bg-[#B91C1C]';
        badgeClass = 'bg-[#FEF2F2] text-[#B91C1C]';
      }
    }

    const displayTitle = isTakeaway
      ? 'Para Llevar (0)'
      : isExtra
        ? table.label
        : `Mesa ${table.table_number}`;

    return (
      <div
        key={table.table_number}
        role="button"
        tabIndex={0}
        onClick={() => onSelectTable(table)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelectTable(table);
          }
        }}
        className={`pos-card group relative flex cursor-pointer flex-col justify-between overflow-hidden rounded-xl text-left transition hover:border-[#111827]/35 active:scale-[0.985] ${
          isTakeaway ? 'min-h-24' : 'min-h-30'
        }`}
      >
        <div className={`h-1 w-full ${indicatorColor}`} />

        <div className="flex flex-1 flex-col justify-between gap-3 p-3.5 sm:p-4">
          <div className="flex items-start justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-base font-bold leading-tight tracking-tight text-[#111827] sm:text-lg">
              {isTakeaway && (
                <IconBag width={16} height={16} className="text-[#6B7280]" />
              )}
              <span>{displayTitle}</span>
            </span>

            <div className="flex shrink-0 items-center gap-1">
              <span
                className={`rounded-lg px-2 py-0.5 text-xs font-semibold tabular-nums ${badgeClass}`}
              >
                {statusLabel}
              </span>
              {isExtra && !isOccupied && (
                <button
                  type="button"
                  disabled={removingTableNum === table.table_number}
                  onClick={(e) => void handleRemoveExtraTable(e, table.table_number)}
                  title="Quitar mesa extra"
                  aria-label={`Quitar ${displayTitle}`}
                  className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-[#E5E7EB] bg-white text-[#6B7280] hover:border-[#B91C1C]/40 hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
                >
                  <IconX width={12} height={12} />
                </button>
              )}
            </div>
          </div>

          <div className="flex items-end justify-between gap-2">
            <div
              className={`text-lg font-bold tracking-tight tabular-nums sm:text-xl ${
                isOccupied ? 'text-[#111827]' : 'text-[#9CA3AF]'
              }`}
            >
              {isOccupied ? formatCop(table.total_cop) : '—'}
            </div>

            {isOccupied && table.ready_items_count > 0 && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#1E7E5A] px-2 py-0.5 text-[11px] font-bold text-white tabular-nums">
                <IconCheck width={12} height={12} />
                <span>
                  {table.ready_items_count}{' '}
                  {table.ready_items_count === 1 ? 'listo' : 'listos'}
                </span>
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <section className="space-y-3.5">
      <div className="pos-card flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-4 text-xs font-semibold sm:text-sm">
          <span className="text-[#111827]">
            Ocupadas:{' '}
            <strong className="font-bold tabular-nums">
              {occupiedCount}/{tables.length}
            </strong>
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#1B7A56]">
            <span className="h-2 w-2 rounded-full bg-[#1B7A56]" /> &lt;15m
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#C96A09]">
            <span className="h-2 w-2 rounded-full bg-[#C96A09]" /> 15-25m
          </span>
          <span className="inline-flex items-center gap-1.5 text-[#B91C1C]">
            <span className="h-2 w-2 rounded-full bg-[#B91C1C]" /> &gt;25m
          </span>
          {totalReadyItems > 0 && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-[#ECF8F2] px-2.5 py-0.5 font-bold text-[#1E7E5A] tabular-nums">
              <IconCheck width={13} height={13} />
              <span>{totalReadyItems} listo(s)</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setShowAddExtra((prev) => !prev);
              setExtraError(null);
            }}
            className="inline-flex min-h-12 items-center gap-1.5 rounded-xl bg-[#111827] px-3.5 text-sm font-semibold text-white transition hover:bg-[#1F2937]"
          >
            <IconPlus width={15} height={15} />
            <span>Mesa extra</span>
          </button>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm font-semibold text-[#111827] transition hover:bg-[#E5E7EB] disabled:opacity-50"
          >
            <IconRefresh width={15} height={15} />
            <span>{loading ? 'Actualizando...' : 'Actualizar'}</span>
          </button>
        </div>
      </div>

      {showAddExtra && (
        <div className="pos-card animate-sheet space-y-3 rounded-xl p-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#111827]">
                Agregar mesa extra
              </h3>
              <p className="text-xs font-medium text-[#6B7280]">
                Se asignará el siguiente consecutivo disponible (Mesa 14+, Mesa 15+...). Puedes escribir una referencia opcional.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddExtra(false)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280]"
            >
              <IconX width={15} height={15} />
            </button>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={extraLabel}
              onChange={(e) => setExtraLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCreateExtraTable();
                }
              }}
              maxLength={32}
              placeholder="Referencia opcional..."
              className="min-h-12 flex-1 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              disabled={creatingExtra}
              onClick={() => void handleCreateExtraTable()}
              className="min-h-12 shrink-0 rounded-xl bg-[#C83E2B] px-5 text-sm font-bold text-white transition hover:bg-[#B03221] disabled:opacity-50"
            >
              {creatingExtra ? 'Agregando...' : 'Agregar mesa'}
            </button>
          </div>
        </div>
      )}

      {extraError && (
        <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C]">
          {extraError}
        </div>
      )}

      {takeawayTable && (
        <div className="grid grid-cols-1">{renderTableCard(takeawayTable, true)}</div>
      )}

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
        {diningTables.map((table) => renderTableCard(table, false))}
      </div>
    </section>
  );
}
