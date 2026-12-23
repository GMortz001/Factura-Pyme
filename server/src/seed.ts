import {
  JUICE_FLAVORS,
  NATURAL_JUICE_PRODUCT_NAMES,
  PIZZA_FLAVOR_RECIPES,
  PIZZA_FLAVORS,
} from './catalogRules';
import {
  closePosDb,
  getDb,
  getPosDb,
  resolvePosDb,
  type DatabaseInput,
  type SqliteDatabase,
} from './db';
import { applyPostgresSchema } from './postgresSchema';
import type { Station } from './types';

interface SeedProductInput {
  name: string;
  price_cop: number;
  station?: Station;
  requires_kds?: boolean;
}

interface SeedCategoryInput {
  name: string;
  default_station: Station;
  default_requires_kds?: boolean;
  sort_order: number;
  products: SeedProductInput[];
}

/**
 * Catálogo oficial de Buona Pizza con precios enteros en COP y enrutamiento estricto:
 * - PIZZERIA: Pizzas, Pizza Pantalón, Lasañas y Entradas de Pan de Ajo.
 * - COCINA: Papas a la francesa, Hamburguesas, Perro, Salchipapas, Spaghetti, Filetes,
 *           Arepa Rellena, Picada, Bebidas Calientes, Bebidas Frías, Sodas Italianas,
 *           Demás Bebidas y Cervezas (+ opción Michelada $3.000).
 */
export const INITIAL_CATALOG: readonly SeedCategoryInput[] = [
  {
    name: 'Pizzas',
    default_station: 'PIZZERIA',
    sort_order: 1,
    products: [
      { name: 'Pizza Personal', price_cop: 44000 },
      { name: 'Pizza Pequeña', price_cop: 53000 },
      { name: 'Pizza Mediana', price_cop: 60000 },
      { name: 'Pizza Grande', price_cop: 75000 },
      { name: 'Pizza Extra Grande', price_cop: 86000 },
    ],
  },
  {
    name: 'Pizza Pantalón',
    default_station: 'PIZZERIA',
    sort_order: 2,
    products: [
      { name: 'Pizza Pantalón Personal', price_cop: 44000 },
      { name: 'Pizza Pantalón Pequeña', price_cop: 53000 },
    ],
  },
  {
    name: 'Lasañas',
    default_station: 'PIZZERIA',
    sort_order: 3,
    products: [
      { name: 'Lasaña Mixta', price_cop: 31000 },
      { name: 'Lasaña Pollo', price_cop: 33000 },
      { name: 'Lasaña Carnes', price_cop: 33000 },
      { name: 'Lasaña Pocha', price_cop: 31000 },
      { name: 'Lasaña Carne Boloñesa', price_cop: 33000 },
    ],
  },
  {
    name: 'Entradas',
    default_station: 'PIZZERIA',
    sort_order: 4,
    products: [
      { name: 'Pan de ajo (3 unidades)', price_cop: 6000, station: 'PIZZERIA' },
      { name: 'Pan de ajo relleno (3 unidades / pollo-champiñón)', price_cop: 12000, station: 'PIZZERIA' },
      { name: 'Papas a la francesa', price_cop: 8000, station: 'COCINA' },
    ],
  },
  {
    name: 'Hamburguesas',
    default_station: 'COCINA',
    sort_order: 5,
    products: [
      { name: 'H. Sencilla', price_cop: 19000 },
      { name: 'H. Doble carne', price_cop: 25000 },
    ],
  },
  {
    name: 'Perros',
    default_station: 'COCINA',
    sort_order: 6,
    products: [{ name: 'Perro', price_cop: 12000 }],
  },
  {
    name: 'Salchipapas',
    default_station: 'COCINA',
    sort_order: 7,
    products: [
      { name: 'Salchipapa Sencilla', price_cop: 12000 },
      { name: 'Salchipapa Especial', price_cop: 25000 },
    ],
  },
  {
    name: 'Spaghetti',
    default_station: 'COCINA',
    sort_order: 8,
    products: [
      { name: 'Spaghetti boloñesa', price_cop: 28000 },
      { name: 'Spaghetti Napolitano', price_cop: 23000 },
      { name: 'Spaghetti Carbonara', price_cop: 30000 },
      { name: 'Spaghetti Margarita', price_cop: 27000 },
      { name: 'Spaghetti Pollo', price_cop: 28000 },
      { name: 'Spaghetti Pollo - Champiñón', price_cop: 30000 },
    ],
  },
  {
    name: 'Filetes',
    default_station: 'COCINA',
    sort_order: 9,
    products: [
      { name: 'Filete de Pollo', price_cop: 34000 },
      { name: 'Filete de Res', price_cop: 34000 },
    ],
  },
  {
    name: 'Arepa Rellena',
    default_station: 'COCINA',
    sort_order: 10,
    products: [
      { name: 'Arepa Con Todo', price_cop: 20000 },
      { name: 'Arepa BBQ', price_cop: 22000 },
    ],
  },
  {
    name: 'Picada',
    default_station: 'COCINA',
    sort_order: 11,
    products: [{ name: 'Picada', price_cop: 48000 }],
  },
  {
    name: 'Bebidas Calientes',
    default_station: 'COCINA',
    sort_order: 12,
    products: [
      { name: 'Chocolate en leche con queso', price_cop: 11000 },
      { name: 'Agua de panela con queso', price_cop: 9000 },
      { name: 'Café negro', price_cop: 5000 },
      { name: 'Café en leche', price_cop: 7000 },
      { name: 'Aromática', price_cop: 5000 },
    ],
  },
  {
    name: 'Bebidas Frías (Naturales)',
    default_station: 'COCINA',
    sort_order: 13,
    products: [
      { name: 'Jugo natural en agua', price_cop: 9000 },
      { name: 'Jugo natural en leche', price_cop: 11000 },
      { name: 'Jarra de jugo natural en agua', price_cop: 26000 },
      { name: 'Jarra de jugo natural en leche', price_cop: 28000 },
      { name: 'Limonada de coco', price_cop: 13000 },
      { name: 'Limonada de cerezada', price_cop: 14000 },
      { name: 'Limonada natural', price_cop: 10000 },
      { name: 'Jarra de limonada natural', price_cop: 25000 },
      { name: 'Mandarina cerezada', price_cop: 14000 },
    ],
  },
  {
    name: 'Soda Italiana',
    default_station: 'COCINA',
    sort_order: 14,
    products: [
      { name: 'Soda de Maracuyá', price_cop: 15000 },
      { name: 'Soda de Frutos Rojos', price_cop: 15000 },
      { name: 'Soda de Lulo', price_cop: 15000 },
    ],
  },
  {
    name: 'Demás Bebidas',
    default_station: 'COCINA',
    // Bebidas de nevera entregadas directamente por el mesero (no pasan por pantalla KDS de Cocina)
    default_requires_kds: false,
    sort_order: 15,
    products: [
      { name: 'Gaseosa 1.5L', price_cop: 10000 },
      { name: 'Gaseosa 1.5L Coca-Cola', price_cop: 12000 },
      { name: 'Gaseosa 400ml', price_cop: 6000 },
      { name: 'Gaseosa 400ml Coca-Cola', price_cop: 7000 },
      { name: 'Jugo Hit 500ml', price_cop: 7000 },
      { name: 'Botella de agua', price_cop: 5000 },
      { name: 'Botella de agua con gas', price_cop: 6000 },
    ],
  },
  {
    name: 'Cervezas',
    default_station: 'COCINA',
    // Cerveza normal sale de nevera directo por mesero; si lleva Michelada sí entra al KDS de Cocina
    default_requires_kds: false,
    sort_order: 16,
    products: [
      { name: 'Cerveza Póker', price_cop: 7000 },
      { name: 'Cerveza Águila Light', price_cop: 8000 },
      { name: 'Cerveza Club Colombia', price_cop: 8000 },
    ],
  },
];

export const OFFICIAL_PRODUCT_NAMES: ReadonlySet<string> = new Set(
  INITIAL_CATALOG.flatMap((cat) => cat.products.map((p) => p.name))
);

interface SeedIngredientInput {
  name: string;
  category_label: string;
  sort_order: number;
}

export const INITIAL_INGREDIENTS: readonly SeedIngredientInput[] = [
  // Pizzería y Sabores
  { name: 'Queso', category_label: 'Pizzería y Sabores', sort_order: 1 },
  { name: 'Queso parmesano', category_label: 'Pizzería y Sabores', sort_order: 2 },
  { name: 'Queso cheddar', category_label: 'Pizzería y Sabores', sort_order: 3 },
  { name: 'Jamón', category_label: 'Pizzería y Sabores', sort_order: 4 },
  { name: 'Peperoni', category_label: 'Pizzería y Sabores', sort_order: 5 },
  { name: 'Salami', category_label: 'Pizzería y Sabores', sort_order: 6 },
  { name: 'Cabano', category_label: 'Pizzería y Sabores', sort_order: 7 },
  { name: 'Chorizo', category_label: 'Pizzería y Sabores', sort_order: 8 },
  { name: 'Costilla BBQ', category_label: 'Pizzería y Sabores', sort_order: 9 },
  { name: 'Carne desmechada', category_label: 'Pizzería y Sabores', sort_order: 10 },
  { name: 'Maduro', category_label: 'Pizzería y Sabores', sort_order: 11 },
  { name: 'Chicharrón', category_label: 'Pizzería y Sabores', sort_order: 12 },
  { name: 'Guacamole', category_label: 'Pizzería y Sabores', sort_order: 13 },
  { name: 'Tocineta', category_label: 'Pizzería y Sabores', sort_order: 14 },
  { name: 'Champiñones', category_label: 'Pizzería y Sabores', sort_order: 15 },
  { name: 'Piña', category_label: 'Pizzería y Sabores', sort_order: 16 },
  { name: 'Maíz tierno', category_label: 'Pizzería y Sabores', sort_order: 17 },
  { name: 'Jalapeños', category_label: 'Pizzería y Sabores', sort_order: 18 },
  { name: 'Tomate', category_label: 'Pizzería y Sabores', sort_order: 19 },
  { name: 'Albahaca', category_label: 'Pizzería y Sabores', sort_order: 20 },
  { name: 'Cebolla', category_label: 'Pizzería y Sabores', sort_order: 21 },
  { name: 'Pimentón', category_label: 'Pizzería y Sabores', sort_order: 22 },
  { name: 'Aceitunas', category_label: 'Pizzería y Sabores', sort_order: 23 },
  { name: 'Salsa Alfredo', category_label: 'Pizzería y Sabores', sort_order: 24 },
  { name: 'Salsa BBQ', category_label: 'Pizzería y Sabores', sort_order: 25 },
  { name: 'Salsa Miel-Mostaza', category_label: 'Pizzería y Sabores', sort_order: 26 },
  // Cocina y Proteínas
  { name: 'Pollo desmechado', category_label: 'Cocina y Proteínas', sort_order: 27 },
  { name: 'Carne boloñesa', category_label: 'Cocina y Proteínas', sort_order: 28 },
  { name: 'Carne de hamburguesa', category_label: 'Cocina y Proteínas', sort_order: 29 },
  { name: 'Filete de pollo', category_label: 'Cocina y Proteínas', sort_order: 30 },
  { name: 'Filete de res', category_label: 'Cocina y Proteínas', sort_order: 31 },
  { name: 'Salchicha', category_label: 'Cocina y Proteínas', sort_order: 32 },
  { name: 'Papa francesa', category_label: 'Cocina y Proteínas', sort_order: 33 },
  { name: 'Arepa', category_label: 'Cocina y Proteínas', sort_order: 34 },
  // Frutas y Bebidas
  { name: 'Mango', category_label: 'Frutas y Bebidas', sort_order: 35 },
  { name: 'Mora', category_label: 'Frutas y Bebidas', sort_order: 36 },
  { name: 'Fresa', category_label: 'Frutas y Bebidas', sort_order: 37 },
  { name: 'Lulo', category_label: 'Frutas y Bebidas', sort_order: 38 },
  { name: 'Guanábana', category_label: 'Frutas y Bebidas', sort_order: 39 },
  { name: 'Maracuyá', category_label: 'Frutas y Bebidas', sort_order: 40 },
  { name: 'Frutos rojos', category_label: 'Frutas y Bebidas', sort_order: 41 },
  { name: 'Coco', category_label: 'Frutas y Bebidas', sort_order: 42 },
  { name: 'Cereza', category_label: 'Frutas y Bebidas', sort_order: 43 },
  { name: 'Mandarina', category_label: 'Frutas y Bebidas', sort_order: 44 },
  { name: 'Limón', category_label: 'Frutas y Bebidas', sort_order: 45 },
  { name: 'Leche', category_label: 'Frutas y Bebidas', sort_order: 46 },
  { name: 'Chocolate', category_label: 'Frutas y Bebidas', sort_order: 47 },
  { name: 'Panela', category_label: 'Frutas y Bebidas', sort_order: 48 },
  { name: 'Café', category_label: 'Frutas y Bebidas', sort_order: 49 },
];

const LEGACY_PRODUCT_RENAMES: ReadonlyArray<{ oldName: string; newName: string }> = [
  { oldName: 'Pan de ajo 3 unidades', newName: 'Pan de ajo (3 unidades)' },
  {
    oldName: 'Pan de ajo relleno pollo-champiñón',
    newName: 'Pan de ajo relleno (3 unidades / pollo-champiñón)',
  },
];

const PIZZA_BASE_PRODUCT_NAMES: readonly string[] = [
  'Pizza Personal',
  'Pizza Pequeña',
  'Pizza Mediana',
  'Pizza Grande',
  'Pizza Extra Grande',
  'Pizza Pantalón Personal',
  'Pizza Pantalón Pequeña',
];

const DIRECT_PRODUCT_INGREDIENTS: ReadonlyArray<{
  productName: string;
  ingredients: readonly string[];
}> = [
  // Entradas
  { productName: 'Pan de ajo (3 unidades)', ingredients: ['Queso'] },
  {
    productName: 'Pan de ajo relleno (3 unidades / pollo-champiñón)',
    ingredients: ['Queso', 'Pollo desmechado', 'Champiñones'],
  },
  { productName: 'Papas a la francesa', ingredients: ['Papa francesa'] },
  // Lasañas
  { productName: 'Lasaña Mixta', ingredients: ['Queso', 'Pollo desmechado', 'Carne boloñesa'] },
  { productName: 'Lasaña Pollo', ingredients: ['Queso', 'Pollo desmechado', 'Champiñones'] },
  {
    productName: 'Lasaña Carnes',
    ingredients: ['Queso', 'Carne boloñesa', 'Jamón', 'Chorizo', 'Cabano'],
  },
  { productName: 'Lasaña Pocha', ingredients: ['Queso', 'Jamón', 'Tocineta', 'Maíz tierno'] },
  { productName: 'Lasaña Carne Boloñesa', ingredients: ['Queso', 'Carne boloñesa'] },
  // Hamburguesas y Perros
  {
    productName: 'H. Sencilla',
    ingredients: ['Carne de hamburguesa', 'Queso', 'Jamón', 'Tomate', 'Cebolla', 'Papa francesa'],
  },
  {
    productName: 'H. Doble carne',
    ingredients: [
      'Carne de hamburguesa',
      'Queso',
      'Jamón',
      'Tocineta',
      'Tomate',
      'Cebolla',
      'Papa francesa',
    ],
  },
  { productName: 'Perro', ingredients: ['Salchicha', 'Queso', 'Tocineta', 'Cebolla'] },
  // Salchipapas
  { productName: 'Salchipapa Sencilla', ingredients: ['Papa francesa', 'Salchicha', 'Queso'] },
  {
    productName: 'Salchipapa Especial',
    ingredients: [
      'Papa francesa',
      'Salchicha',
      'Queso',
      'Pollo desmechado',
      'Tocineta',
      'Maíz tierno',
    ],
  },
  // Spaghetti (6 variedades)
  { productName: 'Spaghetti boloñesa', ingredients: ['Carne boloñesa', 'Queso parmesano'] },
  { productName: 'Spaghetti Napolitano', ingredients: ['Tomate', 'Albahaca', 'Queso parmesano'] },
  { productName: 'Spaghetti Carbonara', ingredients: ['Tocineta', 'Queso parmesano'] },
  {
    productName: 'Spaghetti Margarita',
    ingredients: ['Tomate', 'Albahaca', 'Queso', 'Queso parmesano'],
  },
  { productName: 'Spaghetti Pollo', ingredients: ['Pollo desmechado', 'Queso parmesano'] },
  {
    productName: 'Spaghetti Pollo - Champiñón',
    ingredients: ['Pollo desmechado', 'Champiñones', 'Queso parmesano'],
  },
  // Filetes, Arepas y Picada
  { productName: 'Filete de Pollo', ingredients: ['Filete de pollo', 'Papa francesa'] },
  { productName: 'Filete de Res', ingredients: ['Filete de res', 'Papa francesa'] },
  {
    productName: 'Arepa Con Todo',
    ingredients: ['Arepa', 'Queso', 'Carne desmechada', 'Pollo desmechado', 'Chicharrón', 'Guacamole'],
  },
  {
    productName: 'Arepa BBQ',
    ingredients: ['Arepa', 'Queso', 'Carne desmechada', 'Costilla BBQ', 'Maíz tierno', 'Salsa BBQ'],
  },
  {
    productName: 'Picada',
    ingredients: ['Filete de res', 'Filete de pollo', 'Chicharrón', 'Chorizo', 'Papa francesa', 'Maduro'],
  },
  // Bebidas Calientes
  { productName: 'Chocolate en leche con queso', ingredients: ['Chocolate', 'Leche', 'Queso'] },
  { productName: 'Agua de panela con queso', ingredients: ['Panela', 'Queso'] },
  { productName: 'Café negro', ingredients: ['Café'] },
  { productName: 'Café en leche', ingredients: ['Café', 'Leche'] },
  // Bebidas Frías (Naturales) y Sodas
  { productName: 'Jugo natural en leche', ingredients: ['Leche'] },
  { productName: 'Jarra de jugo natural en leche', ingredients: ['Leche'] },
  { productName: 'Limonada de coco', ingredients: ['Limón', 'Coco'] },
  { productName: 'Limonada de cerezada', ingredients: ['Limón', 'Cereza'] },
  { productName: 'Limonada natural', ingredients: ['Limón'] },
  { productName: 'Jarra de limonada natural', ingredients: ['Limón'] },
  { productName: 'Mandarina cerezada', ingredients: ['Mandarina', 'Cereza'] },
  { productName: 'Soda de Maracuyá', ingredients: ['Maracuyá'] },
  { productName: 'Soda de Frutos Rojos', ingredients: ['Frutos rojos'] },
  { productName: 'Soda de Lulo', ingredients: ['Lulo'] },
];

export interface SeedSummary {
  categoriesCount: number;
  productsCount: number;
  ingredientsCount: number;
}

/**
 * Puebla el catálogo oficial de Buona Pizza de forma 100% idempotente,
 * preservando IDs existentes y desactivando ítems de catálogos anteriores
 * para no romper referencias históricas en order_items.
 */
export function seedDatabase(customDb?: SqliteDatabase): SeedSummary {
  const db = customDb ?? getDb();

  const upsertCategoryStmt = db.prepare(`
    INSERT INTO categories (name, default_station, sort_order)
    VALUES (@name, @default_station, @sort_order)
    ON CONFLICT(name) DO UPDATE SET
      default_station = excluded.default_station,
      sort_order = excluded.sort_order
  `);

  const selectCategoryIdStmt = db.prepare<[string], { id: number }>(`
    SELECT id FROM categories WHERE name = ?
  `);

  const upsertProductStmt = db.prepare(`
    INSERT INTO products (category_id, name, price_cop, station, is_available, requires_kds)
    VALUES (@category_id, @name, @price_cop, @station, 1, @requires_kds)
    ON CONFLICT(name) DO UPDATE SET
      category_id = excluded.category_id,
      price_cop = excluded.price_cop,
      station = excluded.station,
      requires_kds = excluded.requires_kds
  `);

  const activeNames: string[] = [];
  let categoriesCount = 0;
  let productsCount = 0;

  const runSeedTx = db.transaction(() => {
    // Renombrar de forma idempotente productos oficiales renombrados preservando su ID histórico
    const checkProductNameStmt = db.prepare<[string], { id: number }>(
      `SELECT id FROM products WHERE name = ?`
    );
    const renameProductStmt = db.prepare(`UPDATE products SET name = ? WHERE name = ?`);
    for (const rename of LEGACY_PRODUCT_RENAMES) {
      const hasOld = checkProductNameStmt.get(rename.oldName);
      const hasNew = checkProductNameStmt.get(rename.newName);
      if (hasOld && !hasNew) {
        renameProductStmt.run(rename.newName, rename.oldName);
      }
    }

    for (const category of INITIAL_CATALOG) {
      upsertCategoryStmt.run({
        name: category.name,
        default_station: category.default_station,
        sort_order: category.sort_order,
      });

      const categoryRow = selectCategoryIdStmt.get(category.name);
      if (!categoryRow) {
        throw new Error(`No se pudo resolver la categoría sembrada: ${category.name}`);
      }
      categoriesCount += 1;

      for (const product of category.products) {
        if (!Number.isInteger(product.price_cop) || product.price_cop < 0) {
          throw new Error(`Precio COP inválido para ${product.name}: ${product.price_cop}`);
        }

        const requiresKds = product.requires_kds ?? category.default_requires_kds ?? true;
        upsertProductStmt.run({
          category_id: categoryRow.id,
          name: product.name,
          price_cop: product.price_cop,
          station: product.station ?? category.default_station,
          requires_kds: requiresKds ? 1 : 0,
        });
        activeNames.push(product.name);
        productsCount += 1;
      }
    }

    // Eliminar productos heredados de catálogos previos que no estén referenciados en ventas históricas,
    // y mantener desactivados los pocos que tengan referencias FK para preservar integridad contable.
    const placeholders = activeNames.map(() => '?').join(', ');
    db.prepare(
      `DELETE FROM products
       WHERE name NOT IN (${placeholders})
         AND id NOT IN (SELECT DISTINCT product_id FROM order_items)`
    ).run(...activeNames);

    db.prepare(
      `UPDATE products
       SET is_available = 0
       WHERE name NOT IN (${placeholders})`
    ).run(...activeNames);

    // Limpiar categorías huérfanas que ya no tengan productos asociados
    db.prepare(
      `DELETE FROM categories
       WHERE id NOT IN (SELECT DISTINCT category_id FROM products)`
    ).run();

    // Sembrar catálogo de ingredientes sin sobrescribir is_available en conflictos
    // para respetar agotados marcados en operación en caliente.
    const upsertIngredientStmt = db.prepare(`
      INSERT INTO ingredients (name, category_label, is_available, sort_order)
      VALUES (@name, @category_label, 1, @sort_order)
      ON CONFLICT(name) DO UPDATE SET
        category_label = excluded.category_label,
        sort_order = excluded.sort_order
    `);

    for (const ing of INITIAL_INGREDIENTS) {
      upsertIngredientStmt.run(ing);
    }

    const activeIngredientNames = INITIAL_INGREDIENTS.map((ing) => ing.name);
    const ingPlaceholders = activeIngredientNames.map(() => '?').join(', ');
    db.prepare(`DELETE FROM ingredients WHERE name NOT IN (${ingPlaceholders})`).run(
      ...activeIngredientNames
    );

    const productRows = db
      .prepare<[], { id: number; name: string }>(`SELECT id, name FROM products`)
      .all();
    const productIdByName = new Map<string, number>(
      productRows.map((row) => [row.name, row.id])
    );

    const ingredientRows = db
      .prepare<[], { id: number; name: string }>(`SELECT id, name FROM ingredients`)
      .all();
    const ingredientIdByName = new Map<string, number>(
      ingredientRows.map((row) => [row.name, row.id])
    );

    db.prepare(`DELETE FROM product_ingredients`).run();
    const insertLinkStmt = db.prepare(
      `INSERT OR IGNORE INTO product_ingredients (product_id, ingredient_id, flavor_name)
       VALUES (?, ?, ?)`
    );

    for (const pizzaName of PIZZA_BASE_PRODUCT_NAMES) {
      const productId = productIdByName.get(pizzaName);
      if (!productId) continue;
      for (const flavorName of PIZZA_FLAVORS) {
        const ingredientsList = PIZZA_FLAVOR_RECIPES[flavorName];
        for (const ingName of ingredientsList) {
          const ingId = ingredientIdByName.get(ingName);
          if (!ingId) continue;
          insertLinkStmt.run(productId, ingId, flavorName);
        }
      }
    }

    // Vincular frutas a los 4 jugos naturales base por sabor sin bloquear el producto completo
    for (const juiceProductName of NATURAL_JUICE_PRODUCT_NAMES) {
      const productId = productIdByName.get(juiceProductName);
      if (!productId) continue;
      for (const flavor of JUICE_FLAVORS) {
        const ingId = ingredientIdByName.get(flavor);
        if (!ingId) continue;
        insertLinkStmt.run(productId, ingId, flavor);
      }
    }

    for (const direct of DIRECT_PRODUCT_INGREDIENTS) {
      const productId = productIdByName.get(direct.productName);
      if (!productId) continue;
      for (const ingName of direct.ingredients) {
        const ingId = ingredientIdByName.get(ingName);
        if (!ingId) continue;
        insertLinkStmt.run(productId, ingId, '');
      }
    }
  });

  runSeedTx.immediate();

  return {
    categoriesCount,
    productsCount,
    ingredientsCount: INITIAL_INGREDIENTS.length,
  };
}

/**
 * Versión asíncrona agnóstica de motor (PostgreSQL / Supabase y SQLite) para poblar el catálogo oficial.
 * Usa sintaxis SQL estándar con ON CONFLICT compatible en ambos motores.
 */
export async function seedPosDatabase(customDb?: DatabaseInput): Promise<SeedSummary> {
  const db = resolvePosDb(customDb);
  const activeNames: string[] = [];
  let categoriesCount = 0;
  let productsCount = 0;

  await db.transaction(async (tx) => {
    for (const rename of LEGACY_PRODUCT_RENAMES) {
      const hasOld = await tx.get<{ id: number }>(
        `SELECT id FROM products WHERE name = ?`,
        [rename.oldName]
      );
      const hasNew = await tx.get<{ id: number }>(
        `SELECT id FROM products WHERE name = ?`,
        [rename.newName]
      );
      if (hasOld && !hasNew) {
        await tx.run(`UPDATE products SET name = ? WHERE name = ?`, [
          rename.newName,
          rename.oldName,
        ]);
      }
    }

    for (const category of INITIAL_CATALOG) {
      await tx.run(
        `INSERT INTO categories (name, default_station, sort_order)
         VALUES (?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET
           default_station = excluded.default_station,
           sort_order = excluded.sort_order`,
        [category.name, category.default_station, category.sort_order]
      );

      const categoryRow = await tx.get<{ id: number }>(
        `SELECT id FROM categories WHERE name = ?`,
        [category.name]
      );
      if (!categoryRow) {
        throw new Error(`No se pudo resolver la categoría sembrada: ${category.name}`);
      }
      categoriesCount += 1;

      for (const product of category.products) {
        if (!Number.isInteger(product.price_cop) || product.price_cop < 0) {
          throw new Error(`Precio COP inválido para ${product.name}: ${product.price_cop}`);
        }

        const requiresKds = product.requires_kds ?? category.default_requires_kds ?? true;
        await tx.run(
          `INSERT INTO products (category_id, name, price_cop, station, is_available, requires_kds)
           VALUES (?, ?, ?, ?, 1, ?)
           ON CONFLICT(name) DO UPDATE SET
             category_id = excluded.category_id,
             price_cop = excluded.price_cop,
             station = excluded.station,
             requires_kds = excluded.requires_kds`,
          [
            categoryRow.id,
            product.name,
            product.price_cop,
            product.station ?? category.default_station,
            requiresKds ? 1 : 0,
          ]
        );
        activeNames.push(product.name);
        productsCount += 1;
      }
    }

    const placeholders = activeNames.map(() => '?').join(', ');
    await tx.run(
      `DELETE FROM products
       WHERE name NOT IN (${placeholders})
         AND id NOT IN (SELECT DISTINCT product_id FROM order_items)`,
      activeNames
    );

    await tx.run(
      `UPDATE products
       SET is_available = 0
       WHERE name NOT IN (${placeholders})`,
      activeNames
    );

    await tx.run(
      `DELETE FROM categories
       WHERE id NOT IN (SELECT DISTINCT category_id FROM products)`
    );

    for (const ing of INITIAL_INGREDIENTS) {
      await tx.run(
        `INSERT INTO ingredients (name, category_label, is_available, sort_order)
         VALUES (?, ?, 1, ?)
         ON CONFLICT(name) DO UPDATE SET
           category_label = excluded.category_label,
           sort_order = excluded.sort_order`,
        [ing.name, ing.category_label, ing.sort_order]
      );
    }

    const activeIngredientNames = INITIAL_INGREDIENTS.map((ing) => ing.name);
    const ingPlaceholders = activeIngredientNames.map(() => '?').join(', ');
    await tx.run(
      `DELETE FROM ingredients WHERE name NOT IN (${ingPlaceholders})`,
      activeIngredientNames
    );

    const productRows = await tx.all<{ id: number; name: string }>(
      `SELECT id, name FROM products`
    );
    const productIdByName = new Map<string, number>(
      productRows.map((row) => [row.name, row.id])
    );

    const ingredientRows = await tx.all<{ id: number; name: string }>(
      `SELECT id, name FROM ingredients`
    );
    const ingredientIdByName = new Map<string, number>(
      ingredientRows.map((row) => [row.name, row.id])
    );

    await tx.run(`DELETE FROM product_ingredients`);

    for (const pizzaName of PIZZA_BASE_PRODUCT_NAMES) {
      const productId = productIdByName.get(pizzaName);
      if (!productId) continue;
      for (const flavorName of PIZZA_FLAVORS) {
        const ingredientsList = PIZZA_FLAVOR_RECIPES[flavorName];
        for (const ingName of ingredientsList) {
          const ingId = ingredientIdByName.get(ingName);
          if (!ingId) continue;
          await tx.run(
            `INSERT INTO product_ingredients (product_id, ingredient_id, flavor_name)
             VALUES (?, ?, ?)
             ON CONFLICT (product_id, ingredient_id, flavor_name) DO NOTHING`,
            [productId, ingId, flavorName]
          );
        }
      }
    }

    for (const juiceProductName of NATURAL_JUICE_PRODUCT_NAMES) {
      const productId = productIdByName.get(juiceProductName);
      if (!productId) continue;
      for (const flavor of JUICE_FLAVORS) {
        const ingId = ingredientIdByName.get(flavor);
        if (!ingId) continue;
        await tx.run(
          `INSERT INTO product_ingredients (product_id, ingredient_id, flavor_name)
           VALUES (?, ?, ?)
           ON CONFLICT (product_id, ingredient_id, flavor_name) DO NOTHING`,
          [productId, ingId, flavor]
        );
      }
    }

    for (const direct of DIRECT_PRODUCT_INGREDIENTS) {
      const productId = productIdByName.get(direct.productName);
      if (!productId) continue;
      for (const ingName of direct.ingredients) {
        const ingId = ingredientIdByName.get(ingName);
        if (!ingId) continue;
        await tx.run(
          `INSERT INTO product_ingredients (product_id, ingredient_id, flavor_name)
           VALUES (?, ?, ?)
           ON CONFLICT (product_id, ingredient_id, flavor_name) DO NOTHING`,
          [productId, ingId, '']
        );
      }
    }
  }, 'seed_catalog');

  return {
    categoriesCount,
    productsCount,
    ingredientsCount: INITIAL_INGREDIENTS.length,
  };
}

if (require.main === module) {
  (async () => {
    const db = getPosDb();
    if (db.dialect === 'postgres') {
      await applyPostgresSchema(db);
    }
    const summary = await seedPosDatabase(db);
    console.log(
      `Catálogo Buona Pizza sembrado correctamente (${db.dialect}): ${summary.categoriesCount} categorías y ${summary.productsCount} productos.`
    );
    await closePosDb();
  })().catch(async (err) => {
    console.error('[seed] Error sembrando catálogo:', err);
    await closePosDb();
    process.exit(1);
  });
}
