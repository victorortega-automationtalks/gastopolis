/** Ancho de la columna del concepto cuando están todas abiertas. */
export const CONCEPT_W = 288
const GAP = 6

export interface OptionGrid {
  /** El concepto a la izquierda y las categorías a su lado; si no cabe, debajo. */
  side: boolean
  cols: number
  lines: number
  /** Categorías que entran, contando que el último hueco es «Otra…». */
  slots: number
}

/**
 * Cuántas categorías caben en una fila, según el ancho útil y las que hay. Con `solo` (solo hay una fila abierta) van
 * debajo del concepto, a lo ancho y con alguna línea más.
 */
export function optionGrid(width: number, categories: number, solo = false): OptionGrid {
  const side = !solo && width >= 860
  const narrow = width < 560
  const room = side ? width - CONCEPT_W - 16 : width
  const cell = narrow ? 98 : 128
  const cols = Math.max(2, Math.floor((room + GAP) / (cell + GAP)))
  // En el móvil, una línea más: caben pocas en cada una.
  const lines = Math.min((narrow ? 3 : 2) + (solo ? 1 : 0), Math.ceil((categories + 1) / cols))
  return { side, cols, lines, slots: Math.min(categories, cols * lines - 1) }
}
