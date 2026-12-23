import { useBackHandler } from '../hooks/useBackHandler';
import type { MenuCategory, MenuProduct } from '../types';
import {
  MENU_FILTER_GROUPS,
  resolveCategoryFilterGroup,
  type MenuFilterGroup,
} from '../utils/menuTaxonomy';
import { IconX } from './Icons';

interface MenuFilterModalProps {
  activeFilter: MenuFilterGroup;
  categories: readonly MenuCategory[];
  products: readonly MenuProduct[];
  onSelectFilter: (group: MenuFilterGroup) => void;
  onClose: () => void;
}

export function MenuFilterModal({
  activeFilter,
  categories,
  products,
  onSelectFilter,
  onClose,
}: MenuFilterModalProps) {
  useBackHandler(true, onClose);
  const categoriesById = new Map<number, MenuCategory>();
  for (const cat of categories) {
    categoriesById.set(cat.id, cat);
  }

  const countsByGroup = new Map<MenuFilterGroup, number>();
  for (const prod of products) {
    const catName = categoriesById.get(prod.category_id)?.name ?? '';
    const group = resolveCategoryFilterGroup(catName);
    countsByGroup.set(group, (countsByGroup.get(group) ?? 0) + 1);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/25 backdrop-blur-md p-3 sm:items-center sm:p-5">
      <div className="pos-card animate-sheet max-h-[86vh] w-full max-w-2xl overflow-y-auto rounded-2xl p-5">
        <div className="mb-4 flex items-center justify-between border-b border-[#E5E7EB] pb-3.5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              Carta Buona Pizza
            </p>
            <h3 className="text-lg font-bold text-[#111827]">
              Filtrar por categoría
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] text-[#6B7280] hover:bg-[#E5E7EB] hover:text-[#111827]"
            aria-label="Cerrar filtros"
          >
            <IconX width={18} height={18} />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {MENU_FILTER_GROUPS.map((group) => {
            const isSelected = activeFilter === group.id;
            const count =
              group.id === 'ALL'
                ? products.length
                : countsByGroup.get(group.id) ?? 0;

            return (
              <button
                key={group.id}
                type="button"
                onClick={() => {
                  onSelectFilter(group.id);
                  onClose();
                }}
                className={`flex min-h-14 items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition active:scale-[0.99] ${
                  isSelected
                    ? 'border-[#111827] bg-[#111827] text-white'
                    : 'border-[#E5E7EB] bg-[#F3F4F6] text-[#111827] hover:border-[#111827]/40 hover:bg-white'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold leading-tight">{group.label}</p>
                  <p
                    className={`mt-0.5 truncate text-xs font-medium ${
                      isSelected ? 'text-white/75' : 'text-[#6B7280]'
                    }`}
                  >
                    {group.subtitle}
                  </p>
                </div>

                <span
                  className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-bold tabular-nums ${
                    isSelected
                      ? 'bg-white/15 text-white'
                      : 'border border-[#E5E7EB] bg-white text-[#6B7280]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
