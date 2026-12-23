# Buona Franchise Light — Sistema de Diseño POS

Sistema visual oficial para la aplicación operativa de **Buona Pizza** (`client/`). Diseñado para operación real en salón, hornos, cocina y caja: luminoso, claro, de alto contraste y legible para personal de todas las edades.

---

## 1. Principios No Negociables
- **Tema 100% Claro:** Prohibido el uso de fondos oscuros, negro puro, azul marino, colores neón, gradientes llamativos o glassmorphism (`backdrop-blur`).
- **Jerarquía limpia:** Superficies claras con separación por borde sutil (`1px solid #E5DEC9`) y sombra suave (`0 2px 8px rgba(31, 36, 33, 0.06)`).
- **Sin mezcla de roles:** Cada puesto (`Mesero`, `Pizzería`, `Cocina`, `Caja`) accede desde un Home limpio y ve únicamente las herramientas de su estación, con un botón discreto `Cambiar rol`.

---

## 2. Paleta de Colores y Tokens Semánticos

| Token | Hex | Uso |
|---|---|---|
| `--bg-canvas` | `#FAF7F2` | Fondo principal de toda la aplicación |
| `--bg-surface` | `#FFFFFF` | Tarjetas, tickets, modales y barra superior |
| `--bg-subtle` | `#F4EFE6` | Fondos secundarios suaves (campos, cabeceras de bloque) |
| `--border-subtle` | `#E5DEC9` | Bordes de `1px` en tarjetas, divisores y controles |
| `--text-primary` | `#1F2421` | Títulos, nombres de productos, montos principales |
| `--text-secondary` | `#5C6660` | Metadatos, etiquetas secundarias, subtítulos breves |
| `--color-primary` | `#C83E2B` | Acción principal (rojo horno con texto `#FFFFFF`) |
| `--color-success` | `#1E7E5A` | Éxito, Listo, Entregado, Mesa libre o `<15m` |
| `--color-warning` | `#D97706` | Alerta, En preparación, demora `15-25m` |
| `--color-danger` | `#B91C1C` | Peligro, Anular, demora crítica `>25m`, alerta cruzada |

---

## 3. Tipografía y Ergonomía Táctil
- **Números tabulares (`tabular-nums`):** Obligatorio en todos los precios COP (`$ 53.000`) y cronómetros en vivo (`08:15`).
- **Áreas táctiles:** Todos los botones principales y de acción deben medir entre **`48px` y `56px`** de altura (`min-h-12` a `min-h-14`).
- **Geometría:** Esquinas `rounded-xl` (`12px`) con bordes limpios de `1px`; evitar píldoras saturadas y bordes dobles.
- **Mapa de 13 Mesas + Para Llevar (0):** Máximo **3 datos por tarjeta**:
  1. Número de mesa (`Mesa 1`..`Mesa 13` / `Para Llevar`)
  2. Estado o cronómetro (`Libre` / tiempo en curso con semáforo)
  3. Total en COP (`tabular-nums`)

---

## 4. Estructura por Pantalla
- **Home de Turno:** 4 tarjetas grandes claras (`Mesero`, `Pizzería`, `Cocina`, `Caja`) con ícono limpio y sin subtítulos técnicos.
- **Mesero:**
  - Mapa de mesas con máximo 3 datos por tarjeta + pestaña de historial por mesa y hora.
  - Al abrir una mesa: primero el resumen de la cuenta + botón principal **`Agregar productos`** (abre el modal de carta con botón **`Filtros`** por categoría real, constructor de Pizza 1–4 sabores sin recargo / Pizza Pantalón 1 sabor y Michelada `+$3.000`), y debajo la lista amplia de ítems pedidos con estado (`Pendiente`, `Preparando`, `Listo`, `Entregado`) y botón `Entregar`.
- **Pizzería y Cocina (KDS):** Tarjetas estilo ticket de comanda sobre `#FAF7F2`, franja superior sólida de alerta cuando `has_cross_station` (`⚠️ VA ACOMPAÑADO DE COCINA` / `⚠️ VA ACOMPAÑADO DE PIZZERÍA`), sonido + vibración y pestaña clara de **Historial del turno** agrupado por mesa.
- **Caja:** Lista de mesas abiertas a la izquierda/arriba, desglose limpio de rondas a la derecha, calculadora de pagos mixtos con devuelta destacada en grande, anulación auditada, historial del turno y arqueo diario.
