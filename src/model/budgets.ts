import { descendantIds } from './aggregate'
import { detectRecurring } from './recurring'
import { UNCLASSIFIED_CATEGORY_RE } from './leaks'
import { normalizeKey } from '../lib/text'
import type { Category, ISODate, Movement } from './types'

export interface BudgetSuggestion {
  category: Category
  /** Lo que gastas en un mes normal (la mediana: un mes raro no la mueve). */
  usual: number
  /** Propuesta: lo habitual, redondeado hacia arriba. */
  suggested: number
  months: number
}

const MIN_MONTHS = 3
const LOOKBACK = 6
/** Por debajo de esto no compensa vigilarlo. */
const MIN_MONTHLY = 20
/** Si casi todo son cargos fijos (el alquiler), no hay nada que decidir cada día. */
const FIXED_SHARE = 0.8

/** Redondeo cómodo de leer: de 5 en 5 hasta 100 €, de 10 en 10 hasta 500 € y de 25 en 25 después. */
export function roundBudget(n: number): number {
  const step = n <= 100 ? 5 : n <= 500 ? 10 : 25
  return Math.ceil(n / step) * step
}

/**
 * Presupuestos que proponer, según lo que gastas en un mes normal. Solo categorías de primer nivel sin presupuesto
 * (ni suyo ni de una subcategoría) en las que puedas decidir: lo que son cargos fijos se queda fuera.
 */
export function suggestBudgets(movements: Movement[], categories: Category[], today: ISODate): BudgetSuggestion[] {
  const cur = today.slice(0, 7)
  const [y, m] = today.split('-').map(Number)
  const from = new Date(Date.UTC(y, m - 1 - LOOKBACK, 1)).toISOString().slice(0, 7)
  // Meses completos: el que está en marcha engañaría a la baja.
  const window = movements.filter((mv) => mv.date.slice(0, 7) >= from && mv.date.slice(0, 7) < cur)
  const active = [...new Set(window.map((mv) => mv.date.slice(0, 7)))]
  if (active.length < MIN_MONTHS) return []
  const fixedKeys = new Set(
    detectRecurring(
      movements.filter((mv) => mv.date <= today),
      today,
    )
      .filter((r) => r.active)
      .map((r) => r.conceptKey),
  )

  const out: BudgetSuggestion[] = []
  for (const c of categories) {
    if (c.kind !== 'expense' || c.parentId || UNCLASSIFIED_CATEGORY_RE.test(normalizeKey(c.name))) continue
    const ids = descendantIds([c.id], categories)
    if (categories.some((x) => ids.has(x.id) && x.budgetMonthly)) continue
    const perMonth = new Map(active.map((k) => [k, 0]))
    let total = 0
    let fixed = 0
    for (const mv of window) {
      if (mv.kind !== 'expense' || !ids.has(mv.categoryId)) continue
      const k = mv.date.slice(0, 7)
      perMonth.set(k, perMonth.get(k)! - mv.amount)
      total -= mv.amount
      if (fixedKeys.has(mv.conceptKey)) fixed -= mv.amount
    }
    const sorted = [...perMonth.values()].sort((a, b) => a - b)
    const i = Math.floor(sorted.length / 2)
    const usual = sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2
    if (usual < MIN_MONTHLY || fixed / total >= FIXED_SHARE) continue
    out.push({ category: c, usual: Math.round(usual * 100) / 100, suggested: roundBudget(usual), months: active.length })
  }
  return out.sort((a, b) => b.usual - a.usual)
}
