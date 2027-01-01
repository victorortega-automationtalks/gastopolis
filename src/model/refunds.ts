import { isPersonal } from './autocat'
import { groupKey } from './classify'
import { normalizeKey } from '../lib/text'
import type { Category, Movement } from './types'

/** Días tras una compra en los que un ingreso del mismo importe y comercio se toma por su devolución. */
export const REFUND_DAYS = 90

/** Categoría (de traspaso) donde quedan la compra y su devolución: se anulan, no cuentan como gasto ni como ingreso. */
export const REFUND_CATEGORY = 'Compras devueltas'
export const isRefundCategory = (c: Pick<Category, 'name' | 'kind'> | undefined) =>
  c?.kind === 'transfer' && normalizeKey(c.name) === normalizeKey(REFUND_CATEGORY)

const DAY = 86_400_000
const ms = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))

/**
 * Compras devueltas: un ingreso con el mismo importe que un gasto anterior (hasta `days` días antes) y del mismo
 * comercio («Www.Amazon* AB12» y «Devolución Amazon» cuentan como el mismo). Cada gasto empareja con una sola
 * devolución, la más cercana en fecha. Bizum queda fuera: que un amigo te pague su parte no anula lo que tú gastaste.
 */
export function refundPairs(movements: Pick<Movement, 'id' | 'date' | 'amount' | 'concept' | 'kind'>[], days = REFUND_DAYS): [string, string][] {
  const expenses = new Map<string, { id: string; date: string; key: string }[]>()
  for (const m of movements) {
    if (m.kind !== 'expense' || m.amount >= 0 || isPersonal(m.concept)) continue
    const key = groupKey(m.concept)
    if (!key) continue
    const k = String(Math.round(-m.amount * 100))
    const list = expenses.get(k) ?? []
    list.push({ id: m.id, date: m.date, key })
    expenses.set(k, list)
  }
  const used = new Set<string>()
  const out: [string, string][] = []
  // Lo que devuelve un comercio puede estar ya restando en su categoría de gasto.
  const incomes = movements.filter((m) => m.kind !== 'transfer' && m.amount > 0 && !isPersonal(m.concept)).sort((a, b) => a.date.localeCompare(b.date))
  for (const inc of incomes) {
    const key = groupKey(inc.concept)
    if (!key) continue
    const t = ms(inc.date)
    const match = (expenses.get(String(Math.round(inc.amount * 100))) ?? [])
      .filter((e) => !used.has(e.id) && e.key === key && ms(e.date) <= t && t - ms(e.date) <= days * DAY)
      .sort((a, b) => b.date.localeCompare(a.date))[0]
    if (!match) continue
    used.add(match.id)
    out.push([match.id, inc.id])
  }
  return out
}

/** La devolución de una compra, o la compra de una devolución, cuando las dos están ya en «Compras devueltas». */
export function refundOf(m: Movement, movements: Movement[]): Movement | undefined {
  const same = movements.filter((x) => x.categoryId === m.categoryId && Math.abs(Math.abs(x.amount) - Math.abs(m.amount)) < 0.005)
  const pair = refundPairs(same.map((x) => ({ ...x, kind: x.amount < 0 ? 'expense' : 'income' }))).find((p) => p.includes(m.id))
  return pair && same.find((x) => x.id !== m.id && pair.includes(x.id))
}
