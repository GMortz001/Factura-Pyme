import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../services/api';
import type { MenuCategory, MenuIngredient, MenuProduct } from '../types';
import { formatCop } from '../utils/format';
import { IconAlert, IconRefresh, IconSearch } from './Icons';

export function MenuAvailabilityPanel() {
  const [activeTab, setActiveTab] = useState<'PRODUCTS' | 'INGREDIENTS'>('PRODUCTS');
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [ingredients, setIngredients] = useState<MenuIngredient[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyUnavailable, setOnlyUnavailable] = useState(false);
  const [busyProductId, setBusyProductId] = useState<number | null>(null);
  const [busyIngredientId, setBusyIngredientId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [menuRes, ingredientsRes] = await Promise.all([
        api.getManageMenu(),
        api
          .getIngredients()
          .catch((): { ingredients: MenuIngredient[] } => ({ ingredients: [] })),
      ]);
      setCategories(Array.isArray(menuRes?.categories) ? menuRes.categories : []);
      const resolvedIngredients =
        Array.isArray(ingredientsRes?.ingredients) && ingredientsRes.ingredients.length > 0
          ? ingredientsRes.ingredients
          : Array.isArray(menuRes?.ingredients)
            ? menuRes.ingredients
            : [];
      setIngredients(resolvedIngredients);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo cargar el catálogo.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.getManageMenu(),
      api
        .getIngredients()
        .catch((): { ingredients: MenuIngredient[] } => ({ ingredients: [] })),
    ])
      .then(([menuRes, ingredientsRes]) => {
        if (!active) return;
        setCategories(Array.isArray(menuRes?.categories) ? menuRes.categories : []);
        const resolvedIngredients =
          Array.isArray(ingredientsRes?.ingredients) && ingredientsRes.ingredients.length > 0
            ? ingredientsRes.ingredients
            : Array.isArray(menuRes?.ingredients)
              ? menuRes.ingredients
              : [];
        setIngredients(resolvedIngredients);
        setErrorMsg(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setErrorMsg(
          err instanceof Error ? err.message : 'No se pudo cargar el catálogo.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  async function handleToggleProduct(product: MenuProduct): Promise<void> {
    setBusyProductId(product.id);
    setErrorMsg(null);
    try {
      const { product: updated } = await api.setProductAvailability(
        product.id,
        !product.is_available
      );
      setCategories((prev) =>
        prev.map((cat) => ({
          ...cat,
          products: cat.products.map((p) => (p.id === updated.id ? updated : p)),
        }))
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo actualizar la disponibilidad.'
      );
    } finally {
      setBusyProductId(null);
    }
  }

  async function handleToggleIngredient(ingredient: MenuIngredient): Promise<void> {
    setBusyIngredientId(ingredient.id);
    setErrorMsg(null);
    try {
      const { ingredient: updated } = await api.setIngredientAvailability(
        ingredient.id,
        !ingredient.is_available
      );
      setIngredients((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item))
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'No se pudo actualizar la disponibilidad del ingrediente.'
      );
    } finally {
      setBusyIngredientId(null);
    }
  }

  const unavailableProductsCount = useMemo(
    () =>
      categories.reduce(
        (sum, cat) => sum + cat.products.filter((p) => !p.is_available).length,
        0
      ),
    [categories]
  );

  const unavailableIngredientsCount = useMemo(
    () => ingredients.filter((i) => !i.is_available).length,
    [ingredients]
  );

  const filteredCategories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return categories
      .map((cat) => {
        const items = cat.products.filter((p) => {
          if (onlyUnavailable && p.is_available) return false;
          if (q.length > 0 && !p.name.toLowerCase().includes(q)) return false;
          return true;
        });
        if (items.length === 0) return null;
        return { ...cat, products: items };
      })
      .filter((c): c is MenuCategory => c !== null);
  }, [categories, searchQuery, onlyUnavailable]);

  const groupedIngredients = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const map = new Map<string, MenuIngredient[]>();
    for (const ing of ingredients) {
      if (onlyUnavailable && ing.is_available) continue;
      if (q.length > 0) {
        const haystack = `${ing.name} ${ing.category_label} ${ing.affected_products.join(' ')}`.toLowerCase();
        if (!haystack.includes(q)) continue;
      }
      const list = map.get(ing.category_label) ?? [];
      list.push(ing);
      map.set(ing.category_label, list);
    }
    return Array.from(map.entries()).map(([label, items]) => ({ label, items }));
  }, [ingredients, searchQuery, onlyUnavailable]);

  if (loading) {
    return (
      <div className="pos-card rounded-2xl p-10 text-center text-sm font-semibold text-[#6B7280]">
        Cargando carta e ingredientes del restaurante...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="pos-card space-y-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-[#111827]">
              Control de Agotados
            </h3>
            <p className="text-xs font-medium text-[#6B7280]">
              {activeTab === 'PRODUCTS'
                ? 'Los productos marcados como agotados se ocultan al instante en Mesero.'
                : 'Al agotar un ingrediente, el producto sigue disponible con aviso "Sin ..." en Mesero y KDS.'}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] px-3.5 text-xs font-semibold text-[#111827] hover:bg-[#E5E7EB]"
          >
            <IconRefresh width={14} height={14} />
            <span>Recargar</span>
          </button>
        </div>

        {/* Pestañas Productos / Ingredientes */}
        <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] p-1">
          <button
            type="button"
            onClick={() => {
              setActiveTab('PRODUCTS');
              setSearchQuery('');
              setOnlyUnavailable(false);
            }}
            className={`min-h-11 rounded-lg px-3 text-xs font-bold transition sm:text-sm ${
              activeTab === 'PRODUCTS'
                ? 'bg-white text-[#111827] shadow-xs'
                : 'text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            Productos
            {unavailableProductsCount > 0 && (
              <span className="ml-1.5 rounded-md bg-[#FEF2F2] px-1.5 py-0.5 text-[11px] font-bold text-[#B91C1C]">
                {unavailableProductsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('INGREDIENTS');
              setSearchQuery('');
              setOnlyUnavailable(false);
            }}
            className={`min-h-11 rounded-lg px-3 text-xs font-bold transition sm:text-sm ${
              activeTab === 'INGREDIENTS'
                ? 'bg-white text-[#111827] shadow-xs'
                : 'text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            Ingredientes
            {unavailableIngredientsCount > 0 && (
              <span className="ml-1.5 rounded-md bg-[#FEF6E7] px-1.5 py-0.5 text-[11px] font-bold text-[#B45309]">
                {unavailableIngredientsCount}
              </span>
            )}
          </button>
        </div>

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
              placeholder={
                activeTab === 'PRODUCTS'
                  ? 'Buscar producto...'
                  : 'Buscar ingrediente o producto afectado (ej: Guacamole, Muy Nuestra)...'
              }
              className="min-h-12 w-full rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] pl-10 pr-4 text-sm font-medium text-[#111827] placeholder:text-[#9CA3AF] focus:border-[#111827] focus:bg-white focus:outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() => setOnlyUnavailable((prev) => !prev)}
            className={`min-h-12 shrink-0 rounded-xl border px-4 text-sm font-semibold transition ${
              onlyUnavailable
                ? 'border-[#B91C1C] bg-[#FEF2F2] text-[#B91C1C]'
                : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:text-[#111827]'
            }`}
          >
            Solo agotados (
            {activeTab === 'PRODUCTS'
              ? unavailableProductsCount
              : unavailableIngredientsCount}
            )
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] p-3.5 text-sm font-semibold text-[#B91C1C]">
          {errorMsg}
        </div>
      )}

      {activeTab === 'PRODUCTS' ? (
        filteredCategories.length === 0 ? (
          <div className="pos-card rounded-2xl p-10 text-center text-sm font-semibold text-[#6B7280]">
            {onlyUnavailable
              ? 'Todos los productos de la carta están disponibles.'
              : 'No se encontraron productos con esa búsqueda.'}
          </div>
        ) : (
          <div className="space-y-4">
            {filteredCategories.map((cat) => (
              <div key={cat.id} className="pos-card rounded-2xl p-4">
                <h4 className="mb-2.5 border-b border-[#E5E7EB] pb-2 text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                  {cat.name}
                </h4>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {cat.products.map((product) => {
                    const isBusy = busyProductId === product.id;
                    return (
                      <div
                        key={product.id}
                        className={`flex items-center justify-between gap-2 rounded-xl border p-3 transition ${
                          product.is_available
                            ? 'border-[#E5E7EB] bg-[#F3F4F6]'
                            : 'border-[#B91C1C]/30 bg-[#FEF2F2]/70'
                        }`}
                      >
                        <div className="min-w-0">
                          <p
                            className={`truncate text-sm font-bold ${
                              product.is_available
                                ? 'text-[#111827]'
                                : 'text-[#B91C1C] line-through'
                            }`}
                          >
                            {product.name}
                          </p>
                          <p className="text-xs font-semibold text-[#6B7280] tabular-nums">
                            {formatCop(product.price_cop)}
                          </p>
                          {(product.missing_ingredients?.length ?? 0) > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {product.missing_ingredients?.map((badge) => (
                                <span
                                  key={badge}
                                  className="inline-flex items-center gap-1 rounded-md border border-[#D97706]/35 bg-[#FEF6E7] px-1.5 py-0.5 text-[10px] font-bold text-[#B45309]"
                                >
                                  <IconAlert width={10} height={10} />
                                  <span>{badge}</span>
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleProduct(product)}
                          className={`min-h-11 shrink-0 rounded-xl px-3 text-xs font-bold transition disabled:opacity-50 ${
                            product.is_available
                              ? 'bg-[#1B7A56] text-white hover:bg-[#156245]'
                              : 'bg-[#B91C1C] text-white hover:bg-[#991B1B]'
                          }`}
                        >
                          {product.is_available ? 'Disponible' : 'Agotado'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )
      ) : groupedIngredients.length === 0 ? (
        <div className="pos-card rounded-2xl p-10 text-center text-sm font-semibold text-[#6B7280]">
          {onlyUnavailable
            ? 'Todos los ingredientes están disponibles.'
            : 'No se encontraron ingredientes con esa búsqueda.'}
        </div>
      ) : (
        <div className="space-y-4">
          {groupedIngredients.map((group) => (
            <div key={group.label} className="pos-card rounded-2xl p-4">
              <h4 className="mb-2.5 border-b border-[#E5E7EB] pb-2 text-xs font-bold uppercase tracking-wider text-[#6B7280]">
                {group.label}
              </h4>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {group.items.map((ing) => {
                  const isBusy = busyIngredientId === ing.id;
                  return (
                    <div
                      key={ing.id}
                      className={`flex items-start justify-between gap-2.5 rounded-xl border p-3.5 transition ${
                        ing.is_available
                          ? 'border-[#E5E7EB] bg-[#F3F4F6]'
                          : 'border-[#D97706]/45 bg-[#FEF6E7]/80'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-sm font-bold text-[#111827]">{ing.name}</p>
                          {!ing.is_available && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-[#D97706]/40 bg-white px-1.5 py-0.5 text-[10px] font-bold text-[#B45309]">
                              <IconAlert width={10} height={10} />
                              <span>{ing.warning_badge}</span>
                            </span>
                          )}
                        </div>
                        {ing.affected_products.length > 0 && (
                          <p className="text-[11px] font-medium leading-snug text-[#6B7280]">
                            Afecta: {ing.affected_products.join(', ')}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleIngredient(ing)}
                        className={`min-h-11 shrink-0 rounded-xl px-3 text-xs font-bold transition disabled:opacity-50 ${
                          ing.is_available
                            ? 'bg-[#1B7A56] text-white hover:bg-[#156245]'
                            : 'bg-[#D97706] text-white hover:bg-[#B45309]'
                        }`}
                      >
                        {ing.is_available ? 'Disponible' : 'Agotado'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
