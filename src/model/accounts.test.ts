import { describe, expect, it } from 'vitest'
import { CATEGORY_ICONS } from '../ui/iconRegistry'
import { ACCOUNT_ICONS, accountCurrency, accountIcon, accountsOverview } from './accounts'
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
const mv = (accountId: string | undefined, amount: number, date: string, createdAt = 0, source: 'bank' | 'manual' = 'manual') => ({
  accountId,
  amount,
  date,
  createdAt,
  source,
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

  it('cada cuenta tiene icono, y todos los que se ofrecen existen', () => {
    expect(accountIcon({ kind: 'cash' })).toBe('Banknote')
    expect(accountIcon({ kind: 'cash', icon: 'PiggyBank' })).toBe('PiggyBank')
    for (const n of [...ACCOUNT_ICONS, 'Banknote', 'Landmark', 'Wallet']) expect(CATEGORY_ICONS[n], n).toBeTruthy()
  })
})
