import type { Account, Movement } from './types'

export interface AccountSummary {
  /** Lo que hay: el saldo del banco o, en las demás, lo que había más lo apuntado. Nulo si no se sabe. */
  balance: number | null
  /** Lo que ha entrado y salido este mes, con traspasos: es la vida de la cuenta, no tus gastos. */
  in: number
  out: number
  count: number
  /** Lo que trajo la última sincronización y cuándo. */
  fresh: number
  latest: number
}

export interface AccountsOverview {
  byId: Map<string, AccountSummary>
  /** Suma de los saldos que se saben, en tu moneda. */
  total: number
  /** Las que no entran en la suma: sin saldo o en otra moneda. */
  uncounted: Account[]
  /** Movimientos que no están en ninguna cuenta. */
  loose: number
}

/** Lo que llegó en el mismo rato que lo más reciente es la última sincronización. */
const SAME_SYNC = 120_000
const round2 = (n: number) => Math.round(n * 100) / 100

/** Todas las cuentas de un vistazo. Con las fechas reales: aquí importa cuándo se movió el dinero. */
export function accountsOverview(
  accounts: Account[],
  movements: Pick<Movement, 'accountId' | 'amount' | 'date' | 'source' | 'createdAt'>[],
  month: string,
  currency: string,
): AccountsOverview {
  const net = new Map<string, number>()
  const byId = new Map<string, AccountSummary>(accounts.map((a) => [a.id, { balance: null, in: 0, out: 0, count: 0, fresh: 0, latest: 0 }]))
  let loose = 0
  for (const m of movements) {
    const s = m.accountId ? byId.get(m.accountId) : undefined
    if (!s) {
      loose++
      continue
    }
    s.count++
    net.set(m.accountId!, (net.get(m.accountId!) ?? 0) + m.amount)
    if (m.date.startsWith(month)) {
      if (m.amount > 0) s.in += m.amount
      else s.out -= m.amount
    }
    if (m.source === 'bank' && m.createdAt > s.latest) s.latest = m.createdAt
  }
  for (const m of movements) {
    const s = m.source === 'bank' && m.accountId ? byId.get(m.accountId) : undefined
    if (s && s.latest - m.createdAt < SAME_SYNC) s.fresh++
  }
  let total = 0
  const uncounted: Account[] = []
  for (const a of accounts) {
    const s = byId.get(a.id)!
    s.in = round2(s.in)
    s.out = round2(s.out)
    if (a.bank) s.balance = a.bank.balance?.amount ?? null
    else if (a.opening !== undefined) s.balance = round2(a.opening + (net.get(a.id) ?? 0))
    if (s.balance === null || (a.bank && a.bank.currency !== currency)) uncounted.push(a)
    else total += s.balance
  }
  return { byId, total: round2(total), uncounted, loose }
}

const KIND_ICON = { cash: 'Banknote', bank: 'Landmark', other: 'Wallet' } as const
export const accountIcon = (a: Pick<Account, 'icon' | 'kind'>): string => a.icon ?? KIND_ICON[a.kind]

/** Iconos que se ofrecen para una cuenta. */
export const ACCOUNT_ICONS = [
  'Landmark',
  'Wallet',
  'Banknote',
  'CreditCard',
  'PiggyBank',
  'Coins',
  'TrendingUp',
  'House',
  'Car',
  'Plane',
  'Users',
  'Heart',
  'Baby',
  'Briefcase',
  'Smartphone',
  'Gift',
]
