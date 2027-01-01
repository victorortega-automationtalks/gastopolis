import { describe, expect, it } from 'vitest'
import { CATEGORY_ICONS } from '../ui/iconRegistry'
import { ACCOUNT_ICONS, accountCurrency, accountIcon, accountLine, accountsOverview, endsOf, isSaving, sidesOf } from './accounts'
import type { Account, BankLink } from './types'

const acc = (p: Partial<Account> & { id: string }): Account => ({ name: p.id, kind: 'other', color: '#000000', order: 1, ...p })
const link = (p: Partial<BankLink>): BankLink => ({
  provider: 'enablebanking',
  aspsp: { name: 'Banco', country: 'ES' },
  accountUid: 'u',
  currency: 'EUR',
  sessionId: 's',
  validUntil: '2027-01-01',
  ...p,
})
const mv = (accountId: string | undefined, amount: number, date: string, createdAt = 0, source: 'bank' | 'manual' = 'manual', peerAccountId?: string) => ({
  accountId,
  amount,
  date,
  createdAt,
  source,
  kind: 'transfer' as const,
  peerAccountId,
})

describe('cuentas de un vistazo', () => {
  const accounts = [
    acc({ id: 'banco', kind: 'bank', bank: link({ balance: { amount: 1200.5, date: '2026-12-30' } }) }),
    acc({ id: 'cartera', kind: 'cash', opening: 100 }),
    acc({ id: 'hucha' }),
    acc({ id: 'fuera', kind: 'bank', bank: link({ currency: 'USD', balance: { amount: 50, date: '2026-12-30' } }) }),
  ]
  const o = accountsOverview(
    accounts,
    [
      mv('banco', -20, '2026-12-03', 5_000_000, 'bank'),
      mv('banco', 1500, '2026-12-28', 5_000_500, 'bank'),
      mv('banco', -9, '2026-11-28', 1000, 'bank'),
      mv('cartera', -30.1, '2026-12-01'),
      mv('cartera', 50, '2026-10-01'),
      mv('hucha', 5, '2026-12-01'),
      mv(undefined, -1, '2026-12-01'),
      mv('borrada', -1, '2026-12-01'),
    ],
    '2026-12',
    'EUR',
  )

  it('saldo del banco, o lo que había más lo apuntado; y si no se sabe, no se inventa', () => {
    expect([...o.byId.values()].map((s) => s.balance)).toEqual([1200.5, 119.9, null, 50])
    expect(o.total).toBe(1320.4)
    expect(o.uncounted.map((a) => a.id)).toEqual(['hucha', 'fuera'])
  })

  it('si el banco no dice la moneda («XXX»), es la tuya; la del saldo manda', () => {
    const of = (p: Partial<BankLink>) => acc({ id: 'x', kind: 'bank', bank: link(p) })
    const sum = (p: Partial<BankLink>) => accountsOverview([of(p)], [], '2026-12', 'EUR')
    expect(accountCurrency(of({ currency: 'XXX' }), 'EUR')).toBe('EUR')
    expect(sum({ currency: 'XXX', balance: { amount: 40, date: '2026-12-30' } })).toMatchObject({ total: 40, uncounted: [] })
    expect(sum({ currency: 'XXX', balance: { amount: 40, date: '2026-12-30', currency: 'USD' } })).toMatchObject({ total: 0, uncounted: [{ id: 'x' }] })
  })

  it('lo que entra y sale este mes, lo último que trajo el banco y lo que no está en ninguna cuenta', () => {
    expect(o.byId.get('banco')).toMatchObject({ in: 1500, out: 20, count: 3, fresh: 2 })
    expect(o.byId.get('cartera')).toMatchObject({ in: 0, out: 30.1, fresh: 0 })
    expect(o.loose).toBe(2)
  })

  it('dice qué es cada una en una línea', () => {
    expect(accountLine({ kind: 'cash' }, 'es-ES')).toBe('Efectivo')
    expect(accountLine({ kind: 'other', interest: { rate: 2.5, tax: 19, every: 'month', next: '2027-02-01', day: 1 } }, 'es-ES')).toBe(
      'Cuenta virtual · 2,5 % anual',
    )
    expect(accountLine({ kind: 'bank', bank: { aspsp: { name: 'Banco Azul', country: 'ES' }, ibanMasked: 'ES12 •••• 3456' } as BankLink }, 'es-ES')).toBe(
      'Banco Azul · ES12 •••• 3456',
    )
  })

  it('cada cuenta tiene icono, y todos los que se ofrecen existen', () => {
    expect(accountIcon({ kind: 'cash' })).toBe('Banknote')
    expect(accountIcon({ kind: 'cash', icon: 'PiggyBank' })).toBe('PiggyBank')
    for (const n of [...ACCOUNT_ICONS, 'Banknote', 'Landmark', 'Wallet']) expect(CATEGORY_ICONS[n], n).toBeTruthy()
  })
})

describe('de una cuenta a otra', () => {
  const sides = (from?: Pick<Account, 'id' | 'bank'>, to?: Pick<Account, 'id' | 'bank'>) => {
    const { amount, accountId, peerAccountId } = sidesOf(50, from, to)
    return [amount, accountId, peerAccountId]
  }

  it('es un solo movimiento: en la del banco, si hay una; si no, en la de origen', () => {
    const bank = { id: 'banco', bank: {} as BankLink }
    const [hucha, cartera] = [{ id: 'hucha' }, { id: 'cartera' }]
    expect(sides(bank, hucha)).toEqual([-50, 'banco', 'hucha'])
    expect(sides(hucha, bank)).toEqual([50, 'banco', 'hucha'])
    expect(sides(hucha, cartera)).toEqual([-50, 'hucha', 'cartera'])
    // Con un lado fuera de la app, en el que se sabe.
    expect(sides(hucha)).toEqual([-50, 'hucha', undefined])
    expect(sides(undefined, hucha)).toEqual([50, 'hucha', undefined])
    expect(sides()).toEqual([-50, undefined, undefined])
    // Entre dos bancos, el otro lado lo trae el otro banco.
    expect(sides(bank, { ...bank, id: 'otro' })).toEqual([-50, 'banco', undefined])
  })

  it('es ahorrar si una sola de las dos es para ahorrar: de una hucha a otra, el dinero solo cambia de sitio', () => {
    const [hucha, cartera]: Pick<Account, 'bank' | 'saving'>[] = [{ saving: true }, {}]
    expect([isSaving(undefined, hucha), isSaving(hucha, cartera), isSaving(hucha, hucha), isSaving(cartera)]).toEqual([true, true, false, false])
    // Una conectada trae sus movimientos: la categoría la pones tú.
    expect(isSaving({ saving: true, bank: {} as BankLink })).toBe(false)
  })

  it('y se sabe de cuál a cuál, se guarde como se guarde', () => {
    const ends = (amount: number, accountId?: string, peerAccountId?: string) => endsOf({ kind: 'transfer', amount, accountId, peerAccountId })
    expect(ends(-50, 'a', 'b')).toEqual({ from: 'a', to: 'b' })
    expect(ends(50, 'a', 'b')).toEqual({ from: 'b', to: 'a' })
    expect(ends(-50, undefined, 'b')).toEqual({ from: undefined, to: 'b' })
  })
})
