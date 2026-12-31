import { normalizeKey } from '../lib/text'
import { AUTO_CATEGORIES, findCategory } from './autocat'
import { REFUND_CATEGORY } from './refunds'
import type { Category, ISODate, Movement } from './types'

/** Lo que tarda como mucho en llegar un traspaso de un banco a otro. */
export const TRANSFER_DAYS = 5

const DAY = 86_400_000

/**
 * Los que no tienen otro del mismo importe y sentido contrario (como mucho a `days` días). Cada uno empareja una vez,
 * primero los más cercanos en el tiempo.
 */
export function unpaired<M extends Pick<Movement, 'id' | 'amount' | 'date'>>(movements: M[], days = Infinity): M[] {
  type Side = { id: string; at: number }
  const by = new Map<number, { out: Side[]; in: Side[] }>()
  for (const m of movements) {
    const k = Math.round(Math.abs(m.amount) * 100)
    const g = by.get(k) ?? { out: [], in: [] }
    g[m.amount < 0 ? 'out' : 'in'].push({ id: m.id, at: Date.parse(m.date) / DAY })
    by.set(k, g)
  }
  const paired = new Set<string>()
  for (const [k, g] of by) {
    if (!k) continue
    const pairs: { a: string; b: string; gap: number }[] = []
    for (const a of g.out) for (const b of g.in) if (Math.abs(a.at - b.at) <= days) pairs.push({ a: a.id, b: b.id, gap: Math.abs(a.at - b.at) })
    for (const { a, b } of pairs.sort((x, y) => x.gap - y.gap)) if (!paired.has(a) && !paired.has(b)) paired.add(a).add(b)
  }
  return movements.filter((m) => m.amount && !paired.has(m.id))
}

export interface Away<M> {
  /** Lo que ha salido (negativo) o entrado de más: está en cuentas que la app no ve. */
  net: number
  /** Los que no tienen el otro lado, de mayor a menor. */
  items: M[]
}

/**
 * Traspasos entre tus cuentas de los que solo se ve un lado: ese dinero ni se ha gastado ni está en las cuentas de aquí.
 * O falta añadir esa cuenta, o no era un traspaso sino un pago.
 */
export function awayTransfers<M extends Pick<Movement, 'id' | 'amount' | 'date' | 'categoryId'>>(
  movements: M[],
  categoryId: string | undefined,
  since: ISODate,
): Away<M> {
  // Se empareja con todo y luego se corta: el otro lado puede ser de unos días antes.
  const items = unpaired(
    movements.filter((m) => m.categoryId === categoryId),
    TRANSFER_DAYS,
  ).filter((m) => m.date >= since)
  return {
    net: Math.round(items.reduce((a, m) => a + m.amount, 0) * 100) / 100,
    items: items.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount) || b.date.localeCompare(a.date)),
  }
}

/** Lo que ha salido de tus cuentas sin gastarse, según a dónde ha ido. En negativo, lo que ha vuelto de ahí. */
export interface Aside {
  savings: number
  own: number
}

/** Todo lo de traspaso es ahorro, menos lo que va de una cuenta tuya a otra y las compras devueltas, que se anulan solas. */
export function asideOf(movements: Pick<Movement, 'amount' | 'kind' | 'categoryId'>[], categories: Category[]): Aside {
  const own = findCategory(AUTO_CATEGORIES.ownTransfer, categories)
  const refunded = categories.find((c) => c.kind === 'transfer' && normalizeKey(c.name) === normalizeKey(REFUND_CATEGORY))?.id
  const out: Aside = { savings: 0, own: 0 }
  for (const m of movements) if (m.kind === 'transfer' && m.categoryId !== refunded) out[m.categoryId === own ? 'own' : 'savings'] -= m.amount
  return out
}

/** «500 € a ahorro y 300 € a otras cuentas tuyas»; si todo va al mismo sitio, solo el sitio. */
export function asidePhrase({ savings, own }: Aside, money: (v: number) => string): string | undefined {
  const parts = [
    { value: savings, where: 'ahorro' },
    { value: own, where: 'otras cuentas tuyas' },
  ].filter((p) => Math.abs(p.value) >= 1)
  if (parts.length === 1) return `${parts[0].value > 0 ? 'A' : 'De'} ${parts[0].where}`
  return parts.map((p) => `${money(Math.abs(p.value))} ${p.value > 0 ? 'a' : 'de'} ${p.where}`).join(' y ') || undefined
}
