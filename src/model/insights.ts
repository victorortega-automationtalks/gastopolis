import { descendantIds } from './aggregate'
import type { Category, ISODate, Movement } from './types'

const DAY = 86_400_000
const toMs = (d: ISODate) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))
const fromMs = (t: number): ISODate => new Date(t).toISOString().slice(0, 10)

/**
 * Fecha «de hoy» para los indicadores: hoy, salvo que los datos acaben antes (se importan a meses vencidos);
 * entonces el último día con movimientos, para no enseñar un mes en blanco.
 */
export function dataAsOf(movements: Movement[], now: ISODate): { asOf: ISODate; stale: boolean } {
  let last = ''
  for (const m of movements) if (m.date > last) last = m.date
  if (!last || last >= now) return { asOf: now, stale: false }
  // Si el último dato es de este mes o del anterior, se sigue mirando hoy.
  const months = (+now.slice(0, 4) - +last.slice(0, 4)) * 12 + (+now.slice(5, 7) - +last.slice(5, 7))
  return months <= 1 ? { asOf: now, stale: false } : { asOf: last, stale: true }
}

/** Último día del mes de una clave `aaaa-mm`. */
export function monthEndOf(key: string): ISODate {
  const [y, m] = key.split('-').map(Number)
  return `${key}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`
}

/** El periodo de la misma duración justo antes de `range`, para comparar. */
export function previousRange(range: { from: ISODate; to: ISODate }): { from: ISODate; to: ISODate } {
  const len = toMs(range.to) - toMs(range.from) + DAY
  return { from: fromMs(toMs(range.from) - len), to: fromMs(toMs(range.from) - DAY) }
}

export interface MonthProjection {
  /** Gastado en lo que va de mes (positivo). */
  spent: number
  /** Estimación al cierre: lo gastado + ritmo diario de los 90 días anteriores × días que quedan. */
  projected: number
  dailyAvg: number
  daysLeft: number
}

export function monthProjection(movements: Movement[], today: ISODate): MonthProjection {
  const monthStart = today.slice(0, 8) + '01'
  const [y, m] = today.split('-').map(Number)
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const day = +today.slice(8, 10)
  const historyFrom = fromMs(toMs(monthStart) - 90 * DAY)
  let spent = 0
  let history = 0
  for (const mv of movements) {
    if (mv.kind !== 'expense') continue
    if (mv.date >= monthStart && mv.date <= today) spent -= mv.amount
    else if (mv.date >= historyFrom && mv.date < monthStart) history -= mv.amount
  }
  const dailyAvg = history > 0 ? history / 90 : spent / Math.max(day, 1)
  const daysLeft = daysInMonth - day
  return { spent, projected: spent + dailyAvg * daysLeft, dailyAvg, daysLeft }
}

/** Días seguidos sin gastos hasta hoy (0 si hoy ya hubo alguno). */
export function noSpendStreak(movements: Movement[], today: ISODate): number {
  const spendDays = new Set(movements.filter((m) => m.kind === 'expense' && m.amount < 0 && m.date <= today).map((m) => m.date))
  if (!spendDays.size) return 0
  const first = [...spendDays].sort()[0]
  let n = 0
  for (let t = toMs(today); t >= toMs(first) && !spendDays.has(fromMs(t)); t -= DAY) n++
  return n
}

export interface BudgetStatus {
  category: Category
  spent: number
  budget: number
  /** gastado / presupuesto. */
  ratio: number
  /** Ritmo esperado a estas alturas de mes (día / días del mes). */
  pace: number
}

/** Presupuestos del mes en curso (con sus subcategorías). */
export function budgetStatus(movements: Movement[], categories: Category[], today: ISODate): BudgetStatus[] {
  const monthStart = today.slice(0, 8) + '01'
  const [y, m] = today.split('-').map(Number)
  const pace = +today.slice(8, 10) / new Date(Date.UTC(y, m, 0)).getUTCDate()
  return categories
    .filter((c) => c.kind === 'expense' && c.budgetMonthly && c.budgetMonthly > 0)
    .map((c) => {
      const ids = descendantIds([c.id], categories)
      const spent = movements.filter((mv) => ids.has(mv.categoryId) && mv.date >= monthStart && mv.date <= today).reduce((a, mv) => a - mv.amount, 0)
      return { category: c, spent, budget: c.budgetMonthly!, ratio: spent / c.budgetMonthly!, pace }
    })
    .sort((a, b) => b.ratio - a.ratio)
}

export interface UsualPace {
  /** Gastado este mes hasta `today`. */
  spent: number
  /** Media de lo gastado en los meses anteriores hasta el mismo día (null si no hay meses con que comparar). */
  usual: number | null
  /** Cuántos meses entran en la media. */
  months: number
}

/**
 * ¿Gastas más o menos que de costumbre? Lo de este mes hasta hoy frente a la media de los `months` meses anteriores
 * hasta el mismo día (el 31 cuenta como el último día de los meses cortos). Solo meses con algún movimiento.
 */
export function usualPace(movements: Pick<Movement, 'date' | 'amount' | 'kind'>[], today: ISODate, months = 3): UsualPace {
  const day = +today.slice(8, 10)
  const [y, m] = today.split('-').map(Number)
  const keys = Array.from({ length: months }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 2 - i, 1))
    return d.toISOString().slice(0, 7)
  })
  const spentIn = new Map(keys.map((k) => [k, 0]))
  const active = new Set<string>()
  const cur = today.slice(0, 7)
  let spent = 0
  for (const mv of movements) {
    const k = mv.date.slice(0, 7)
    if (k === cur) {
      if (mv.kind === 'expense' && mv.date <= today) spent -= mv.amount
      continue
    }
    if (!spentIn.has(k)) continue
    active.add(k)
    if (mv.kind === 'expense' && +mv.date.slice(8, 10) <= day) spentIn.set(k, spentIn.get(k)! - mv.amount)
  }
  const used = keys.filter((k) => active.has(k))
  const usual = used.length ? used.reduce((a, k) => a + spentIn.get(k)!, 0) / used.length : null
  return { spent: round2(spent), usual: usual == null ? null : round2(usual), months: used.length }
}

export interface PaceCause {
  categoryId: string
  name: string
  /** Cuánto más (o menos, en negativo) que de costumbre en esa categoría. */
  diff: number
}

/**
 * Lo gastado en cada categoría de primer nivel este mes hasta `today` y lo habitual: la media de los meses anteriores
 * hasta el mismo día, con los mismos meses que `usualPace`. Null si no hay meses con que comparar.
 */
export function categoryPace(movements: Movement[], categories: Category[], today: ISODate, months = 3): Map<string, { spent: number; usual: number }> | null {
  const { months: used } = usualPace(movements, today, months)
  if (!used) return null
  const day = +today.slice(8, 10)
  const [y, m] = today.split('-').map(Number)
  const from = new Date(Date.UTC(y, m - 1 - months, 1)).toISOString().slice(0, 10)
  const byId = new Map(categories.map((c) => [c.id, c]))
  const rootOf = (id: string) => {
    const seen = new Set<string>()
    for (let c = byId.get(id); c?.parentId && !seen.has(c.id); c = byId.get(c.parentId)) {
      seen.add(c.id)
      id = c.parentId
    }
    return id
  }
  const roots = new Map(categories.map((c) => [c.id, rootOf(c.id)]))
  const out = new Map<string, { spent: number; usual: number }>()
  for (const mv of movements) {
    if (mv.kind !== 'expense' || mv.date < from || mv.date > today || +mv.date.slice(8, 10) > day) continue
    const id = roots.get(mv.categoryId) ?? mv.categoryId
    let p = out.get(id)
    if (!p) out.set(id, (p = { spent: 0, usual: 0 }))
    if (mv.date.slice(0, 7) === today.slice(0, 7)) p.spent -= mv.amount
    else p.usual -= mv.amount / used
  }
  return out
}

/**
 * El porqué de `usualPace`: la categoría (de primer nivel) que más empuja en el mismo sentido que la diferencia total.
 * Null si no hay diferencia o si está repartida: señalar a una que pesa poco sería echarle la culpa sin razón.
 */
export function paceCause(movements: Movement[], categories: Category[], today: ISODate, months = 3): PaceCause | null {
  const { spent, usual } = usualPace(movements, today, months)
  const pace = categoryPace(movements, categories, today, months)
  if (usual == null || !pace || spent === usual) return null
  const total = spent - usual
  const [top] = [...pace].map(([id, p]) => [id, p.spent - p.usual] as const).sort((a, b) => (b[1] - a[1]) * Math.sign(total))
  if (!top || top[1] / total < 0.4) return null
  return { categoryId: top[0], name: categories.find((c) => c.id === top[0])?.name ?? 'Sin categoría', diff: round2(top[1]) }
}

/** El concepto en el que más se ha ido de unas categorías, entre dos fechas. */
export function mainConcept(movements: Movement[], categoryIds: Set<string>, from: ISODate, to: ISODate): string | null {
  const by = new Map<string, { label: string; total: number }>()
  for (const mv of movements) {
    if (mv.kind !== 'expense' || mv.date < from || mv.date > to || !categoryIds.has(mv.categoryId)) continue
    const c = by.get(mv.conceptKey) ?? { label: mv.concept, total: 0 }
    c.total -= mv.amount
    by.set(mv.conceptKey, c)
  }
  return [...by.values()].sort((a, b) => b.total - a.total)[0]?.label ?? null
}

const round2 = (n: number) => Math.round(n * 100) / 100
