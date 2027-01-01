import { mirror, outflow, peerOf } from './accounts'
import { AUTO_CATEGORIES, findCategory } from './autocat'
import { NO_ACCOUNT } from './period'
import { isRefundCategory } from './refunds'
import type { Account, Category, ISODate, Movement } from './types'

/** Lo que tarda como mucho en llegar un traspaso de un banco a otro. */
export const TRANSFER_DAYS = 5

const DAY = 86_400_000

type Side = Pick<Movement, 'id' | 'amount' | 'date' | 'accountId' | 'twinId'>

/** Cada uno con otro del mismo importe y sentido contrario, una vez: primero los de menos distancia (`gap`; sin ella, no valen). */
function pairsOf<M extends Pick<Movement, 'id' | 'amount'>>(movements: M[], gap: (out: M, back: M) => number | undefined): Map<string, string> {
  const by = new Map<number, { out: M[]; in: M[] }>()
  for (const m of movements) {
    const k = Math.round(Math.abs(m.amount) * 100)
    const g = by.get(k) ?? { out: [], in: [] }
    g[m.amount < 0 ? 'out' : 'in'].push(m)
    by.set(k, g)
  }
  const paired = new Map<string, string>()
  for (const [k, g] of by) {
    if (!k) continue
    const pairs = g.out.flatMap((a) => g.in.flatMap((b) => ({ a: a.id, b: b.id, gap: gap(a, b) ?? Infinity }))).filter((p) => p.gap < Infinity)
    for (const { a, b } of pairs.sort((x, y) => x.gap - y.gap)) if (!paired.has(a) && !paired.has(b)) paired.set(a, b).set(b, a)
  }
  return paired
}

const daysApart = (a: Side, b: Side) => Math.abs(Date.parse(a.date) - Date.parse(b.date)) / DAY

/**
 * Los dos lados de cada traspaso: el que se sabe (`twinId`) y, si no, el de otra cuenta en días cercanos. Sin decir la cuenta,
 * puede ser cualquiera.
 */
export const transferPairs = (movements: Side[]): Map<string, string> =>
  pairsOf(movements, (a, b) => {
    if (a.twinId === b.id || b.twinId === a.id) return -1
    const days = a.accountId && a.accountId === b.accountId ? Infinity : daysApart(a, b)
    return days <= TRANSFER_DAYS ? days : undefined
  })

/** Los traspasos sin otro lado a la vista. */
export function oneSided<M extends Side>(movements: M[]): M[] {
  const paired = transferPairs(movements)
  return movements.filter((m) => m.amount && !paired.has(m.id))
}

/** Los que no tienen otro igual en sentido contrario, sea cuando sea. */
export function unpaired<M extends Side>(movements: M[]): M[] {
  const paired = pairsOf(movements, daysApart)
  return movements.filter((m) => m.amount && !paired.has(m.id))
}

/** El otro lado de un traspaso, si está en otra de las cuentas de aquí. */
export function otherSide<M extends Side & Pick<Movement, 'kind' | 'peerAccountId'>>(m: M, movements: M[]): M | undefined {
  if (m.kind !== 'transfer' || peerOf(m)) return undefined
  const size = Math.abs(m.amount)
  const same = movements.filter((x) => x.kind === 'transfer' && !peerOf(x) && Math.abs(Math.abs(x.amount) - size) < 0.005)
  const id = transferPairs(same).get(m.id)
  const other = id ? same.find((x) => x.id === id) : undefined
  return other && other.accountId !== m.accountId ? other : undefined
}

/** Lo que hay que saber para mirar los traspasos desde tu dinero disponible. */
export interface Pocket {
  /** «Traspasos entre mis cuentas». */
  own: string
  /** «Compras devueltas»: se anulan solas. */
  refunds: string[]
  /** Las cuentas virtuales de ahorro. */
  saving: string[]
}

export const pocketOf = (accounts: Pick<Account, 'id' | 'bank' | 'saving'>[], categories: Pick<Category, 'id' | 'name' | 'kind'>[]): Pocket => ({
  own: findCategory(AUTO_CATEGORIES.ownTransfer, categories) ?? '',
  refunds: categories.filter(isRefundCategory).map((c) => c.id),
  saving: accounts.filter((a) => a.saving && !a.bank).map((a) => a.id),
})

/**
 * Los traspasos vistos desde tu dinero disponible, que es como se suman (`outflow`). Lo apuntado en una cuenta de ahorro se
 * mira al revés: lo que entra en ella se aparta y lo que sale vuelve. Y lo que solo cambia de sitio entre dos de aquí no
 * sale ni entra (`still`): entre dos bancos hay un movimiento en cada uno y se anulan; con una cuenta virtual, uno solo.
 */
export function fromPocket(movements: Movement[], { own, refunds, saving }: Pocket): Movement[] {
  const [aside, refunded] = [new Set(saving), new Set(refunds)]
  const inAside = (m: Movement) => !!m.accountId && aside.has(m.accountId)
  const moves = (m: Movement) => m.kind === 'transfer' && !refunded.has(m.categoryId)
  const alone = movements.filter((m) => moves(m) && !peerOf(m))
  // Apuntado en una de ahorro sin decir de dónde viene: si ya lo trajo un banco, cuenta allí.
  const pairs = alone.some(inAside) ? transferPairs(alone) : undefined
  const byId = pairs && new Map(alone.map((m) => [m.id, m]))
  let changed = false
  const out = movements.map((m) => {
    if (!moves(m)) return m
    const peer = peerOf(m)
    const other = !peer && inAside(m) ? byId?.get(pairs?.get(m.id) ?? '') : undefined
    // De una hucha a otra no se ahorra más, lo diga la categoría o no.
    const still = peer
      ? (m.categoryId === own || (inAside(m) && aside.has(peer))) && peer
      : other && other.accountId !== m.accountId && (other.accountId ?? NO_ACCOUNT)
    if (!still && !inAside(m)) return m
    changed = true
    return still ? { ...m, still } : mirror(m)
  })
  return changed ? out : movements
}

export interface Away<M> {
  /** Lo que ha salido (negativo) o entrado de más: está en cuentas que la app no ve. */
  net: number
  /** Los que no tienen el otro lado, de mayor a menor. */
  items: M[]
}

/**
 * Traspasos entre tus cuentas de los que solo se ve un lado: ese dinero ni se ha gastado ni está en las cuentas de aquí.
 * O falta añadir esa cuenta, o no era un traspaso sino un pago. Los de una cuenta virtual no: ya se sabe dónde están.
 */
export function awayTransfers<M extends Side & Pick<Movement, 'categoryId' | 'kind' | 'peerAccountId'>>(
  movements: M[],
  categoryId: string | undefined,
  since: ISODate,
): Away<M> {
  // Se empareja con todo y luego se corta: el otro lado puede ser de unos días antes.
  const items = oneSided(movements.filter((m) => m.categoryId === categoryId && !peerOf(m))).filter((m) => m.date >= since)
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

/** Todo lo de traspaso es ahorro, menos lo que va a otra cuenta tuya que no está aquí y las compras devueltas, que se anulan solas. */
export function asideOf(movements: Pick<Movement, 'amount' | 'kind' | 'categoryId' | 'still'>[], categories: Category[]): Aside {
  const own = findCategory(AUTO_CATEGORIES.ownTransfer, categories)
  const refunded = categories.find(isRefundCategory)?.id
  const out: Aside = { savings: 0, own: 0 }
  for (const m of movements) if (m.kind === 'transfer' && m.categoryId !== refunded) out[m.categoryId === own ? 'own' : 'savings'] += outflow(m)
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
