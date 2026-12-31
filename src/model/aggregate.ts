import { normalizeKey } from '../lib/text'
import { fineMatcher, searchMatcher } from './fineFilter'
import { inPeriod, NEW_DAYS, NO_ACCOUNT, resolvePeriod, type Filters } from './period'
import type { Category, ISODate, Kind, Movement } from './types'

/** Ids de una categoría y todas sus descendientes. */
export function descendantIds(rootIds: string[], categories: Category[]): Set<string> {
  const children = new Map<string, string[]>()
  for (const c of categories) {
    if (!c.parentId) continue
    const list = children.get(c.parentId) ?? []
    list.push(c.id)
    children.set(c.parentId, list)
  }
  const out = new Set<string>()
  const stack = [...rootIds]
  while (stack.length) {
    const id = stack.pop()!
    if (out.has(id)) continue
    out.add(id)
    stack.push(...(children.get(id) ?? []))
  }
  return out
}

export function applyFilters(movements: Movement[], filters: Filters, categories: Category[], now: ISODate, fiscalYearStart = 1): Movement[] {
  const range = resolvePeriod(filters.period, now, fiscalYearStart)
  const kinds = new Set(filters.kinds)
  const cats = filters.categoryIds.length ? descendantIds(filters.categoryIds, categories) : null
  const without = filters.fine?.notCategoryIds?.length ? descendantIds(filters.fine.notCategoryIds, categories) : null
  const catName = filters.search.trim() ? new Map(categories.map((c) => [c.id, normalizeKey(c.name)])) : null
  const found = searchMatcher(filters.search, (id) => catName?.get(id))
  const fine = fineMatcher(filters.fine, movements)
  const accounts = filters.accountIds?.length ? new Set(filters.accountIds) : null
  const origin = filters.origin ?? 'all'
  const fresh = Date.parse(now) - NEW_DAYS * 86_400_000
  const fromOrigin = (m: Movement) =>
    origin === 'all' ||
    (origin === 'bank' && m.source === 'bank') ||
    (origin === 'manual' && m.source === 'manual') ||
    (origin === 'import' && (m.source === 'import' || m.source === 'sample')) ||
    (origin === 'new' && m.source === 'bank' && m.createdAt >= fresh)
  return movements.filter(
    (m) =>
      kinds.has(m.kind) &&
      inPeriod(m.date, range) &&
      (!cats || cats.has(m.categoryId)) &&
      !without?.has(m.categoryId) &&
      (!accounts || accounts.has(m.accountId ?? NO_ACCOUNT)) &&
      fromOrigin(m) &&
      (!fine || fine(m)) &&
      (!found || found(m)),
  )
}

export interface Totals {
  income: number
  /** En positivo. */
  expense: number
  /** Neto de transferencias: negativo = se apartó dinero. */
  transfer: number
  /** Ingresos − gastos. */
  net: number
  /** (ingresos − gastos) / ingresos, o null sin ingresos. */
  savingsRate: number | null
  count: number
}

export function totals(movements: Movement[]): Totals {
  let income = 0
  let expense = 0
  let transfer = 0
  for (const m of movements) {
    if (m.kind === 'income') income += m.amount
    else if (m.kind === 'expense') expense -= m.amount
    else transfer += m.amount
  }
  const net = income - expense
  return { income, expense, transfer, net, savingsRate: income > 0 ? net / income : null, count: movements.length }
}

/** Signo canónico: gastos en negativo, ingresos en positivo; las transferencias conservan el suyo. */
export function signFor(kind: Kind, amount: number): number {
  if (kind === 'expense') return -Math.abs(amount)
  if (kind === 'income') return Math.abs(amount)
  return amount
}

export function dataBounds(movements: Movement[]): { from: ISODate; to: ISODate } | null {
  if (!movements.length) return null
  let from = movements[0].date
  let to = from
  for (const m of movements) {
    if (m.date < from) from = m.date
    if (m.date > to) to = m.date
  }
  return { from, to }
}

export function yearsWithData(movements: Movement[]): number[] {
  return [...new Set(movements.map((m) => Number(m.date.slice(0, 4))))].sort((a, b) => b - a)
}
