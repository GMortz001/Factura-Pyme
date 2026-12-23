export const PIZZA_FLAVORS = [
  'Hawaiana',
  'Pocha',
  'Jamón',
  'Jamón - Pollo',
  'Peperoni',
  'Napolitana',
  'Vegetariana',
  'Margarita',
  'VegetaCarnes',
  'Zamba',
  'Petete',
  'Carnes',
  'Pizza Alfredo',
  'Pizza Costilla BBQ',
  'Pizingaña',
  'Muy Nuestra',
  'Mexicana',
  'Buona Pizza',
  'Himalaya',
  'Tres Quesos',
  'Endiablada',
  'Miel-Mostaza',
  'Marranita',
  'Vegetales Buona',
] as const;

export type PizzaFlavor = (typeof PIZZA_FLAVORS)[number];

export const PIZZA_ADDITION_OPTIONS = [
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
] as const;

export type PizzaAdditionOption = (typeof PIZZA_ADDITION_OPTIONS)[number];

export type PizzaSizeKey =
  | 'Personal'
  | 'Pequeña'
  | 'Mediana'
  | 'Grande'
  | 'Extra Grande';

export interface PizzaSizePricing {
  size: PizzaSizeKey;
  slices: number;
  base_price_cop: number;
  addition_cop: number;
  cheese_border_cop: number;
  allows_pantalon: boolean;
  max_flavors: number;
}

export const PIZZA_SIZE_PRICING: readonly PizzaSizePricing[] = [
  {
    size: 'Personal',
    slices: 6,
    base_price_cop: 44000,
    addition_cop: 7000,
    cheese_border_cop: 9000,
    allows_pantalon: true,
    max_flavors: 4,
  },
  {
    size: 'Pequeña',
    slices: 8,
    base_price_cop: 53000,
    addition_cop: 8000,
    cheese_border_cop: 10000,
    allows_pantalon: true,
    max_flavors: 4,
  },
  {
    size: 'Mediana',
    slices: 10,
    base_price_cop: 60000,
    addition_cop: 9000,
    cheese_border_cop: 11000,
    allows_pantalon: false,
    max_flavors: 4,
  },
  {
    size: 'Grande',
    slices: 12,
    base_price_cop: 75000,
    addition_cop: 10000,
    cheese_border_cop: 12000,
    allows_pantalon: false,
    max_flavors: 4,
  },
  {
    size: 'Extra Grande',
    slices: 14,
    base_price_cop: 86000,
    addition_cop: 11000,
    cheese_border_cop: 15000,
    allows_pantalon: false,
    max_flavors: 4,
  },
];

export const MICHELADA_SURCHARGE_COP = 3000;

export const FIXED_SERVICE_TIP_COP = 5000;

export const JUICE_FLAVORS = [
  'Mango',
  'Mora',
  'Fresa',
  'Lulo',
  'Guanábana',
  'Maracuyá',
] as const;

export type JuiceFlavor = (typeof JUICE_FLAVORS)[number];

export const NATURAL_JUICE_PRODUCT_NAMES = [
  'Jugo natural en agua',
  'Jugo natural en leche',
  'Jarra de jugo natural en agua',
  'Jarra de jugo natural en leche',
] as const;

export const PIZZA_FLAVOR_RECIPES: Record<PizzaFlavor, readonly string[]> = {
  Hawaiana: ['Queso', 'Jamón', 'Piña'],
  Pocha: ['Queso', 'Jamón', 'Tocineta', 'Maíz tierno'],
  Jamón: ['Queso', 'Jamón'],
  'Jamón - Pollo': ['Queso', 'Jamón', 'Pollo desmechado', 'Champiñones'],
  Peperoni: ['Queso', 'Peperoni'],
  Napolitana: ['Queso', 'Tomate'],
  Vegetariana: [
    'Queso',
    'Champiñones',
    'Tomate',
    'Cebolla',
    'Pimentón',
    'Maíz tierno',
    'Aceitunas',
  ],
  Margarita: ['Queso', 'Tomate', 'Albahaca'],
  VegetaCarnes: [
    'Queso',
    'Jamón',
    'Salami',
    'Cabano',
    'Champiñones',
    'Cebolla',
    'Pimentón',
    'Tomate',
  ],
  Zamba: ['Queso', 'Maduro', 'Tocineta', 'Maíz tierno'],
  Petete: ['Queso', 'Pollo desmechado', 'Tocineta', 'Maíz tierno'],
  Carnes: ['Queso', 'Jamón', 'Salami', 'Cabano', 'Chorizo', 'Carne boloñesa'],
  'Pizza Alfredo': ['Queso', 'Pollo desmechado', 'Tocineta', 'Champiñones', 'Salsa Alfredo'],
  'Pizza Costilla BBQ': ['Queso', 'Costilla BBQ', 'Tocineta', 'Maíz tierno', 'Salsa BBQ'],
  Pizingaña: [
    'Queso',
    'Carne desmechada',
    'Pollo desmechado',
    'Tocineta',
    'Maíz tierno',
    'Maduro',
  ],
  'Muy Nuestra': ['Queso', 'Maduro', 'Carne desmechada', 'Chicharrón', 'Guacamole'],
  Mexicana: [
    'Queso',
    'Carne boloñesa',
    'Guacamole',
    'Jalapeños',
    'Maíz tierno',
    'Tomate',
    'Cebolla',
  ],
  'Buona Pizza': [
    'Queso',
    'Jamón',
    'Peperoni',
    'Salami',
    'Pollo desmechado',
    'Tocineta',
    'Champiñones',
    'Pimentón',
  ],
  Himalaya: ['Queso', 'Pollo desmechado', 'Champiñones', 'Piña', 'Tocineta'],
  'Tres Quesos': ['Queso', 'Queso parmesano', 'Queso cheddar'],
  Endiablada: ['Queso', 'Peperoni', 'Salami', 'Chorizo', 'Jalapeños'],
  'Miel-Mostaza': ['Queso', 'Pollo desmechado', 'Tocineta', 'Salsa Miel-Mostaza'],
  Marranita: ['Queso', 'Maduro', 'Chicharrón'],
  'Vegetales Buona': [
    'Queso',
    'Champiñones',
    'Tomate',
    'Albahaca',
    'Aceitunas',
    'Maíz tierno',
    'Pimentón',
  ],
};

function stripDiacritics(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const CANONICAL_FLAVOR_MAP = new Map<string, PizzaFlavor>(
  PIZZA_FLAVORS.map((f) => [f.toLowerCase(), f])
);

const CANONICAL_JUICE_FLAVOR_MAP = new Map<string, JuiceFlavor>(
  JUICE_FLAVORS.map((f) => [stripDiacritics(f), f])
);

const NATURAL_JUICE_PRODUCT_SET = new Set<string>(
  NATURAL_JUICE_PRODUCT_NAMES.map((name) => name.toLowerCase())
);

export function normalizePizzaFlavor(raw: string): PizzaFlavor | null {
  return CANONICAL_FLAVOR_MAP.get(raw.trim().toLowerCase()) ?? null;
}

export function normalizeJuiceFlavor(raw: string): JuiceFlavor | null {
  return CANONICAL_JUICE_FLAVOR_MAP.get(stripDiacritics(raw)) ?? null;
}

export function isNaturalJuiceProduct(productName: string): boolean {
  return NATURAL_JUICE_PRODUCT_SET.has(productName.trim().toLowerCase());
}

export function detectPizzaSizePricing(productName: string): PizzaSizePricing | null {
  const lower = productName.toLowerCase();
  if (lower.includes('extra grande') || lower.includes('extragrande')) {
    return PIZZA_SIZE_PRICING[4]!;
  }
  if (lower.includes('grande')) {
    return PIZZA_SIZE_PRICING[3]!;
  }
  if (lower.includes('mediana')) {
    return PIZZA_SIZE_PRICING[2]!;
  }
  if (lower.includes('pequeña') || lower.includes('pequena')) {
    return PIZZA_SIZE_PRICING[1]!;
  }
  if (lower.includes('personal')) {
    return PIZZA_SIZE_PRICING[0]!;
  }
  return null;
}

export function isPizzaPantalonProduct(productName: string): boolean {
  const lower = productName.toLowerCase();
  return lower.includes('pantalón') || lower.includes('pantalon');
}

export function isPizzaBaseProduct(productName: string): boolean {
  return productName.toLowerCase().startsWith('pizza ');
}

export function isBeerProduct(productName: string): boolean {
  return productName.toLowerCase().includes('cerveza');
}
