import { isoOf, NO_ACCOUNT } from './period'
import type { Account, Movement } from './types'

const round2 = (n: number) => Math.round(n * 100) / 100

type Linked = Pick<Movement, 'kind' | 'accountId' | 'peerAccountId'>

/**
 * La otra cuenta de un traspaso, cuando es tuya y no trae sus movimientos (una virtual, el efectivo): este movimiento cuenta
 * también en ella, al revés. Si deja de ser un traspaso, deja de contar.
 */
export const peerOf = (m: Linked): string | undefined => (m.kind === 'transfer' && m.peerAccountId !== m.accountId && m.peerAccountId) || undefined

/** El mismo movimiento visto desde la otra cuenta: lo que sale de una entra en la otra. */
export function mirror<M extends Pick<Movement, 'amount' | 'accountId' | 'peerAccountId' | 'mirrored'>>(m: M): M {
  return { ...m, amount: -m.amount, accountId: m.peerAccountId, peerAccountId: m.accountId, mirrored: !m.mirrored }
}

/** Visto desde la cuenta en la que está guardado. */
export const natural = (m: Movement): Movement => (m.mirrored ? mirror(m) : m)

/** En qué cuenta está, para filtrar: sin ninguna, `NO_ACCOUNT`; si se está mirando desde fuera de la suya, nada. */
export const ownerOf = (m: Pick<Movement, 'accountId' | 'mirrored'>): string => m.accountId ?? (m.mirrored ? '' : NO_ACCOUNT)

/** Un traspaso como se ve desde las cuentas elegidas: si solo está una de las dos, desde ella sí sale o entra. */
export function seenFrom(m: Movement, chosen: Set<string>): Movement {
  const peer = peerOf(m)
  const other = peer ?? m.still
  const here = chosen.has(ownerOf(m))
  if (!other || chosen.has(other) === here || (!here && !peer)) return m
  return { ...(here ? m : mirror(m)), still: undefined }
}

/** De qué cuenta sale un traspaso y a cuál llega (sin decir, una que no está aquí). */
export const endsOf = (m: Linked & Pick<Movement, 'amount'>): { from?: string; to?: string } =>
  m.amount < 0 ? { from: m.accountId, to: peerOf(m) } : { from: peerOf(m), to: m.accountId }

/**
 * «De esta cuenta a esta otra», en lo que se guarda: un solo movimiento, en la del banco si hay una (ahí llegará el suyo) o,
 * si no, en la de origen, con la otra al otro lado.
 */
export function sidesOf(
  amount: number,
  from?: Pick<Account, 'id' | 'bank'>,
  to?: Pick<Account, 'id' | 'bank'>,
): Pick<Movement, 'amount' | 'accountId' | 'peerAccountId'> {
  const value = Math.abs(amount)
  if (to && (!from || (to.bank && !from.bank))) return { amount: value, accountId: to.id, peerAccountId: from?.id }
  // Entre dos bancos, el otro lado lo trae el otro banco.
  return { amount: -value, accountId: from?.id, peerAccountId: to?.bank ? undefined : to?.id }
}

/** ¿Es ahorrar (o sacar de lo ahorrado)? Si una sola de las dos es de ahorro; entre dos de ahorro, el dinero solo cambia de sitio. */
export const isSaving = (...sides: (Pick<Account, 'bank' | 'saving'> | undefined)[]): boolean => sides.filter((a) => a?.saving && !a.bank).length === 1

/**
 * Lo que saca un traspaso de tu dinero disponible; lo que vuelve, en negativo. Si solo cambia de sitio (`still`), nada. Para
 * sumar traspasos, siempre esto y nunca `amount`, sobre lo que da `fromPocket`.
 */
export const outflow = (m: Pick<Movement, 'amount' | 'still'>): number => (m.still ? 0 : -m.amount)

/** En qué cuenta está o, si es un traspaso a otra tuya, de cuál a cuál: «Banco → Hucha». */
export function accountPhrase(m: Linked & Pick<Movement, 'amount'>, nameOf: (id: string) => string | undefined): string | undefined {
  const own = m.accountId && nameOf(m.accountId)
  const peer = nameOf(peerOf(m) ?? '')
  if (!peer) return own || undefined
  return m.amount < 0 ? `${own || 'Otra cuenta'} → ${peer}` : `${peer} → ${own || 'otra cuenta'}`
}

/** Los IBAN de una cuenta: en una conectada, los que dice su banco (enteros o tapados); en las demás, los que le hayas puesto. */
export const ibansOf = ({ bank, match }: Pick<Account, 'bank' | 'match'>): string[] =>
  bank ? [bank.iban ?? bank.ibanMasked, ...(bank.info?.also ?? [])].filter((x): x is string => !!x) : (match?.ibans ?? [])

/**
 * Qué movimientos de fuera cambian el saldo de una cuenta: los de después de decir cuánto había. Los de antes ya están dentro
 * de esa cifra, y los de ese mismo día también, aunque el banco los traiga más tarde: se mira el saldo después de mover el
 * dinero. Lo que apuntas tú después cuenta siempre, sea del día que sea. Si no se sabe cuándo se dijo, ninguno.
 */
export function afterBalance({ balanceAt }: Pick<Account, 'balanceAt'>): (m: Pick<Movement, 'date' | 'createdAt' | 'source'>) => boolean {
  if (!balanceAt) return () => false
  const day = isoOf(new Date(balanceAt))
  return (m) => (m.source === 'manual' ? m.createdAt > balanceAt : m.date > day)
}

/** Las cuentas sin banco de antes de la 0.29 no decían desde cuándo cuenta su saldo: desde `at`, con todo lo anterior dentro. */
export const withBalanceDate = (a: Account, at: number): Account => (a.bank || a.opening === undefined || a.balanceAt ? a : { ...a, balanceAt: at })

/** Lo apuntado en una cuenta sin banco desde su saldo de partida: lo suyo y los traspasos que van a ella o vuelven. */
export function movedIn(
  account: Pick<Account, 'id' | 'balanceAt'>,
  movements: Pick<Movement, 'amount' | 'date' | 'source' | 'createdAt' | keyof Linked>[],
): number {
  const after = afterBalance(account)
  let net = 0
  for (const m of movements) {
    if (m.accountId === account.id) net += m.amount
    else if (peerOf(m) === account.id && after(m)) net -= m.amount
  }
  return round2(net)
}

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

/** La moneda, si el banco la dice. Algunos (Abanca) mandan «XXX», el código ISO de «sin moneda». */
export const realCurrency = (code?: string): string | undefined => (code && /^[A-Z]{3}$/.test(code) && code !== 'XXX' && code !== 'XTS' ? code : undefined)

/** En qué moneda está una cuenta: la de su saldo, la que dijo el banco al conectar o, si no se sabe, la tuya. */
export const accountCurrency = (a: Pick<Account, 'bank'>, mine: string): string =>
  realCurrency(a.bank?.balance?.currency) ?? realCurrency(a.bank?.currency) ?? mine

/** Lo que llegó en el mismo rato que lo más reciente es la última sincronización. */
const SAME_SYNC = 120_000

/** Todas las cuentas de un vistazo. Con las fechas reales: aquí importa cuándo se movió el dinero. */
export function accountsOverview(
  accounts: Account[],
  movements: Pick<Movement, 'amount' | 'date' | 'source' | 'createdAt' | keyof Linked>[],
  month: string,
  currency: string,
): AccountsOverview {
  const net = new Map<string, number>()
  const after = new Map(accounts.filter((a) => !a.bank).map((a) => [a.id, afterBalance(a)]))
  const byId = new Map<string, AccountSummary>(accounts.map((a) => [a.id, { balance: null, in: 0, out: 0, count: 0, fresh: 0, latest: 0 }]))
  let loose = 0
  const add = (s: AccountSummary, m: { date: string }, amount: number) => {
    s.count++
    if (!m.date.startsWith(month)) return
    if (amount > 0) s.in += amount
    else s.out -= amount
  }
  for (const m of movements) {
    const peer = peerOf(m)
    const other = peer ? byId.get(peer) : undefined
    if (other) {
      add(other, m, -m.amount)
      if (after.get(peer!)?.(m)) net.set(peer!, (net.get(peer!) ?? 0) - m.amount)
    }
    const s = m.accountId ? byId.get(m.accountId) : undefined
    if (!s) {
      if (!other) loose++
      continue
    }
    add(s, m, m.amount)
    net.set(m.accountId!, (net.get(m.accountId!) ?? 0) + m.amount)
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
    if (s.balance === null || accountCurrency(a, currency) !== currency) uncounted.push(a)
    else total += s.balance
  }
  return { byId, total: round2(total), uncounted, loose }
}

const KIND_LABEL = { cash: 'Efectivo', bank: 'Banco', other: 'Cuenta virtual' } as const

/** Qué es una cuenta, en una línea: «Abanca · ES12 •••• 3456», «Cuenta virtual · 2,5 % anual». */
export const accountLine = (a: Pick<Account, 'kind' | 'bank' | 'interest'>, locale: string): string =>
  (a.bank
    ? [a.bank.aspsp.name, a.bank.ibanMasked]
    : [KIND_LABEL[a.kind], a.interest && `${a.interest.rate.toLocaleString(locale, { maximumFractionDigits: 3 })} % anual`]
  )
    .filter(Boolean)
    .join(' · ')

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
