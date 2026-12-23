import type { MenuCategory, MenuProduct, PizzaSizePricing } from '../types';

export type MenuFilterGroup =
  | 'ALL'
  | 'PIZZAS'
  | 'PIZZA_PANTALON'
  | 'LASANAS'
  | 'ENTRADAS'
  | 'HAMBURGUESAS'
  | 'PERROS'
  | 'SALCHIPAPAS'
  | 'SPAGHETTI'
  | 'FILETES'
  | 'AREPA_RELLENA'
  | 'PICADA'
  | 'BEBIDAS'
  | 'GASEOSAS_CERVEZAS';

export interface FilterGroupMeta {
  id: MenuFilterGroup;
  label: string;
  subtitle: string;
}

export const MENU_FILTER_GROUPS: readonly FilterGroupMeta[] = [
  { id: 'ALL', label: 'Todo', subtitle: 'Carta completa Buona Pizza' },
  {
    id: 'PIZZAS',
    label: 'Pizzas',
    subtitle: 'Personal a Extra Grande · 1 a 4 sabores',
  },
  {
    id: 'PIZZA_PANTALON',
    label: 'Pizza Pantalón',
    subtitle: 'Personal y Pequeña · 1 sabor',
  },
  { id: 'LASANAS', label: 'Lasañas', subtitle: 'Mixta, Pollo, Carnes, Pocha y Boloñesa' },
  { id: 'ENTRADAS', label: 'Entradas', subtitle: 'Pan de ajo y Papas a la francesa' },
  { id: 'HAMBURGUESAS', label: 'Hamburguesas', subtitle: 'Sencilla y Doble carne' },
  { id: 'PERROS', label: 'Perros', subtitle: 'Perro caliente de la casa' },
  { id: 'SALCHIPAPAS', label: 'Salchipapas', subtitle: 'Sencilla y Especial' },
  { id: 'SPAGHETTI', label: 'Spaghetti', subtitle: 'Boloñesa, Carbonara, Pollo y más' },
  { id: 'FILETES', label: 'Filetes', subtitle: 'Pollo y Res' },
  { id: 'AREPA_RELLENA', label: 'Arepa Rellena', subtitle: 'Con Todo y BBQ' },
  { id: 'PICADA', label: 'Picada', subtitle: 'Picada de la casa' },
  {
    id: 'BEBIDAS',
    label: 'Bebidas',
    subtitle: 'Calientes, Naturales, Limonadas y Sodas',
  },
  {
    id: 'GASEOSAS_CERVEZAS',
    label: 'Gaseosas y Cervezas',
    subtitle: 'Gaseosas, Aguas, Hit y Cervezas (+ Michelada)',
  },
];

export function resolveCategoryFilterGroup(categoryName: string): MenuFilterGroup {
  const norm = categoryName.trim().toLowerCase();
  if (norm.includes('pantal')) return 'PIZZA_PANTALON';
  if (norm.includes('pizza')) return 'PIZZAS';
  if (norm.includes('lasa')) return 'LASANAS';
  if (norm.includes('entrada')) return 'ENTRADAS';
  if (norm.includes('hamburguesa')) return 'HAMBURGUESAS';
  if (norm.includes('perro')) return 'PERROS';
  if (norm.includes('salchipapa')) return 'SALCHIPAPAS';
  if (norm.includes('spaghetti') || norm.includes('espagueti')) return 'SPAGHETTI';
  if (norm.includes('filete')) return 'FILETES';
  if (norm.includes('arepa')) return 'AREPA_RELLENA';
  if (norm.includes('picada')) return 'PICADA';
  if (norm.includes('cerveza') || norm.includes('demás bebidas') || norm.includes('gaseosa')) {
    return 'GASEOSAS_CERVEZAS';
  }
  return 'BEBIDAS';
}

export const DEFAULT_JUICE_FLAVORS: readonly string[] = [
  'Mango',
  'Mora',
  'Fresa',
  'Lulo',
  'Guanábana',
  'Maracuyá',
];

const NATURAL_JUICE_PRODUCT_SET = new Set<string>([
  'jugo natural en agua',
  'jugo natural en leche',
  'jarra de jugo natural en agua',
  'jarra de jugo natural en leche',
]);

export function isNaturalJuiceProduct(productName: string): boolean {
  return NATURAL_JUICE_PRODUCT_SET.has(productName.trim().toLowerCase());
}

export function isBeerProduct(productName: string): boolean {
  return productName.toLowerCase().includes('cerveza');
}

export function isPizzaBaseProduct(productName: string): boolean {
  return productName.toLowerCase().startsWith('pizza ');
}

export function isPizzaPantalonProduct(productName: string): boolean {
  const lower = productName.toLowerCase();
  return lower.includes('pantalón') || lower.includes('pantalon');
}

export function detectPizzaSizeKey(
  productName: string
): PizzaSizePricing['size'] | null {
  const lower = productName.toLowerCase();
  if (lower.includes('extra grande') || lower.includes('extragrande')) return 'Extra Grande';
  if (lower.includes('grande')) return 'Grande';
  if (lower.includes('mediana')) return 'Mediana';
  if (lower.includes('pequeña') || lower.includes('pequena')) return 'Pequeña';
  if (lower.includes('personal')) return 'Personal';
  return null;
}

/**
 * Devuelve únicamente modificadores rápidos coherentes con la categoría real del producto
 * (nunca sugiere sabores ni mitades de pizza en hamburguesas, arepas o bebidas).
 */
export function getContextualQuickNotes(
  product: MenuProduct,
  categoriesById: ReadonlyMap<number, MenuCategory>
): readonly string[] {
  const categoryName = categoriesById.get(product.category_id)?.name ?? '';
  const normCat = categoryName.toLowerCase();
  const group = resolveCategoryFilterGroup(categoryName);

  switch (group) {
    case 'PIZZAS':
    case 'PIZZA_PANTALON':
      return [
        'Masa delgada',
        'Bien dorada',
        'Sin piña',
        'Sin cebolla',
        'Sin aceitunas',
        'Cortar en cuadros',
      ];
    case 'LASANAS':
    case 'SPAGHETTI':
      return [
        'Bien gratinada',
        'Bien caliente',
        'Queso parmesano aparte',
        'Poca salsa',
        'Sin cebolla',
      ];
    case 'ENTRADAS':
      return ['Bien doradas', 'Salsas aparte', 'Sin sal', 'Poca sal'];
    case 'HAMBURGUESAS':
      return [
        'Bien asada',
        'Término 3/4',
        'Sin cebolla',
        'Sin tomate',
        'Sin salsas',
        'Salsas aparte',
      ];
    case 'PERROS':
      return ['Sin cebolla', 'Sin ripio', 'Sin piña', 'Pocas salsas', 'Salsas aparte'];
    case 'SALCHIPAPAS':
      return ['Papas bien doradas', 'Salsas aparte', 'Sin queso', 'Con bastante salsa'];
    case 'FILETES':
      return [
        'Término medio',
        'Término 3/4',
        'Bien asado',
        'Papas bien doradas',
        'Sin ensalada',
        'Salsa aparte',
      ];
    case 'AREPA_RELLENA':
      return ['Bien asada', 'Sin cebolla', 'Sin salsas', 'Salsas aparte', 'Con ají'];
    case 'PICADA':
      return [
        'Carne bien asada',
        'Término 3/4',
        'Papas bien doradas',
        'Salsas aparte',
        'Ají aparte',
      ];
    case 'BEBIDAS':
      if (normCat.includes('caliente')) {
        return ['Sin azúcar', 'Azúcar aparte', 'Bien caliente', 'Queso aparte'];
      }
      if (isNaturalJuiceProduct(product.name)) {
        return ['Bajo en azúcar', 'Sin azúcar', 'Poco hielo', 'Sin hielo', 'Bien frío'];
      }
      return ['Bajo en azúcar', 'Sin azúcar', 'Poco hielo', 'Sin hielo', 'Bien fría'];
    case 'GASEOSAS_CERVEZAS':
      if (isBeerProduct(product.name)) {
        return ['Bien fría', 'Con limón y sal', 'Con vaso', 'Sin vaso'];
      }
      return ['Bien fría', 'Al clima', 'Con vaso y hielo', 'Sin hielo'];
    default:
      return ['Salsas aparte', 'Empacar aparte'];
  }
}
