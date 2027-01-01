import { outflow } from './accounts'
import { weigh } from './aggregate'
import { rootIndex } from './series'
import type { Category, ISODate, Movement } from './types'

export type BalanceMode = 'month' | 'cumulative'

export interface BalanceSeg {
  categoryId: string
  name: string
  color: string
  icon: string
  value: number
  /** Lo que ocupa en el platillo: su parte del total (algo menos que su importe si te han devuelto dinero aparte). */
  weight: number
}

export interface BalanceSnapshot {
  /** Mes mostrado (en acumulado, el último del tramo). */
  month: string
  income: BalanceSeg[]
  expense: BalanceSeg[]
  incomeTotal: number
  expenseTotal: number
  /** Devuelto en categorías donde ha vuelto más de lo que salió: ya está restado del total y no tiene franja. */
  returned: number
  /** Neto de transferencias en positivo = apartado a ahorro/inversión. */
  saved: number
  /** Ingresos − gastos. */
  net: number
  /** −1 … 1: positivo = pesan más los gastos (la balanza cae hacia ese lado). */
  tilt: number
}

const MAX_SEGMENTS = 7

/**
 * Lo que hay en cada platillo de la balanza en un mes (o acumulado hasta ese mes), por categoría raíz.
 * Más de 7 categorías se pliegan en «Otras» para que cada franja se pueda leer.
 */
export function balanceSnapshot(movements: Movement[], categories: Category[], months: string[], index: number, mode: BalanceMode): BalanceSnapshot {
  const month = months[Math.min(Math.max(index, 0), months.length - 1)] ?? ''
  const from = `${mode === 'month' ? month : months[0]}-01`
  return balanceBetween(movements, categories, from, `${month}-31`)
}

/** Lo mismo para cualquier tramo de fechas [from, to]: un día, una semana, un mes o lo acumulado. */
export function balanceBetween(movements: Movement[], categories: Category[], from: ISODate, to: ISODate): BalanceSnapshot {
  const month = to.slice(0, 7)
  const inRange = (d: ISODate) => d >= from && d <= to
  const root = rootIndex(categories)
  const byId = new Map(categories.map((c) => [c.id, c]))
  const sums = { income: new Map<string, number>(), expense: new Map<string, number>() }
  let saved = 0
  for (const m of movements) {
    if (!inRange(m.date)) continue
    if (m.kind === 'transfer') {
      saved += outflow(m)
      continue
    }
    const map = sums[m.kind]
    const id = root(m.categoryId)
    map.set(id, (map.get(id) ?? 0) + weigh(m))
  }
  const total = (map: Map<string, number>) => [...map.values()].reduce((a, v) => a + v, 0)
  const segs = (map: Map<string, number>): BalanceSeg[] => {
    const seen = [...map].filter(([, v]) => v > 0)
    const share = Math.max(0, total(map)) / Math.max(1e-9, total(new Map(seen)))
    const all = seen
      .map(([id, value]) => {
        const c = byId.get(id)
        return { categoryId: id, name: c?.name ?? 'Sin categoría', color: c?.color ?? '#8b8fa8', icon: c?.icon ?? 'CircleDashed', value, weight: value * share }
      })
      .sort((a, b) => b.value - a.value)
    if (all.length <= MAX_SEGMENTS) return all
    const rest = all.slice(MAX_SEGMENTS - 1)
    const value = rest.reduce((a, s) => a + s.value, 0)
    return [
      ...all.slice(0, MAX_SEGMENTS - 1),
      { categoryId: 'otras', name: `Otras (${rest.length})`, color: '#8b8fa8', icon: 'CircleDashed', value, weight: value * share },
    ]
  }
  const income = segs(sums.income)
  const expense = segs(sums.expense)
  const incomeTotal = total(sums.income)
  const expenseTotal = total(sums.expense)
  const heavier = Math.max(incomeTotal, expenseTotal, 1)
  return {
    month,
    income,
    expense,
    incomeTotal,
    expenseTotal,
    returned: [...sums.expense.values()].reduce((a, v) => a - Math.min(0, v), 0),
    saved,
    net: incomeTotal - expenseTotal,
    tilt: Math.max(-1, Math.min(1, (expenseTotal - incomeTotal) / heavier)),
  }
}
