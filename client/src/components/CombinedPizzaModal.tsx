import { useMemo, useRef, useState } from 'react';
import { useBackHandler } from '../hooks/useBackHandler';
import type { MenuProduct, PizzaConfig, PizzaSizePricing } from '../types';
import { formatCop } from '../utils/format';
import { detectPizzaSizeKey, isPizzaPantalonProduct } from '../utils/menuTaxonomy';
import { IconAlert, IconCheck, IconPlus, IconSearch, IconX } from './Icons';

export interface PizzaBuilderSelection {
  product: MenuProduct;
  flavors: string[];
  cheeseBorder: boolean;
  additions: string[];
  displayLabel: string;
  unitPriceCop: number;
  notes: string;
}

interface CombinedPizzaModalProps {
  pizzaProducts: readonly MenuProduct[];
  pantalonProducts: readonly MenuProduct[];
  pizzaConfig: PizzaConfig;
  initialProduct?: MenuProduct | null;
  initialMode?: 'PIZZA' | 'PANTALON';
  onAddPizza: (selection: PizzaBuilderSelection) => void;
  onClose: () => void;
}

interface PizzaAdditionEntry {
  name: string;
  /** Lista vacía significa "Toda la pizza"; de lo contrario, aplica solo a los sabores indicados */
  targetFlavors: string[];
}

function formatAdditionEntry(
  entry: PizzaAdditionEntry,
  isMultiFlavor: boolean
): string {
  if (!isMultiFlavor) {
    return entry.name;
  }
  if (entry.targetFlavors.length === 0) {
    return `${entry.name} (Toda la pizza)`;
  }
  if (entry.targetFlavors.length === 1) {
    return `${entry.name} (solo en ${entry.targetFlavors[0]})`;
  }
  return `${entry.name} (en ${entry.targetFlavors.join(' y ')})`;
}

const DEFAULT_QUICK_ADDITIONS: readonly string[] = [
  'Extra Queso',
  'Tocineta',
  'Champiñones',
  'Pollo',
  'Peperoni',
  'Maíz Tierno',
  'Jamón',
  'Piña',
  'Jalapeños',
  'Carne Desmechada',
];

const PIZZA_QUICK_NOTES: readonly string[] = [
  'Masa más crocante',
  'Masa más blanda',
  'Masa delgada',
  'Sin cebolla',
  'Sin piña',
  'Sin aceitunas',
];

export function CombinedPizzaModal({
  pizzaProducts,
  pantalonProducts,
  pizzaConfig,
  initialProduct,
  initialMode,
  onAddPizza,
  onClose,
}: CombinedPizzaModalProps) {
  const defaultIsPantalon =
    initialMode === 'PANTALON' ||
    (initialProduct ? isPizzaPantalonProduct(initialProduct.name) : false);

  const detectedInitialSize = initialProduct
    ? detectPizzaSizeKey(initialProduct.name)
    : null;

  const [mode, setMode] = useState<'PIZZA' | 'PANTALON'>(
    defaultIsPantalon ? 'PANTALON' : 'PIZZA'
  );
  const [selectedSize, setSelectedSize] = useState<PizzaSizePricing['size']>(
    detectedInitialSize ?? (defaultIsPantalon ? 'Personal' : 'Mediana')
  );
  const [selectedFlavors, setSelectedFlavors] = useState<string[]>([]);
  const [flavorSearch, setFlavorSearch] = useState('');
  const [cheeseBorder, setCheeseBorder] = useState(false);
  const [selectedAdditions, setSelectedAdditions] = useState<PizzaAdditionEntry[]>([]);
  const [showAdditionsPanel, setShowAdditionsPanel] = useState(false);
  const [additionTargetFlavors, setAdditionTargetFlavors] = useState<string[]>([]);
  const [customAdditionText, setCustomAdditionText] = useState('');
  const [extraNote, setExtraNote] = useState('');
  const additionInputRef = useRef<HTMLInputElement | null>(null);

  useBackHandler(true, onClose);

  const quickAdditions = useMemo(
    () =>
      pizzaConfig.additions && pizzaConfig.additions.length > 0
        ? pizzaConfig.additions
        : DEFAULT_QUICK_ADDITIONS,
    [pizzaConfig.additions]
  );

  const availableSizes = useMemo(() => {
    if (mode === 'PANTALON') {
      return pizzaConfig.sizes.filter((s) => s.allows_pantalon);
    }
    return pizzaConfig.sizes;
  }, [mode, pizzaConfig.sizes]);

  const activeSizePricing = useMemo(() => {
    const found = availableSizes.find((s) => s.size === selectedSize);
    return found ?? availableSizes[0]!;
  }, [availableSizes, selectedSize]);

  const maxAllowedFlavors = mode === 'PANTALON' ? 1 : 4;

  const filteredFlavors = useMemo(() => {
    const q = flavorSearch.trim().toLowerCase();
    if (q.length === 0) return pizzaConfig.flavors;
    return pizzaConfig.flavors.filter((f) => f.toLowerCase().includes(q));
  }, [pizzaConfig.flavors, flavorSearch]);

  const matchedBaseProduct = useMemo(() => {
    const pool = mode === 'PANTALON' ? pantalonProducts : pizzaProducts;
    return (
      pool.find((p) => detectPizzaSizeKey(p.name) === activeSizePricing.size) ??
      pool[0] ??
      null
    );
  }, [mode, pantalonProducts, pizzaProducts, activeSizePricing.size]);

  function syncAdditionsWithFlavors(nextFlavors: string[]): void {
    const allowed = new Set(nextFlavors);
    if (nextFlavors.length === 0) {
      setShowAdditionsPanel(false);
      setAdditionTargetFlavors([]);
      setSelectedAdditions([]);
      return;
    }
    setAdditionTargetFlavors((prev) => {
      const filtered = prev.filter((f) => allowed.has(f));
      return filtered.length >= nextFlavors.length ? [] : filtered;
    });
    setSelectedAdditions((prev) =>
      prev.map((entry) => {
        if (entry.targetFlavors.length === 0) return entry;
        const filtered = entry.targetFlavors.filter((f) => allowed.has(f));
        return {
          ...entry,
          targetFlavors: filtered.length >= nextFlavors.length ? [] : filtered,
        };
      })
    );
  }

  function handleChangeMode(nextMode: 'PIZZA' | 'PANTALON'): void {
    setMode(nextMode);
    if (nextMode === 'PANTALON') {
      if (selectedSize !== 'Personal' && selectedSize !== 'Pequeña') {
        setSelectedSize('Personal');
      }
      const sliced = selectedFlavors.slice(0, 1);
      setSelectedFlavors(sliced);
      syncAdditionsWithFlavors(sliced);
    }
  }

  function handleToggleFlavor(flavor: string): void {
    let nextFlavors: string[];
    if (mode === 'PANTALON') {
      nextFlavors = selectedFlavors[0] === flavor ? [] : [flavor];
    } else if (selectedFlavors.includes(flavor)) {
      nextFlavors = selectedFlavors.filter((f) => f !== flavor);
    } else if (selectedFlavors.length >= maxAllowedFlavors) {
      nextFlavors = [...selectedFlavors.slice(0, maxAllowedFlavors - 1), flavor];
    } else {
      nextFlavors = [...selectedFlavors, flavor];
    }
    setSelectedFlavors(nextFlavors);
    syncAdditionsWithFlavors(nextFlavors);
  }

  function handleClearFlavors(): void {
    setSelectedFlavors([]);
    syncAdditionsWithFlavors([]);
  }

  function handleToggleAdditionTarget(flavor: string): void {
    setAdditionTargetFlavors((prev) => {
      const next = prev.includes(flavor)
        ? prev.filter((f) => f !== flavor)
        : [...prev, flavor];
      // Si selecciona todos los sabores de la pizza, equivale a "Toda la pizza"
      if (next.length >= selectedFlavors.length) {
        return [];
      }
      return next;
    });
  }

  function handleAddNamedAddition(rawName: string): void {
    if (selectedFlavors.length === 0) return;
    const clean = rawName.trim();
    if (clean.length === 0) return;
    const isMulti = selectedFlavors.length > 1;
    const normalizedTargets =
      isMulti &&
      additionTargetFlavors.length > 0 &&
      additionTargetFlavors.length < selectedFlavors.length
        ? [...additionTargetFlavors]
        : [];
    setSelectedAdditions((prev) => {
      if (prev.length >= 10) return prev;
      return [...prev, { name: clean, targetFlavors: normalizedTargets }];
    });
  }

  function handleSubmitCustomAddition(): void {
    const clean = customAdditionText.trim();
    if (clean.length === 0) return;
    handleAddNamedAddition(clean);
    setCustomAdditionText('');
    additionInputRef.current?.focus();
  }

  function handleRemoveAdditionAt(index: number): void {
    setSelectedAdditions((prev) => prev.filter((_, i) => i !== index));
  }

  function handleOpenAdditionsPanel(): void {
    if (selectedFlavors.length === 0) return;
    setShowAdditionsPanel((prev) => {
      const next = !prev;
      if (next) {
        setTimeout(() => additionInputRef.current?.focus(), 0);
      }
      return next;
    });
  }

  function handleAppendQuickNote(note: string): void {
    setExtraNote((prev) => {
      const clean = prev.trim();
      if (clean.toLowerCase().includes(note.toLowerCase())) return prev;
      return clean.length > 0 ? `${clean}, ${note}` : note;
    });
  }

  const basePriceCop =
    matchedBaseProduct?.price_cop ?? activeSizePricing.base_price_cop;
  const borderExtraCop = cheeseBorder ? activeSizePricing.cheese_border_cop : 0;
  const additionsExtraCop =
    selectedAdditions.length * activeSizePricing.addition_cop;
  const finalUnitPriceCop = basePriceCop + borderExtraCop + additionsExtraCop;

  const canConfirm =
    matchedBaseProduct !== null &&
    selectedFlavors.length >= 1 &&
    selectedFlavors.length <= maxAllowedFlavors;

  function handleConfirm(): void {
    if (!canConfirm || !matchedBaseProduct) return;

    const isMultiFlavor = selectedFlavors.length > 1;
    const formattedAdditions = selectedAdditions.map((entry) =>
      formatAdditionEntry(entry, isMultiFlavor)
    );

    const extras: string[] = [];
    if (cheeseBorder) extras.push('Borde Queso');
    if (formattedAdditions.length > 0) {
      extras.push(
        formattedAdditions.length === 1
          ? `Adición: ${formattedAdditions[0]}`
          : `Adiciones: ${formattedAdditions.join(', ')}`
      );
    }

    const displayLabel = `${matchedBaseProduct.name} (${selectedFlavors.join(' / ')})${
      extras.length > 0 ? ` + ${extras.join(' + ')}` : ''
    }`;

    onAddPizza({
      product: matchedBaseProduct,
      flavors: selectedFlavors,
      cheeseBorder,
      additions: formattedAdditions,
      displayLabel,
      unitPriceCop: finalUnitPriceCop,
      notes: extraNote.trim(),
    });
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/25 backdrop-blur-md p-3 sm:items-center sm:p-5">
      <div className="pos-card animate-sheet max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl p-5">
        <div className="mb-4 flex items-start justify-between gap-3 border-b border-[#E5E7EB] pb-3.5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              Estación Pizzería
            </p>
            <h3 className="text-lg font-bold text-[#111827]">
              {mode === 'PANTALON'
                ? 'Pizza Pantalón (1 único sabor)'
                : 'Configurar Pizza (1 a 4 sabores sin recargo)'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:bg-[#E5E7EB] hover:text-[#111827]"
          >
            <IconX width={18} height={18} />
          </button>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-1">
            <button
              type="button"
              onClick={() => handleChangeMode('PIZZA')}
              className={`min-h-12 rounded-lg text-sm font-bold transition ${
                mode === 'PIZZA'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Pizza (1 a 4 sabores)
            </button>
            <button
              type="button"
              onClick={() => handleChangeMode('PANTALON')}
              className={`min-h-12 rounded-lg text-sm font-bold transition ${
                mode === 'PANTALON'
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#6B7280] hover:text-[#111827]'
              }`}
            >
              Pizza Pantalón (1 sabor)
            </button>
          </div>

          <div>
            <label className="mb-2 block text-xs font-bold uppercase tracking-wider text-[#6B7280]">
              1. Tamaño{' '}
              {mode === 'PANTALON'
                ? '(Personal o Pequeña)'
                : '(Sin recargo por combinar sabores)'}
            </label>
            <div
              className={`grid gap-2 ${
                mode === 'PANTALON'
                  ? 'grid-cols-2'
                  : 'grid-cols-2 sm:grid-cols-5'
              }`}
            >
              {availableSizes.map((spec) => {
                const active = activeSizePricing.size === spec.size;
                return (
                  <button
                    key={spec.size}
                    type="button"
                    onClick={() => setSelectedSize(spec.size)}
                    className={`flex min-h-16 flex-col justify-between rounded-xl border p-2.5 text-left transition ${
                      active
                        ? 'border-[#111827] bg-[#111827] text-white'
                        : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#111827] hover:border-[#111827]/40'
                    }`}
                  >
                    <span className="text-sm font-bold leading-tight">
                      {spec.size}
                    </span>
                    <div>
                      <span
                        className={`block text-xs font-bold tabular-nums ${
                          active ? 'text-white' : 'text-[#111827]'
                        }`}
                      >
                        {formatCop(spec.base_price_cop)}
                      </span>
                      <span
                        className={`block text-[11px] font-medium ${
                          active ? 'text-white/75' : 'text-[#6B7280]'
                        }`}
                      >
                        {spec.slices} porc.
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                2. Sabores{' '}
                {mode === 'PANTALON'
                  ? '(elige 1 sabor)'
                  : `(${selectedFlavors.length}/4)`}
              </label>

              {selectedFlavors.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearFlavors}
                  className="text-xs font-semibold text-[#B91C1C] underline"
                >
                  Limpiar
                </button>
              )}
            </div>

            {selectedFlavors.length > 0 && (
              <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#1B7A56]/25 bg-[#ECF8F2] p-2.5">
                {selectedFlavors.map((flavor, idx) => (
                  <button
                    key={flavor}
                    type="button"
                    onClick={() => handleToggleFlavor(flavor)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B7A56] px-2.5 py-1 text-xs font-semibold text-white"
                  >
                    <span>
                      {idx + 1}. {flavor}
                    </span>
                    <IconX width={12} height={12} />
                  </button>
                ))}
              </div>
            )}

            <div className="relative">
              <IconSearch
                width={16}
                height={16}
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
              />
              <input
                type="search"
                value={flavorSearch}
                onChange={(e) => setFlavorSearch(e.target.value)}
                placeholder="Buscar entre los 24 sabores..."
                className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] pl-10 pr-3.5 text-sm font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="grid max-h-52 grid-cols-2 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-3">
              {filteredFlavors.map((flavor) => {
                const chosen = selectedFlavors.includes(flavor);
                const flavorWarnings = pizzaConfig.flavor_warnings?.[flavor] ?? [];
                const flavorRecipe = pizzaConfig.flavor_recipes?.[flavor] ?? [];
                return (
                  <button
                    key={flavor}
                    type="button"
                    onClick={() => handleToggleFlavor(flavor)}
                    className={`flex min-h-12 flex-col items-start justify-center gap-1 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition sm:text-sm ${
                      chosen
                        ? 'border-[#1B7A56] bg-[#ECF8F2] text-[#1B7A56]'
                        : flavorWarnings.length > 0
                          ? 'border-[#D97706]/40 bg-[#FEF6E7]/50 text-[#111827] hover:border-[#D97706]'
                          : 'border-[#E5E7EB] bg-white text-[#111827] hover:border-[#111827]/40'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1.5">
                      <span className="truncate">{flavor}</span>
                      {chosen && <IconCheck width={15} height={15} className="shrink-0" />}
                    </div>
                    {flavorRecipe.length > 0 && (
                      <span className="line-clamp-2 text-[10px] font-medium leading-tight text-[#6B7280]">
                        {flavorRecipe.join(', ')}
                      </span>
                    )}
                    {flavorWarnings.length > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-md bg-[#FEF6E7] px-1.5 py-0.5 text-[10px] font-bold text-[#B45309]">
                        <IconAlert width={10} height={10} />
                        <span>{flavorWarnings.join(', ')}</span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setCheeseBorder((prev) => !prev)}
              className={`flex min-h-14 items-center justify-between rounded-xl border px-4 py-2.5 text-left transition ${
                cheeseBorder
                  ? 'border-[#1B7A56] bg-[#ECF8F2] text-[#111827]'
                  : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#111827] hover:border-[#111827]/40'
              }`}
            >
              <div>
                <p className="text-sm font-bold">Borde de Queso</p>
                <p className="text-xs font-semibold text-[#6B7280] tabular-nums">
                  +{formatCop(activeSizePricing.cheese_border_cop)}
                </p>
              </div>
              <span
                className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                  cheeseBorder
                    ? 'bg-[#1B7A56] text-white'
                    : 'border border-[#E5E7EB] bg-white text-[#6B7280]'
                }`}
              >
                {cheeseBorder ? 'Sí' : 'No'}
              </span>
            </button>

            <button
              type="button"
              disabled={selectedFlavors.length === 0}
              onClick={handleOpenAdditionsPanel}
              className={`flex min-h-14 items-center justify-between rounded-xl border px-4 py-2.5 text-left transition ${
                selectedFlavors.length === 0
                  ? 'cursor-not-allowed border-[#E5E7EB] bg-[#F3F4F6] text-[#9CA3AF]'
                  : selectedAdditions.length > 0 || showAdditionsPanel
                    ? 'border-[#1B7A56] bg-[#ECF8F2] text-[#111827]'
                    : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#111827] hover:border-[#111827]/40'
              }`}
            >
              <div>
                <p className="text-sm font-bold">Adiciones</p>
                <p className="text-xs font-semibold text-[#6B7280] tabular-nums">
                  {selectedFlavors.length === 0
                    ? 'Elige al menos 1 sabor primero'
                    : `+${formatCop(activeSizePricing.addition_cop)} c/u`}
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold ${
                  selectedFlavors.length === 0
                    ? 'border border-[#E5E7EB] bg-white text-[#9CA3AF]'
                    : selectedAdditions.length > 0
                      ? 'bg-[#1B7A56] text-white'
                      : 'border border-[#E5E7EB] bg-white text-[#111827]'
                }`}
              >
                <IconPlus width={13} height={13} />
                <span>
                  {selectedAdditions.length > 0
                    ? `${selectedAdditions.length} elegida${selectedAdditions.length === 1 ? '' : 's'}`
                    : 'Agregar'}
                </span>
              </span>
            </button>
          </div>

          {selectedFlavors.length > 0 &&
            (showAdditionsPanel || selectedAdditions.length > 0) && (
            <div className="space-y-3 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                  ¿Qué adición desea el cliente? (+
                  {formatCop(activeSizePricing.addition_cop)} c/u)
                </p>
                {selectedAdditions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedAdditions([])}
                    className="text-xs font-semibold text-[#B91C1C] underline"
                  >
                    Quitar todas
                  </button>
                )}
              </div>

              {selectedFlavors.length > 1 && (
                <div className="space-y-1.5 rounded-xl border border-[#E5E7EB] bg-white p-2.5">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#6B7280]">
                    Aplicar próxima adición a:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setAdditionTargetFlavors([])}
                      className={`min-h-9 rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                        additionTargetFlavors.length === 0
                          ? 'border-[#111827] bg-[#111827] text-white'
                          : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:border-[#111827]/40 hover:text-[#111827]'
                      }`}
                    >
                      Toda la pizza ({selectedFlavors.length} sabores)
                    </button>
                    {selectedFlavors.map((flavor) => {
                      const activeTarget = additionTargetFlavors.includes(flavor);
                      return (
                        <button
                          key={flavor}
                          type="button"
                          onClick={() => handleToggleAdditionTarget(flavor)}
                          className={`inline-flex min-h-9 items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                            activeTarget
                              ? 'border-[#1B7A56] bg-[#ECF8F2] text-[#1B7A56]'
                              : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:border-[#111827]/40 hover:text-[#111827]'
                          }`}
                        >
                          {activeTarget && <IconCheck width={12} height={12} />}
                          <span>Solo {flavor}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {selectedAdditions.length > 0 && (
                <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#1B7A56]/25 bg-white p-2.5">
                  {selectedAdditions.map((entry, idx) => (
                    <button
                      key={`${entry.name}-${idx}`}
                      type="button"
                      onClick={() => handleRemoveAdditionAt(idx)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B7A56] px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#156345]"
                    >
                      <span>
                        {formatAdditionEntry(entry, selectedFlavors.length > 1)}
                      </span>
                      <span className="text-white/80 tabular-nums">
                        +{formatCop(activeSizePricing.addition_cop)}
                      </span>
                      <IconX width={12} height={12} />
                    </button>
                  ))}
                </div>
              )}

              <div className="flex gap-2">
                <input
                  ref={additionInputRef}
                  type="text"
                  value={customAdditionText}
                  onChange={(e) => setCustomAdditionText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSubmitCustomAddition();
                    }
                  }}
                  placeholder="Escribe cualquier adición (ej: Tocineta, Maíz, Salami)..."
                  maxLength={60}
                  className="min-h-12 flex-1 rounded-xl border border-[#E5E7EB] bg-white px-3.5 text-sm font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={
                    customAdditionText.trim().length === 0 ||
                    selectedAdditions.length >= 10
                  }
                  onClick={handleSubmitCustomAddition}
                  className="inline-flex min-h-12 shrink-0 items-center gap-1.5 rounded-xl border border-[#111827] bg-[#111827] px-4 text-xs font-bold text-white transition hover:bg-[#1F2937] disabled:cursor-not-allowed disabled:border-[#E5E7EB] disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF] sm:text-sm"
                >
                  <IconPlus width={15} height={15} />
                  <span>Añadir</span>
                </button>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-[#6B7280]">
                  Opciones rápidas (toca para sumar):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {quickAdditions.map((option) => (
                    <button
                      key={option}
                      type="button"
                      disabled={selectedAdditions.length >= 10}
                      onClick={() => handleAddNamedAddition(option)}
                      className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#111827] transition hover:border-[#1B7A56] hover:bg-[#ECF8F2] hover:text-[#1B7A56] disabled:opacity-40"
                    >
                      + {option}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <label className="block text-xs font-bold uppercase tracking-wider text-[#6B7280]">
              3. Notas opcionales (cocción, alergias o quitar ingredientes)
            </label>
            <input
              type="text"
              value={extraNote}
              onChange={(e) => setExtraNote(e.target.value)}
              placeholder="Ej: Masa más crocante, alergia a..., sin cebolla..."
              className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-sm text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:bg-white focus:outline-none"
            />
            <div className="flex flex-wrap gap-1.5">
              {PIZZA_QUICK_NOTES.map((note) => (
                <button
                  key={note}
                  type="button"
                  onClick={() => handleAppendQuickNote(note)}
                  className="rounded-lg border border-[#E5E7EB] bg-[#F3F4F6] px-2.5 py-1.5 text-xs font-semibold text-[#6B7280] hover:border-[#111827]/40 hover:text-[#111827]"
                >
                  + {note}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] pt-4">
            <div>
              <span className="block text-xs font-medium text-[#6B7280]">
                Total pizza
              </span>
              <span className="text-2xl font-bold text-[#111827] tabular-nums">
                {formatCop(finalUnitPriceCop)}
              </span>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-12 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-4 text-sm font-semibold text-[#6B7280] hover:bg-[#E5E7EB]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={!canConfirm}
                onClick={handleConfirm}
                className="min-h-12 rounded-xl bg-[#C83E2B] px-5 text-sm font-bold text-white transition hover:bg-[#B03221] disabled:cursor-not-allowed disabled:bg-[#E5E7EB] disabled:text-[#9CA3AF]"
              >
                Agregar a la ronda
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
