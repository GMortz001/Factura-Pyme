import {
  FIXED_SERVICE_TIP_COP,
  isNaturalJuiceProduct,
  isPizzaBaseProduct,
  JUICE_FLAVORS,
  MICHELADA_SURCHARGE_COP,
  PIZZA_ADDITION_OPTIONS,
  PIZZA_FLAVOR_RECIPES,
  PIZZA_FLAVORS,
  PIZZA_SIZE_PRICING,
  type JuiceFlavor,
  type PizzaAdditionOption,
  type PizzaFlavor,
  type PizzaSizePricing,
} from '../catalogRules';
import type { DbExecutor } from '../databaseAdapter';
import { OFFICIAL_PRODUCT_NAMES } from '../seed';
import {
  AppError,
  type CategoryRow,
  type IngredientRow,
  type ProductRow,
  type Station,
} from '../types';

export interface MenuIngredientDto {
  id: number;
  name: string;
  category_label: string;
  is_available: boolean;
  sort_order: number;
  warning_badge: string;
  affected_products: string[];
}

export interface MenuProductDto {
  id: number;
  category_id: number;
  name: string;
  price_cop: number;
  station: Station;
  is_available: boolean;
  requires_kds: boolean;
  missing_ingredients: string[];
  flavor_warnings?: Record<string, string[]>;
}

export interface MenuCategoryDto {
  id: number;
  name: string;
  default_station: Station;
  sort_order: number;
  products: MenuProductDto[];
}

export interface MenuResponseDto {
  categories: MenuCategoryDto[];
  products: MenuProductDto[];
  ingredients: MenuIngredientDto[];
  juice_flavors: readonly JuiceFlavor[];
  fixed_service_tip_cop: number;
  pizza_config: {
    flavors: readonly PizzaFlavor[];
    sizes: readonly PizzaSizePricing[];
    additions: readonly PizzaAdditionOption[];
    flavor_warnings: Record<string, string[]>;
    flavor_recipes: Record<PizzaFlavor, readonly string[]>;
  };
  michelada_surcharge_cop: number;
}

export function formatMissingIngredientBadge(ingredientName: string): string {
  const clean = ingredientName.trim();
  return `Sin ${clean.toLowerCase()}`;
}

interface IngredientLinkRow {
  product_id: number;
  product_name: string;
  ingredient_id: number;
  ingredient_name: string;
  ingredient_available: number;
  flavor_name: string;
}

async function loadAllIngredientLinks(db: DbExecutor): Promise<IngredientLinkRow[]> {
  return db.all<IngredientLinkRow>(
    `SELECT
       pi.product_id,
       p.name AS product_name,
       pi.ingredient_id,
       i.name AS ingredient_name,
       i.is_available AS ingredient_available,
       pi.flavor_name
     FROM product_ingredients pi
     INNER JOIN products p ON p.id = pi.product_id
     INNER JOIN ingredients i ON i.id = pi.ingredient_id
     ORDER BY i.sort_order ASC, i.id ASC, p.name ASC, pi.flavor_name ASC`
  );
}

export async function listIngredients(db: DbExecutor): Promise<MenuIngredientDto[]> {
  const rows = await db.all<IngredientRow>(
    `SELECT id, name, category_label, is_available, sort_order
     FROM ingredients
     ORDER BY sort_order ASC, id ASC`
  );

  const links = await loadAllIngredientLinks(db);
  const affectedByIngredient = new Map<number, Set<string>>();

  for (const link of links) {
    let bucket = affectedByIngredient.get(link.ingredient_id);
    if (!bucket) {
      bucket = new Set<string>();
      affectedByIngredient.set(link.ingredient_id, bucket);
    }
    const flavor = link.flavor_name.trim();
    if (flavor.length > 0) {
      if (isPizzaBaseProduct(link.product_name)) {
        bucket.add(`Pizza ${flavor}`);
      } else if (isNaturalJuiceProduct(link.product_name)) {
        bucket.add(`Jugo / Jarra (${flavor})`);
      } else if (OFFICIAL_PRODUCT_NAMES.has(link.product_name)) {
        bucket.add(`${link.product_name} (${flavor})`);
      }
    } else if (OFFICIAL_PRODUCT_NAMES.has(link.product_name)) {
      bucket.add(link.product_name);
    }
  }

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    category_label: row.category_label,
    is_available: row.is_available === 1,
    sort_order: row.sort_order,
    warning_badge: formatMissingIngredientBadge(row.name),
    affected_products: Array.from(affectedByIngredient.get(row.id) ?? []),
  }));
}

/**
 * Resuelve los badges de ingredientes agotados ("Sin guacamole", etc.) aplicables
 * a un ítem concreto de pedido/KDS según product_id y los sabores presentes en el snapshot.
 */
export async function resolveMissingIngredientsForOrderItem(
  db: DbExecutor,
  productId: number,
  productNameSnapshot: string
): Promise<string[]> {
  const rows = await db.all<{ ingredient_name: string; flavor_name: string }>(
    `SELECT i.name AS ingredient_name, pi.flavor_name
     FROM product_ingredients pi
     INNER JOIN ingredients i ON i.id = pi.ingredient_id
     WHERE pi.product_id = ?
       AND i.is_available = 0
     ORDER BY i.sort_order ASC, i.id ASC`,
    [productId]
  );

  if (rows.length === 0) {
    return [];
  }

  const lowerSnapshot = productNameSnapshot.toLowerCase();
  const seen = new Set<string>();
  const result: string[] = [];

  for (const row of rows) {
    const flavor = row.flavor_name.trim();
    if (flavor.length === 0 || lowerSnapshot.includes(flavor.toLowerCase())) {
      const badge = formatMissingIngredientBadge(row.ingredient_name);
      if (!seen.has(badge)) {
        seen.add(badge);
        result.push(badge);
      }
    }
  }

  return result;
}

async function buildMenuResponse(
  db: DbExecutor,
  onlyAvailable: boolean
): Promise<MenuResponseDto> {
  const categoryRows = await db.all<CategoryRow>(
    `SELECT id, name, default_station, sort_order
     FROM categories
     ORDER BY sort_order ASC, id ASC`
  );

  const productRows = await db.all<ProductRow>(
    onlyAvailable
      ? `SELECT id, category_id, name, price_cop, station, is_available, requires_kds
         FROM products
         WHERE is_available = 1
         ORDER BY category_id ASC, id ASC`
      : `SELECT id, category_id, name, price_cop, station, is_available, requires_kds
         FROM products
         ORDER BY category_id ASC, id ASC`
  );

  const ingredients = await listIngredients(db);
  const allLinks = await loadAllIngredientLinks(db);

  const directWarningsByProduct = new Map<number, string[]>();
  const directWarningsSeen = new Map<number, Set<string>>();
  const flavorWarningsByProduct = new Map<number, Record<string, string[]>>();
  const globalPizzaFlavorWarnings: Record<string, string[]> = {};

  for (const link of allLinks) {
    if (link.ingredient_available !== 0) continue;
    const badge = formatMissingIngredientBadge(link.ingredient_name);
    const flavor = link.flavor_name.trim();

    if (flavor.length === 0) {
      let seen = directWarningsSeen.get(link.product_id);
      if (!seen) {
        seen = new Set<string>();
        directWarningsSeen.set(link.product_id, seen);
      }
      if (!seen.has(badge)) {
        seen.add(badge);
        const list = directWarningsByProduct.get(link.product_id) ?? [];
        list.push(badge);
        directWarningsByProduct.set(link.product_id, list);
      }
    } else {
      let prodMap = flavorWarningsByProduct.get(link.product_id);
      if (!prodMap) {
        prodMap = {};
        flavorWarningsByProduct.set(link.product_id, prodMap);
      }
      const prodFlavorList = prodMap[flavor] ?? [];
      if (!prodFlavorList.includes(badge)) {
        prodFlavorList.push(badge);
        prodMap[flavor] = prodFlavorList;
      }

      if (isPizzaBaseProduct(link.product_name)) {
        const globalList = globalPizzaFlavorWarnings[flavor] ?? [];
        if (!globalList.includes(badge)) {
          globalList.push(badge);
          globalPizzaFlavorWarnings[flavor] = globalList;
        }
      }
    }
  }

  const productsByCategory = new Map<number, MenuProductDto[]>();
  const flatProducts: MenuProductDto[] = [];

  for (const row of productRows) {
    if (!onlyAvailable && !OFFICIAL_PRODUCT_NAMES.has(row.name)) {
      continue;
    }

    const flavorWarnings =
      isPizzaBaseProduct(row.name) || isNaturalJuiceProduct(row.name)
        ? flavorWarningsByProduct.get(row.id)
        : undefined;

    const dto: MenuProductDto = {
      id: row.id,
      category_id: row.category_id,
      name: row.name,
      price_cop: row.price_cop,
      station: row.station,
      is_available: row.is_available === 1,
      requires_kds: row.requires_kds !== 0,
      missing_ingredients: directWarningsByProduct.get(row.id) ?? [],
      ...(flavorWarnings && Object.keys(flavorWarnings).length > 0
        ? { flavor_warnings: flavorWarnings }
        : {}),
    };
    flatProducts.push(dto);

    const list = productsByCategory.get(row.category_id);
    if (list) {
      list.push(dto);
    } else {
      productsByCategory.set(row.category_id, [dto]);
    }
  }

  const categories: MenuCategoryDto[] = categoryRows
    .map((cat) => ({
      id: cat.id,
      name: cat.name,
      default_station: cat.default_station,
      sort_order: cat.sort_order,
      products: productsByCategory.get(cat.id) ?? [],
    }))
    .filter((cat) => cat.products.length > 0);

  return {
    categories,
    products: flatProducts,
    ingredients,
    juice_flavors: JUICE_FLAVORS,
    fixed_service_tip_cop: FIXED_SERVICE_TIP_COP,
    pizza_config: {
      flavors: PIZZA_FLAVORS,
      sizes: PIZZA_SIZE_PRICING,
      additions: PIZZA_ADDITION_OPTIONS,
      flavor_warnings: globalPizzaFlavorWarnings,
      flavor_recipes: PIZZA_FLAVOR_RECIPES,
    },
    michelada_surcharge_cop: MICHELADA_SURCHARGE_COP,
  };
}

export async function getAvailableMenu(db: DbExecutor): Promise<MenuResponseDto> {
  return buildMenuResponse(db, true);
}

export async function getManageableMenu(db: DbExecutor): Promise<MenuResponseDto> {
  return buildMenuResponse(db, false);
}

export async function setProductAvailability(
  db: DbExecutor,
  productId: number,
  isAvailableInput: unknown
): Promise<MenuProductDto> {
  if (!Number.isInteger(productId) || productId <= 0) {
    throw new AppError(400, 'INVALID_PRODUCT_ID', 'El ID del producto debe ser un entero positivo.');
  }
  if (typeof isAvailableInput !== 'boolean') {
    throw new AppError(400, 'INVALID_AVAILABILITY', 'is_available debe ser booleano.');
  }

  const nextInt = isAvailableInput ? 1 : 0;
  const info = await db.run(`UPDATE products SET is_available = ? WHERE id = ?`, [
    nextInt,
    productId,
  ]);

  if (info.changes === 0) {
    throw new AppError(404, 'PRODUCT_NOT_FOUND', `El producto con ID ${productId} no existe.`);
  }

  const row = await db.get<ProductRow>(
    `SELECT id, category_id, name, price_cop, station, is_available, requires_kds
     FROM products
     WHERE id = ?`,
    [productId]
  );

  if (!row) {
    throw new AppError(500, 'PRODUCT_READ_ERROR', 'Error leyendo el producto actualizado.');
  }

  return {
    id: row.id,
    category_id: row.category_id,
    name: row.name,
    price_cop: row.price_cop,
    station: row.station,
    is_available: row.is_available === 1,
    requires_kds: row.requires_kds !== 0,
    missing_ingredients: await resolveMissingIngredientsForOrderItem(db, row.id, row.name),
  };
}

export async function setIngredientAvailability(
  db: DbExecutor,
  ingredientId: number,
  isAvailableInput: unknown
): Promise<MenuIngredientDto> {
  if (!Number.isInteger(ingredientId) || ingredientId <= 0) {
    throw new AppError(
      400,
      'INVALID_INGREDIENT_ID',
      'El ID del ingrediente debe ser un entero positivo.'
    );
  }
  if (typeof isAvailableInput !== 'boolean') {
    throw new AppError(400, 'INVALID_AVAILABILITY', 'is_available debe ser booleano.');
  }

  const nextInt = isAvailableInput ? 1 : 0;
  const info = await db.run(`UPDATE ingredients SET is_available = ? WHERE id = ?`, [
    nextInt,
    ingredientId,
  ]);

  if (info.changes === 0) {
    throw new AppError(
      404,
      'INGREDIENT_NOT_FOUND',
      `El ingrediente con ID ${ingredientId} no existe.`
    );
  }

  const allIngredients = await listIngredients(db);
  const updated = allIngredients.find((ing) => ing.id === ingredientId);
  if (!updated) {
    throw new AppError(
      500,
      'INGREDIENT_READ_ERROR',
      'Error leyendo el ingrediente actualizado.'
    );
  }

  return updated;
}
