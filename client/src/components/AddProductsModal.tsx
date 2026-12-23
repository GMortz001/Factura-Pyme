import { useMemo, useRef, useState } from 'react';
import { useBackHandler } from '../hooks/useBackHandler';
import { api, generateIdempotencyKey } from '../services/api';
import type {
  MenuCategory,
  MenuProduct,
  OrderBatchResponse,
  PizzaConfig,
} from '../types';
import { formatCop } from '../utils/format';
import {
  DEFAULT_JUICE_FLAVORS,
  getContextualQuickNotes,
  isBeerProduct,
  isNaturalJuiceProduct,
  isPizzaBaseProduct,
  isPizzaPantalonProduct,
  MENU_FILTER_GROUPS,
  resolveCategoryFilterGroup,
  type MenuFilterGroup,
} from '../utils/menuTaxonomy';
import {
  CombinedPizzaModal,
  type PizzaBuilderSelection,
} from './CombinedPizzaModal';
import {
  IconAlert,
  IconFilter,
  IconMinus,
  IconPizza,
  IconPlus,
  IconSearch,
  IconX,
} from './Icons';
import { MenuFilterModal } from './MenuFilterModal';

interface DraftLine {
  lineId: string;
  product: MenuProduct;
  flavors?: string[];
  juiceFlavor?: string;
  cheeseBorder?: boolean;
  additions?: string[];
  michelada?: boolean;
  displayLabel: string;
  unitPriceCop: number;
  quantity: number;
  notes: string;
}

interface AddProductsModalProps {
  tableNumber: number;
  tableLabel: string;
  currentTotalCop: number;
  categories: readonly MenuCategory[];
  products: readonly MenuProduct[];
  pizzaConfig: PizzaConfig | null;
  juiceFlavors?: readonly string[];
  micheladaSurchargeCop: number;
  onOrderCreated: (response: OrderBatchResponse) => void;
  onClose: () => void;
}

export function AddProductsModal({
  tableNumber,
  tableLabel,
  currentTotalCop,
  categories,
  products,
  pizzaConfig,
  juiceFlavors = DEFAULT_JUICE_FLAVORS,
  micheladaSurchargeCop,
  onOrderCreated,
  onClose,
}: AddProductsModalProps) {
  const [activeFilter, setActiveFilter] = useState<MenuFilterGroup>('PIZZAS');
  const [showFilterModal, setShowFilterModal] = useState(false);
  const [pizzaModalState, setPizzaModalState] = useState<{
    product: MenuProduct | null;
    mode: 'PIZZA' | 'PANTALON';
  } | null>(null);
  const [juicePickerProduct, setJuicePickerProduct] = useState<MenuProduct | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [draftLines, setDraftLines] = useState<DraftLine[]>([]);
  const [draftIdempotencyKey, setDraftIdempotencyKey] = useState(() =>
    generateIdempotencyKey()
  );
  const [submitting, setSubmitting] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const submittingRef = useRef(false);

  function handleRequestClose(): void {
    if (draftLines.length > 0 && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }

  useBackHandler(true, handleRequestClose);

  const categoriesById = useMemo(() => {
    const map = new Map<number, MenuCategory>();
    for (const cat of categories) {
      map.set(cat.id, cat);
    }
    return map;
  }, [categories]);

  const pizzaProducts = useMemo(
    () =>
      products.filter(
        (p) => isPizzaBaseProduct(p.name) && !isPizzaPantalonProduct(p.name)
      ),
    [products]
  );

  const pantalonProducts = useMemo(
    () => products.filter((p) => isPizzaPantalonProduct(p.name)),
    [products]
  );

  const groupedSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    return categories
      .map((cat) => {
        const catGroup = resolveCategoryFilterGroup(cat.name);
        if (q.length === 0 && activeFilter !== 'ALL' && catGroup !== activeFilter) {
          return null;
        }

        const matchingProducts = cat.products.filter((prod) => {
          if (q.length > 0 && !prod.name.toLowerCase().includes(q)) {
            return false;
          }
          return true;
        });

        if (matchingProducts.length === 0) return null;

        return { category: cat, group: catGroup, items: matchingProducts };
      })
      .filter((sec): sec is NonNullable<typeof sec> => sec !== null);
  }, [categories, activeFilter, searchQuery]);

  const draftSubtotalCop = useMemo(
    () =>
      draftLines.reduce(
        (sum, line) => sum + line.unitPriceCop * line.quantity,
        0
      ),
    [draftLines]
  );

  const draftItemsCount = useMemo(
    () => draftLines.reduce((sum, line) => sum + line.quantity, 0),
    [draftLines]
  );

  const activeFilterMeta =
    MENU_FILTER_GROUPS.find((g) => g.id === activeFilter) ?? MENU_FILTER_GROUPS[0]!;

  function rotateIdempotencyKey(): void {
    setDraftIdempotencyKey(generateIdempotencyKey());
  }

  function handleAddSimpleProduct(
    product: MenuProduct,
    options?: { michelada?: boolean }
  ): void {
    setErrorMsg(null);
    rotateIdempotencyKey();

    const isMich = options?.michelada === true;
    const unitPrice = product.price_cop + (isMich ? micheladaSurchargeCop : 0);
    const label = isMich ? `${product.name} Michelada` : product.name;

    setDraftLines((prev) => {
      const existing = prev.find(
        (line) =>
          !line.flavors &&
          !line.juiceFlavor &&
          line.product.id === product.id &&
          Boolean(line.michelada) === isMich &&
          line.notes.trim().length === 0
      );
      if (existing) {
        return prev.map((line) =>
          line.lineId === existing.lineId
            ? { ...line, quantity: line.quantity + 1 }
            : line
        );
      }

      return [
        ...prev,
        {
          lineId: `${product.id}-${isMich ? 'mich' : 'std'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          product,
          ...(isMich ? { michelada: true } : {}),
          displayLabel: label,
          unitPriceCop: unitPrice,
          quantity: 1,
          notes: '',
        },
      ];
    });
  }

  function handleAddJuiceProduct(product: MenuProduct, flavor: string): void {
    setErrorMsg(null);
    rotateIdempotencyKey();

    const label = `${product.name} (${flavor})`;

    setDraftLines((prev) => {
      const existing = prev.find(
        (line) =>
          line.product.id === product.id &&
          line.juiceFlavor === flavor &&
          line.notes.trim().length === 0
      );
      if (existing) {
        return prev.map((line) =>
          line.lineId === existing.lineId
            ? { ...line, quantity: line.quantity + 1 }
            : line
        );
      }

      return [
        ...prev,
        {
          lineId: `juice-${product.id}-${flavor}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          product,
          juiceFlavor: flavor,
          displayLabel: label,
          unitPriceCop: product.price_cop,
          quantity: 1,
          notes: '',
        },
      ];
    });
    setJuicePickerProduct(null);
  }

  function handleAddConfiguredPizza(selection: PizzaBuilderSelection): void {
    setErrorMsg(null);
    rotateIdempotencyKey();

    setDraftLines((prev) => [
      ...prev,
      {
        lineId: `pizza-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        product: selection.product,
        flavors: selection.flavors,
        cheeseBorder: selection.cheeseBorder,
        additions: selection.additions,
        displayLabel: selection.displayLabel,
        unitPriceCop: selection.unitPriceCop,
        quantity: 1,
        notes: selection.notes,
      },
    ]);
  }

  function handleUpdateQuantity(lineId: string, delta: number): void {
    rotateIdempotencyKey();
    setDraftLines((prev) =>
      prev
        .map((line) =>
          line.lineId === lineId
            ? { ...line, quantity: line.quantity + delta }
            : line
        )
        .filter((line) => line.quantity > 0)
    );
  }

  function handleUpdateNotes(lineId: string, notes: string): void {
    rotateIdempotencyKey();
    setDraftLines((prev) =>
      prev.map((line) => (line.lineId === lineId ? { ...line, notes } : line))
    );
  }

  function handleAppendQuickNote(lineId: string, suggestion: string): void {
    rotateIdempotencyKey();
    setDraftLines((prev) =>
      prev.map((line) => {
        if (line.lineId !== lineId) return line;
        const current = line.notes.trim();
        if (current.toLowerCase().includes(suggestion.toLowerCase())) return line;
        const next = current.length > 0 ? `${current}, ${suggestion}` : suggestion;
        return { ...line, notes: next };
      })
    );
  }

  async function handleSubmitOrder(): Promise<void> {
    if (draftLines.length === 0 || submitting || submittingRef.current) return;

    submittingRef.current = true;
    setSubmitting(true);
    setErrorMsg(null);

    try {
      const response = await api.createOrder({
        tableNumber,
        idempotencyKey: draftIdempotencyKey,
        items: draftLines.map((line) => ({
          product_id: line.product.id,
          ...(line.flavors && line.flavors.length > 0 ? { flavors: line.flavors } : {}),
          ...(line.juiceFlavor ? { juice_flavor: line.juiceFlavor } : {}),
          ...(line.cheeseBorder ? { cheese_border: true } : {}),
          ...(line.additions && line.additions.length > 0
            ? { additions: line.additions }
            : {}),
          ...(line.michelada ? { michelada: true } : {}),
          quantity: line.quantity,
          ...(line.notes.trim().length > 0 ? { notes: line.notes.trim() } : {}),
        })),
      });

      onOrderCreated(response);
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Error enviando la comanda.'
      );
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div className="animate-sheet fixed inset-0 z-40 flex flex-col bg-[#F4F5F7]">
      {/* Barra superior limpia */}
      <div className="border-b border-[#E5E7EB] bg-white px-4 py-3">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              {tableLabel}
            </p>
            <h2 className="text-lg font-bold tracking-tight text-[#111827]">
              Agregar productos
            </h2>
          </div>

          <button
            type="button"
            onClick={handleRequestClose}
            className="inline-flex min-h-12 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-4 text-sm font-semibold text-[#111827] hover:bg-[#E5E7EB]"
          >
            <span>Cerrar</span>
            <IconX width={16} height={16} />
          </button>
        </div>
        {confirmDiscard && draftLines.length > 0 && (
          <div className="mx-auto mt-2.5 flex max-w-7xl flex-wrap items-center justify-between gap-2 rounded-xl border border-[#C96A09]/40 bg-[#FEF6E7] px-3.5 py-2.5 text-xs font-semibold text-[#A85605]">
            <span>
              Tienes {draftItemsCount} producto(s) sin enviar en esta ronda. ¿Salir y descartarlos?
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setConfirmDiscard(false)}
                className="min-h-10 rounded-lg border border-[#E5E7EB] bg-white px-3 font-bold text-[#111827]"
              >
                Seguir editando
              </button>
              <button
                type="button"
                onClick={onClose}
                className="min-h-10 rounded-lg bg-[#B91C1C] px-3 font-bold text-white"
              >
                Sí, descartar
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Cuerpo */}
      <div className="flex-1 overflow-y-auto px-3 py-4 sm:px-5">
        <div className="mx-auto grid max-w-7xl grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Izquierda: Buscador, Filtros y Carta de alta densidad limpia */}
          <div className="space-y-4 lg:col-span-7">
            <div className="pos-card space-y-2.5 rounded-xl p-3.5">
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <IconSearch
                    width={16}
                    height={16}
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar en toda la carta..."
                    className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] pl-10 pr-4 text-sm font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:bg-white focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => setShowFilterModal(true)}
                  className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-[#111827] bg-[#111827] px-4 text-sm font-semibold text-white transition hover:bg-[#1F2937]"
                >
                  <IconFilter width={16} height={16} />
                  <span>Filtros:</span>
                  <span className="rounded-md bg-white/15 px-2 py-0.5 text-xs">
                    {activeFilterMeta.label}
                  </span>
                </button>
              </div>
            </div>

            {groupedSections.map((section) => (
              <div key={section.category.id} className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                    {section.category.name}
                  </h3>
                  <span className="text-xs font-medium text-[#9CA3AF]">
                    {section.category.name === 'Cervezas'
                      ? 'Nevera (Normal) · Cocina (Michelada)'
                      : section.items.every((i) => i.requires_kds === false)
                        ? 'Nevera (Entrega directa Mesero)'
                        : section.category.default_station === 'PIZZERIA'
                          ? 'Pizzería'
                          : 'Cocina'}
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {section.items.map((product) => {
                    const isPizza = isPizzaBaseProduct(product.name);
                    const isPantalon = isPizzaPantalonProduct(product.name);
                    const isBeer = isBeerProduct(product.name);
                    const isJuice = isNaturalJuiceProduct(product.name);

                    return (
                      <div
                        key={product.id}
                        className="pos-card flex flex-col justify-between gap-2.5 rounded-xl p-3.5 transition hover:border-[#111827]/30"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            <p className="text-sm font-bold leading-snug text-[#111827] sm:text-base">
                              {product.name}
                            </p>
                            {(product.missing_ingredients?.length ?? 0) > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {product.missing_ingredients?.map((badge) => (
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
                            {isPizza &&
                              pizzaConfig?.flavor_warnings &&
                              Object.keys(pizzaConfig.flavor_warnings).length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {Object.entries(pizzaConfig.flavor_warnings).map(
                                    ([flavor, warnings]) => (
                                      <span
                                        key={flavor}
                                        className="inline-flex items-center gap-1 rounded-md border border-[#D97706]/35 bg-[#FEF6E7] px-2 py-0.5 text-[10px] font-bold text-[#B45309]"
                                      >
                                        <IconAlert width={10} height={10} />
                                        <span>
                                          {flavor}: {warnings.join(', ')}
                                        </span>
                                      </span>
                                    )
                                  )}
                                </div>
                              )}
                            {isJuice &&
                              product.flavor_warnings &&
                              Object.keys(product.flavor_warnings).length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {Object.entries(product.flavor_warnings).map(
                                    ([flavor, warnings]) => (
                                      <span
                                        key={flavor}
                                        className="inline-flex items-center gap-1 rounded-md border border-[#D97706]/35 bg-[#FEF6E7] px-2 py-0.5 text-[10px] font-bold text-[#B45309]"
                                      >
                                        <IconAlert width={10} height={10} />
                                        <span>
                                          {flavor}: {warnings.join(', ')}
                                        </span>
                                      </span>
                                    )
                                  )}
                                </div>
                              )}
                          </div>
                          <p className="shrink-0 text-sm font-bold text-[#111827] tabular-nums sm:text-base">
                            {formatCop(product.price_cop)}
                          </p>
                        </div>

                        {isPizza && pizzaConfig ? (
                          <button
                            type="button"
                            onClick={() =>
                              setPizzaModalState({
                                product,
                                mode: isPantalon ? 'PANTALON' : 'PIZZA',
                              })
                            }
                            className="inline-flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3 text-xs font-bold text-[#111827] transition hover:border-[#C83E2B] hover:bg-[#FDF2F0] hover:text-[#C83E2B] sm:text-sm"
                          >
                            <IconPizza width={15} height={15} />
                            <span>
                              {isPantalon
                                ? 'Elegir sabor (1 sabor)'
                                : 'Elegir sabores / extras'}
                            </span>
                          </button>
                        ) : isJuice ? (
                          <button
                            type="button"
                            onClick={() => setJuicePickerProduct(product)}
                            className="inline-flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3 text-xs font-bold text-[#111827] transition hover:border-[#C83E2B] hover:bg-[#FDF2F0] hover:text-[#C83E2B] sm:text-sm"
                          >
                            <IconPlus width={15} height={15} />
                            <span>Elegir sabor</span>
                          </button>
                        ) : isBeer ? (
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleAddSimpleProduct(product)}
                              className="min-h-12 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-2 text-xs font-bold text-[#111827] tabular-nums transition hover:border-[#111827]/40 hover:bg-white"
                            >
                              Normal {formatCop(product.price_cop)}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleAddSimpleProduct(product, { michelada: true })
                              }
                              className="min-h-12 rounded-xl border border-[#1B7A56]/30 bg-[#ECF8F2] px-2 text-xs font-bold text-[#1B7A56] tabular-nums transition hover:bg-[#DCF3E7]"
                            >
                              Michelada {formatCop(product.price_cop + micheladaSurchargeCop)}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleAddSimpleProduct(product)}
                            className="inline-flex min-h-12 w-full items-center justify-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3 text-xs font-bold text-[#111827] transition hover:border-[#C83E2B] hover:bg-[#FDF2F0] hover:text-[#C83E2B] sm:text-sm"
                          >
                            <IconPlus width={15} height={15} />
                            <span>Agregar</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {groupedSections.length === 0 && (
              <div className="pos-card rounded-2xl p-8 text-center">
                <p className="text-sm font-semibold text-[#6B7280]">
                  No se encontraron productos con ese criterio.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setActiveFilter('ALL');
                    setSearchQuery('');
                  }}
                  className="mt-3 min-h-12 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-4 text-sm font-bold text-[#111827]"
                >
                  Ver toda la carta
                </button>
              </div>
            )}
          </div>

          {/* Derecha: Resumen de Ronda (único botón rojo principal) */}
          <div className="lg:col-span-5">
            <div className="pos-card sticky top-4 rounded-xl p-4 sm:p-5">
              <div className="mb-3 flex items-center justify-between border-b border-[#E5E7EB] pb-3">
                <div>
                  <h3 className="text-base font-bold text-[#111827]">
                    Ronda por enviar
                  </h3>
                  <p className="text-xs font-medium text-[#6B7280] tabular-nums">
                    {draftItemsCount} producto(s)
                  </p>
                </div>
                {draftLines.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setDraftLines([]);
                      rotateIdempotencyKey();
                    }}
                    className="text-xs font-semibold text-[#B91C1C] underline"
                  >
                    Vaciar
                  </button>
                )}
              </div>

              {errorMsg && (
                <div className="mb-3 rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3 text-xs font-semibold text-[#B91C1C]">
                  {errorMsg}
                </div>
              )}

              {draftLines.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-[#F3F4F6] px-4 py-10 text-center text-sm font-medium text-[#6B7280]">
                  Toca los productos de la carta para agregarlos a esta ronda.
                </div>
              ) : (
                <div className="max-h-[420px] space-y-2.5 overflow-y-auto pr-1">
                  {draftLines.map((line) => {
                    const contextualNotes = getContextualQuickNotes(
                      line.product,
                      categoriesById
                    );

                    return (
                      <div
                        key={line.lineId}
                        className="space-y-2.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            <p className="text-sm font-bold text-[#111827]">
                              {line.displayLabel}
                            </p>
                            {(() => {
                              const lineWarnings = new Set<string>(
                                line.product.missing_ingredients ?? []
                              );
                              if (line.flavors && pizzaConfig?.flavor_warnings) {
                                for (const fl of line.flavors) {
                                  for (const w of pizzaConfig.flavor_warnings[fl] ?? []) {
                                    lineWarnings.add(w);
                                  }
                                }
                              }
                              if (line.juiceFlavor && line.product.flavor_warnings) {
                                for (const w of line.product.flavor_warnings[line.juiceFlavor] ?? []) {
                                  lineWarnings.add(w);
                                }
                              }
                              const warningList = Array.from(lineWarnings);
                              if (warningList.length === 0) return null;
                              return (
                                <div className="flex flex-wrap gap-1">
                                  {warningList.map((w) => (
                                    <span
                                      key={w}
                                      className="inline-flex items-center gap-1 rounded-md border border-[#D97706]/35 bg-[#FEF6E7] px-1.5 py-0.5 text-[10px] font-bold text-[#B45309]"
                                    >
                                      <IconAlert width={10} height={10} />
                                      <span>{w}</span>
                                    </span>
                                  ))}
                                </div>
                              );
                            })()}
                            <p className="text-sm font-bold text-[#6B7280] tabular-nums">
                              {formatCop(line.unitPriceCop * line.quantity)}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleUpdateQuantity(line.lineId, -1)}
                              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#E5E7EB] bg-white text-[#111827] hover:bg-[#E5E7EB]"
                              aria-label="Restar"
                            >
                              <IconMinus width={15} height={15} />
                            </button>
                            <span className="min-w-6 text-center text-sm font-bold text-[#111827] tabular-nums">
                              {line.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleUpdateQuantity(line.lineId, 1)}
                              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#E5E7EB] bg-white text-[#111827] hover:bg-[#E5E7EB]"
                              aria-label="Sumar"
                            >
                              <IconPlus width={15} height={15} />
                            </button>
                          </div>
                        </div>

                        <input
                          type="text"
                          value={line.notes}
                          onChange={(e) => handleUpdateNotes(line.lineId, e.target.value)}
                          placeholder="Nota para preparación..."
                          className="min-h-11 w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-xs font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:outline-none sm:text-sm"
                        />

                        <div className="flex flex-wrap gap-1.5">
                          {contextualNotes.map((note) => (
                            <button
                              key={note}
                              type="button"
                              onClick={() => handleAppendQuickNote(line.lineId, note)}
                              className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-xs font-medium text-[#6B7280] hover:border-[#111827]/40 hover:text-[#111827]"
                            >
                              + {note}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="mt-4 space-y-2.5 border-t border-[#E5E7EB] pt-3.5">
                <div className="flex items-center justify-between text-sm font-semibold text-[#6B7280]">
                  <span>Subtotal ronda</span>
                  <span className="text-xl font-bold text-[#111827] tabular-nums">
                    {formatCop(draftSubtotalCop)}
                  </span>
                </div>

                {currentTotalCop > 0 && draftSubtotalCop > 0 && (
                  <div className="flex items-center justify-between text-xs font-medium text-[#6B7280]">
                    <span>Nuevo total en mesa</span>
                    <span className="font-bold text-[#111827] tabular-nums">
                      {formatCop(currentTotalCop + draftSubtotalCop)}
                    </span>
                  </div>
                )}

                <button
                  type="button"
                  disabled={draftLines.length === 0 || submitting}
                  onClick={() => void handleSubmitOrder()}
                  className="min-h-14 w-full rounded-xl bg-[#C83E2B] px-4 text-base font-bold text-white transition hover:bg-[#B03221] active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF]"
                >
                  {submitting
                    ? 'Enviando comanda...'
                    : `Enviar Ronda (${formatCop(draftSubtotalCop)})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {showFilterModal && (
        <MenuFilterModal
          activeFilter={activeFilter}
          categories={categories}
          products={products}
          onSelectFilter={setActiveFilter}
          onClose={() => setShowFilterModal(false)}
        />
      )}

      {juicePickerProduct && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setJuicePickerProduct(null);
            }
          }}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/25 p-3 sm:items-center sm:p-5"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="juice-flavor-picker-title"
            className="animate-sheet w-full max-w-md rounded-xl border border-[#E5DEC9] bg-white p-5 shadow-lg"
          >
            <div className="mb-4 flex items-start justify-between gap-3 border-b border-[#E5DEC9] pb-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#5C6660]">
                  Seleccionar sabor
                </p>
                <h3
                  id="juice-flavor-picker-title"
                  className="text-base font-bold text-[#1F2421]"
                >
                  {juicePickerProduct.name}
                </h3>
                <p className="mt-0.5 text-sm font-bold text-[#C83E2B] tabular-nums">
                  {formatCop(juicePickerProduct.price_cop)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setJuicePickerProduct(null)}
                aria-label="Cerrar selector de sabor"
                className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-xl border border-[#E5DEC9] bg-[#F4EFE6] text-[#5C6660] hover:text-[#1F2421]"
              >
                <IconX width={18} height={18} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {(juiceFlavors.length > 0 ? juiceFlavors : DEFAULT_JUICE_FLAVORS).map(
                (flavor) => {
                  const flavorWarnings =
                    juicePickerProduct.flavor_warnings?.[flavor] ?? [];
                  return (
                    <button
                      key={flavor}
                      type="button"
                      onClick={() => handleAddJuiceProduct(juicePickerProduct, flavor)}
                      className={`flex min-h-12 flex-col items-center justify-center gap-1 rounded-xl border px-3 py-2.5 text-center text-sm font-bold transition active:scale-[0.98] ${
                        flavorWarnings.length > 0
                          ? 'border-[#D97706]/50 bg-[#FEF6E7] text-[#1F2421] hover:border-[#D97706]'
                          : 'border-[#E5DEC9] bg-[#FAF7F2] text-[#1F2421] hover:border-[#C83E2B] hover:bg-[#FDF2F0] hover:text-[#C83E2B]'
                      }`}
                    >
                      <span>{flavor}</span>
                      {flavorWarnings.length > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-white px-1.5 py-0.5 text-[10px] font-bold text-[#B45309]">
                          <IconAlert width={10} height={10} />
                          <span>{flavorWarnings.join(', ')}</span>
                        </span>
                      )}
                    </button>
                  );
                }
              )}
            </div>
          </div>
        </div>
      )}

      {pizzaModalState && pizzaConfig && (
        <CombinedPizzaModal
          pizzaProducts={pizzaProducts}
          pantalonProducts={pantalonProducts}
          pizzaConfig={pizzaConfig}
          initialProduct={pizzaModalState.product}
          initialMode={pizzaModalState.mode}
          onAddPizza={handleAddConfiguredPizza}
          onClose={() => setPizzaModalState(null)}
        />
      )}
    </div>
  );
}
