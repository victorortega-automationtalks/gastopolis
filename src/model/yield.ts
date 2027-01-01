import { afterBalance, peerOf } from './accounts'
import { fmtDate } from './format'
import { isoOf } from './period'
import type { Account, AutoPosting, Every, Fee, Interest, ISODate, Movement } from './types'

/**
 * Lo que una cuenta virtual gana o paga sola: los intereses de lo que hay en ella cada día y su comisión. Se apuntan cuando
 * toca como movimientos de verdad (un ingreso, un gasto), así que el saldo varía cada mes como en el banco y se ven, se
 * corrigen y se borran como cualquier otro.
 */

export const EVERY_LABEL: Record<Every, string> = { month: 'Cada mes', quarter: 'Cada trimestre', year: 'Cada año' }
const MONTHS: Record<Every, number> = { month: 1, quarter: 3, year: 12 }

const DAY = 86_400_000
const toMs = (d: ISODate) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))
const iso = (t: number): ISODate => new Date(t).toISOString().slice(0, 10)
const round2 = (n: number) => Math.round(n * 100) / 100

type Schedule = Pick<Interest, 'every' | 'next' | 'day'>

/** La fecha de cobro que cae `n` veces después (o antes) de la próxima. El 31, en un mes corto, es su último día. */
export function dueDate({ next, every, day }: Schedule, n = 0): ISODate {
  const month = Date.UTC(+next.slice(0, 4), +next.slice(5, 7) - 1 + n * MONTHS[every], 1)
  const last = new Date(Date.UTC(new Date(month).getUTCFullYear(), new Date(month).getUTCMonth() + 1, 0)).getUTCDate()
  return iso(month + (Math.min(day, last) - 1) * DAY)
}

/** Un cobro que empieza un día y se repite. Si es el último de su mes, lo será siempre (28 de febrero, 31 de marzo…). */
export function startOn(date: ISODate, every: Every): Schedule {
  const day = +date.slice(8, 10)
  const last = iso(toMs(date) + DAY).slice(5, 7) !== date.slice(5, 7)
  return { next: date, every, day: last ? 31 : day }
}

/** El día 1 del mes que viene: lo que se propone como próximo cobro. */
export const nextMonth = (today: ISODate): ISODate => dueDate({ next: today, every: 'month', day: 1 }, 1)

export type YieldMovement = Pick<Movement, 'id' | 'date' | 'amount' | 'kind' | 'source' | 'createdAt' | 'accountId' | 'peerAccountId' | 'auto'>

export interface Posting {
  date: ISODate
  /** Con signo: los intereses entran (ya sin la retención) y la comisión sale. */
  amount: number
  auto: AutoPosting
}

export interface Settled {
  added: Posting[]
  /** Los ya apuntados que cambian porque después ha llegado un traspaso de aquellos días. */
  changed: (Posting & { id: string })[]
  /** Con la próxima fecha puesta al día. */
  interest?: Interest
  fee?: Fee
}

/** El saldo de una cuenta al final de cualquier día: el de ahora menos lo que se ha movido después. */
class Balance {
  /** Todo lo que se ha movido, por día. */
  private readonly moved = new Map<ISODate, number>()
  private now: number
  constructor(now: number) {
    this.now = now
  }
  /** Algo que pasó un día y que ya está contado en el saldo de ahora. */
  past(date: ISODate, amount: number) {
    this.moved.set(date, (this.moved.get(date) ?? 0) + amount)
  }
  /** Algo nuevo: cambia también el saldo de ahora. */
  add(date: ISODate, amount: number) {
    this.past(date, amount)
    this.now += amount
  }
  /** Suma de los saldos de cada día de `from` a la víspera de `to`, sin contar los que estuvo en rojo. */
  sum(from: ISODate, to: ISODate): number {
    let b = this.now
    for (const [d, v] of this.moved) if (d >= from) b -= v
    let total = 0
    for (let t = toMs(from); t < toMs(to); t += DAY) {
      b += this.moved.get(iso(t)) ?? 0
      total += Math.max(0, b)
    }
    return total
  }
}

/** Los intereses de un periodo: el tipo anual sobre lo que hubo cada día, menos la retención. */
function interestOf(balance: Balance, auto: Required<Pick<AutoPosting, 'from' | 'rate' | 'tax'>>, to: ISODate): { amount: number; gross: number } {
  const gross = round2((balance.sum(auto.from, to) * auto.rate) / 100 / 365)
  return { gross, amount: round2(gross - round2((gross * auto.tax) / 100)) }
}

const MAX = 1000

/**
 * Lo que toca apuntar en una cuenta hasta hoy. Es lo mismo se llame una vez al mes o veinte al día: cada cobro pasa `next` al
 * siguiente, así que lo que borres no vuelve. Lo anterior a decir cuánto había ya está dentro de ese saldo y no se apunta.
 * `null` si no hay nada que hacer.
 */
export function settle(account: Account, movements: YieldMovement[], today: ISODate): Settled | null {
  if (account.bank || (!account.interest && !account.fee)) return null
  const after = afterBalance(account)
  const mine = movements.filter((m) => m.accountId === account.id || peerOf(m) === account.id)
  const own = (m: YieldMovement) => m.accountId === account.id
  const known = account.opening !== undefined
  const balance = new Balance((account.opening ?? 0) + mine.reduce((a, m) => a + (own(m) ? m.amount : after(m) ? -m.amount : 0), 0))
  for (const m of mine) balance.past(m.date, own(m) ? m.amount : -m.amount)

  const out: Settled = { added: [], changed: [], interest: account.interest && { ...account.interest }, fee: account.fee && { ...account.fee } }
  // Un traspaso que llega con retraso cambia los intereses de aquellos días. En orden: los de un mes cuentan en el siguiente.
  if (known)
    for (const m of mine.filter((m) => m.auto?.type === 'interest' && own(m) && after(m)).sort((a, b) => a.date.localeCompare(b.date))) {
      const auto = { ...m.auto!, rate: m.auto!.rate ?? 0, tax: m.auto!.tax ?? 0 }
      const { amount, gross } = interestOf(balance, auto, m.date)
      if (amount === m.amount || amount <= 0) continue
      balance.add(m.date, amount - m.amount)
      out.changed.push({ id: m.id, date: m.date, amount, auto: { ...auto, gross } })
    }

  const due = (s?: Schedule) => (s && s.next <= today ? s.next : undefined)
  for (let i = 0; i < MAX; i++) {
    const { interest, fee } = out
    const dates = [due(interest), due(fee)].filter((d): d is ISODate => !!d)
    if (!dates.length) break
    const date = dates.sort()[0]
    // Lo de antes de aquel día ya estaba en el saldo que dijiste.
    const counts = !account.balanceAt || date >= isoOf(new Date(account.balanceAt))
    if (fee && fee.next === date) {
      if (counts && fee.amount > 0) out.added.push({ date, amount: -fee.amount, auto: { type: 'fee', from: dueDate(fee, -1) } })
      if (counts) balance.add(date, -fee.amount)
      out.fee = { ...fee, next: dueDate(fee, 1) }
    } else if (interest) {
      const auto = { type: 'interest' as const, from: dueDate(interest, -1), rate: interest.rate, tax: interest.tax }
      const { amount, gross } = known && counts ? interestOf(balance, auto, date) : { amount: 0, gross: 0 }
      if (amount > 0) {
        out.added.push({ date, amount, auto: { ...auto, gross } })
        balance.add(date, amount)
      }
      out.interest = { ...interest, next: dueDate(interest, 1) }
    }
  }
  const moved = out.interest?.next !== account.interest?.next || out.fee?.next !== account.fee?.next
  return out.changed.length || moved ? out : null
}

export interface Forecast {
  /** Lo próximo que entra por intereses. */
  next?: Posting
  /** En los doce meses siguientes, con lo que hay ahora y sin contar más traspasos. */
  interest: number
  fee: number
}

/** «El 1 feb 2027 entrarán unos 8,43 € y en un año, unos 101 €. La comisión serán 12 € al año.» */
export function forecastPhrase({ next, interest, fee }: Forecast, money: (v: number) => string): string | undefined {
  const parts = [
    next && `El ${fmtDate(next.date)} entrarán unos ${money(next.amount)}${interest > next.amount ? ` y en un año, unos ${money(interest)}` : ''}.`,
    fee > 0 && `La comisión ${fee === 1 ? 'será' : 'serán'} ${money(fee)} al año.`,
  ]
  return parts.filter(Boolean).join(' ') || undefined
}

/** Lo que se acaba de apuntar solo: «Intereses de B100: +8,43 €». Si son varios, la suma. */
export function postedPhrase(posted: Pick<Movement, 'concept' | 'amount' | 'auto'>[], money: (v: number) => string): string {
  const total = round2(posted.reduce((a, m) => a + m.amount, 0))
  const types = new Set(posted.map((m) => m.auto?.type))
  const what =
    posted.length === 1 ? posted[0].concept : types.size > 1 ? 'Intereses y comisiones al día' : types.has('fee') ? 'Comisiones al día' : 'Intereses al día'
  return `${what}: ${total > 0 ? '+' : ''}${money(total)}`
}

/** Cuánto entrará y saldrá solo si no se mueve nada más. */
export function forecast(account: Account, movements: YieldMovement[], today: ISODate): Forecast {
  const year = iso(Date.UTC(+today.slice(0, 4) + 1, +today.slice(5, 7) - 1, +today.slice(8, 10)))
  const added = settle(account, movements, year)?.added.filter((p) => p.date > today) ?? []
  const sum = (type: AutoPosting['type']) => round2(Math.abs(added.reduce((a, p) => a + (p.auto.type === type ? p.amount : 0), 0)))
  return { next: added.find((p) => p.auto.type === 'interest'), interest: sum('interest'), fee: sum('fee') }
}
