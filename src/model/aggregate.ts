import { normalizeKey } from '../lib/text'
import { fineMatcher, searchMatcher } from './fineFilter'
import { outflow, ownerOf, seenFrom } from './accounts'
import { inPeriod, NEW_DAYS, resolvePeriod, type Filters } from './period'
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
  const fits = (m: Movement) =>
    kinds.has(m.kind) &&
    inPeriod(m.date, range) &&
    (!cats || cats.has(m.categoryId)) &&
    !without?.has(m.categoryId) &&
    (!accounts || accounts.has(ownerOf(m))) &&
    fromOrigin(m) &&
    (!fine || fine(m)) &&
    (!found || found(m))
  // Un traspaso a una cuenta virtual, mirando solo esa cuenta, es dinero que entra.
  return accounts ? movements.map((m) => seenFrom(m, accounts)).filter(fits) : movements.filter(fits)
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
    else transfer -= outflow(m)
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

/** Lo que suma un movimiento en lo suyo: lo gastado o lo ingresado, en positivo. Lo que te devuelven sale en negativo: resta. */
export function weigh(m: Pick<Movement, 'kind' | 'amount'>): number {
  return m.kind === 'expense' ? -m.amount : m.kind === 'income' ? m.amount : Math.abs(m.amount)
}

/** Lo que suman las cifras que suman, sin contar las que restan. */
export const grossOf = (values: number[]) => values.reduce((a, v) => a + Math.max(0, v), 0)

/**
 * Qué parte es cada cifra (0…1). Se mide sobre lo que suma: sobre el neto, con dinero devuelto de por medio, las partes
 * juntas pasarían del 100 %. Lo que resta no es parte de nada: null.
 */
export function shareOf(values: number[]): (v: number) => number | null {
  const gross = grossOf(values)
  return (v) => (gross > 0 && v >= 0 ? v / gross : null)
}

/** Dinero que vuelve de un gasto (un Bizum por tu parte de la cena, una entrada revendida): está en gastos y resta. */
export const isReturned = (m: Pick<Movement, 'kind' | 'amount'>) => m.kind === 'expense' && m.amount > 0

/**
 * El importe de un movimiento al pasar a una categoría de tipo `kind`. Si lo dice el banco, no se toca: lo que entró, entró,
 * y en una categoría de gasto resta. Lo apuntado a mano o importado cambia de signo entre gasto e ingreso: ahí lo que
 * estaba mal era el tipo.
 */
export function amountAs(kind: Kind, m: Pick<Movement, 'amount' | 'kind' | 'source' | 'externalId'>): number {
  return m.kind === kind || m.kind === 'transfer' || kind === 'transfer' || isFromBank(m) ? m.amount : signFor(kind, m.amount)
}

/** Lo ha traído el banco, o el banco ha confirmado que es suyo: su sentido (entra o sale) es un hecho. */
export const isFromBank = (m: Pick<Movement, 'source' | 'externalId'>) => m.source === 'bank' || !!m.externalId

/** Cómo cambian las cifras si estos movimientos pasan a una categoría de otro tipo, dicho con lo que de verdad entró y salió. */
export function turnPhrase(
  to: Kind,
  movements: Pick<Movement, 'amount' | 'kind' | 'source' | 'externalId'>[],
  money: (v: number) => string,
): string | undefined {
  const turned = movements.filter((m) => m.kind !== to)
  if (!turned.length) return undefined
  if (to === 'transfer') return 'Dejan de contar como gasto o ingreso.'
  const values = turned.map((m) => weigh({ kind: to, amount: amountAs(to, m) }))
  const [adds, subtracts] = [grossOf(values), grossOf(values.map((v) => -v))]
  const where = to === 'expense' ? 'lo gastado' : 'lo ingresado'
  if (!subtracts) return `Suman ${money(adds)} a ${where}.`
  return adds ? `Suman ${money(adds)} a ${where} y restan ${money(subtracts)}.` : `Restan ${money(subtracts)} de ${where}.`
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
