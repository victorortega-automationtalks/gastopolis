import { describe, expect, it } from 'vitest'
import { dueDate, forecast, forecastPhrase, nextMonth, postedPhrase, settle, startOn, type YieldMovement } from './yield'
import type { Account } from './types'

/** Lo que se dijo que había, el 1 de enero a mediodía. */
const AT = new Date(2027, 0, 1, 12).getTime()
const account = (p: Partial<Account> = {}): Account => ({
  id: 'v',
  name: 'Hucha Norte',
  kind: 'other',
  color: '#000000',
  order: 1,
  opening: 10_000,
  balanceAt: AT,
  interest: { rate: 3.65, tax: 0, ...startOn('2027-02-01', 'month') },
  ...p,
})
let n = 0
const own = (date: string, amount: number, p: Partial<YieldMovement> = {}): YieldMovement => ({
  id: `m${++n}`,
  date,
  amount,
  kind: amount < 0 ? 'expense' : 'income',
  source: 'manual',
  createdAt: AT + 1,
  accountId: 'v',
  ...p,
})
/** Un traspaso desde el banco: lo que sale de allí (negativo) entra aquí. */
const linked = (date: string, amount: number, p: Partial<YieldMovement> = {}) =>
  own(date, amount, { kind: 'transfer', accountId: 'banco', peerAccountId: 'v', ...p })
/** Aplica lo que propone, como hace la base de datos. */
function apply(a: Account, ms: YieldMovement[], today: string) {
  const s = settle(a, ms, today)
  if (!s) return { a, ms, s }
  const changed = new Map(s.changed.map((c) => [c.id, c]))
  return {
    s,
    a: { ...a, interest: s.interest, fee: s.fee },
    ms: [
      ...ms.map((m) => (changed.has(m.id) ? { ...m, amount: changed.get(m.id)!.amount, auto: changed.get(m.id)!.auto } : m)),
      ...s.added.map((p) => own(p.date, p.amount, { auto: p.auto, createdAt: AT + 2 })),
    ],
  }
}

describe('cuándo toca', () => {
  it('se repite el mismo día, y el último del mes sigue siendo el último', () => {
    expect([0, 1, 2, 12].map((k) => dueDate(startOn('2027-01-15', 'month'), k))).toEqual(['2027-01-15', '2027-02-15', '2027-03-15', '2028-01-15'])
    expect([1, 2, 13].map((k) => dueDate(startOn('2027-01-31', 'month'), k))).toEqual(['2027-02-28', '2027-03-31', '2028-02-29'])
    expect(dueDate(startOn('2027-02-28', 'month'), 1)).toBe('2027-03-31')
    // El 30 no es el último de enero: en febrero cae en el 28 y en marzo vuelve al 30.
    expect([1, 2].map((k) => dueDate(startOn('2027-01-30', 'month'), k))).toEqual(['2027-02-28', '2027-03-30'])
    expect(dueDate(startOn('2027-01-01', 'quarter'), -1)).toBe('2026-10-01')
    expect(dueDate(startOn('2027-03-10', 'year'), 1)).toBe('2028-03-10')
  })

  it('propone el día 1 del mes que viene', () => {
    expect(nextMonth('2027-01-01')).toBe('2027-02-01')
    expect(nextMonth('2026-12-31')).toBe('2027-01-01')
  })
})

describe('intereses de una cuenta virtual', () => {
  it('el tipo anual sobre lo que hay cada día, y se apuntan el día que toca', () => {
    expect(settle(account(), [], '2027-01-31')).toBeNull()
    const s = settle(account(), [], '2027-02-01')!
    // 10.000 € al 3,65 % son 1 € al día: 31 días de enero.
    expect(s.added).toEqual([{ date: '2027-02-01', amount: 31, auto: { type: 'interest', from: '2027-01-01', rate: 3.65, tax: 0, gross: 31 } }])
    expect(s.interest!.next).toBe('2027-03-01')
  })

  it('descuenta la retención y se acuerda de lo que era antes', () => {
    const s = settle(account({ interest: { rate: 3.65, tax: 19, ...startOn('2027-02-01', 'month') } }), [], '2027-02-01')!
    expect(s.added[0]).toMatchObject({ amount: 25.11, auto: { gross: 31, tax: 19 } })
  })

  it('un traspaso a mitad de mes cuenta desde su día; lo anterior al saldo ya estaba dentro', () => {
    const late = [linked('2027-01-16', -10_000)]
    // 15 días con 10.000 € y 16 con 20.000 €.
    expect(settle(account(), late, '2027-02-01')!.added[0].amount).toBe(47)
    // Uno de antes de decir cuánto había no suma ahora, pero aquellos días había menos.
    const before = account({ interest: { rate: 3.65, tax: 0, ...startOn('2027-01-11', 'month') } })
    expect(settle(before, [linked('2026-12-31', -4_000, { createdAt: 1 })], '2027-01-11')!.added[0].amount).toBe(27 - 20 * 0.4 + 4)
  })

  it('varios meses de golpe: los de uno cuentan en el siguiente, y repetirlo no duplica nada', () => {
    const first = apply(account(), [], '2027-04-01')
    expect(first.s!.added.map((p) => [p.date, p.amount])).toEqual([
      ['2027-02-01', 31],
      ['2027-03-01', 28.09],
      ['2027-04-01', 31.18],
    ])
    expect(settle(first.a, first.ms, '2027-04-01')).toBeNull()
    expect(settle(first.a, first.ms, '2027-04-30')).toBeNull()
    // Uno borrado no vuelve.
    expect(settle(first.a, first.ms.slice(1), '2027-04-30')?.added ?? []).toEqual([])
  })

  it('si luego llega un traspaso de aquellos días, se corrigen; el que tú has corregido, no', () => {
    const first = apply(account(), [], '2027-03-01')
    const ms = [...first.ms, linked('2027-01-16', -10_000)]
    const s = settle(first.a, ms, '2027-03-02')!
    expect(s.added).toEqual([])
    expect(s.changed.map((c) => [c.date, c.amount])).toEqual([
      ['2027-02-01', 47],
      ['2027-03-01', 56.13],
    ])
    const mine = ms.map((m) => (m.date === '2027-02-01' ? { ...m, amount: 40, auto: undefined } : m))
    expect(settle(first.a, mine, '2027-03-02')!.changed.map((c) => c.date)).toEqual(['2027-03-01'])
    // Dicho el saldo otra vez, lo de antes ya no se toca: cambiaría la cifra que acabas de poner.
    const restated = { ...first.a, balanceAt: new Date(2027, 2, 5).getTime() }
    expect(settle(restated, ms, '2027-03-06')).toBeNull()
  })

  it('sin saber cuánto hay no se inventa, y en rojo o a cero no hay intereses', () => {
    const blind = settle(account({ opening: undefined }), [], '2027-02-01')!
    expect(blind.added).toEqual([])
    expect(blind.interest!.next).toBe('2027-03-01')
    expect(settle(account({ opening: 0 }), [], '2027-02-01')!.added).toEqual([])
    expect(settle(account({ opening: -500 }), [], '2027-02-01')!.added).toEqual([])
  })

  it('lo que tocaba antes de decir cuánto había ya está en ese saldo', () => {
    const s = settle(account({ interest: { rate: 3.65, tax: 0, ...startOn('2026-11-15', 'month') } }), [], '2027-02-01')!
    expect(s.added.map((p) => p.date)).toEqual(['2027-01-15'])
    // El de ese mismo día sí: has dicho que es el próximo.
    expect(settle(account({ interest: { rate: 3.65, tax: 0, ...startOn('2027-01-01', 'month') } }), [], '2027-01-01')!.added).toHaveLength(1)
  })

  it('una cuenta del banco no se toca: los suyos los trae el banco', () => {
    expect(settle({ ...account(), bank: {} as Account['bank'] }, [], '2028-01-01')).toBeNull()
  })
})

describe('comisión', () => {
  const fee = (p = {}) => ({ amount: 5, ...startOn('2027-02-01', 'month'), ...p })
  it('sale cada mes, y antes que los intereses del mismo día', () => {
    const s = settle(account({ fee: fee() }), [], '2027-03-01')!
    expect(s.added.map((p) => [p.date, p.auto.type, p.amount])).toEqual([
      ['2027-02-01', 'fee', -5],
      ['2027-02-01', 'interest', 31],
      ['2027-03-01', 'fee', -5],
      ['2027-03-01', 'interest', 28.07],
    ])
    expect(s.fee!.next).toBe('2027-04-01')
  })

  it('al año, y aunque no se sepa el saldo', () => {
    const a = account({ interest: undefined, opening: undefined, balanceAt: undefined, fee: fee({ every: 'year' }) })
    const s = settle(a, [], '2027-02-10')!
    expect(s.added).toEqual([{ date: '2027-02-01', amount: -5, auto: { type: 'fee', from: '2026-02-01' } }])
    expect(s.fee!.next).toBe('2028-02-01')
  })
})

describe('lo que dará', () => {
  it('el próximo cobro y los doce meses siguientes, con lo que hay ahora', () => {
    const f = forecast(account({ fee: { amount: 5, ...startOn('2027-06-01', 'quarter') } }), [], '2027-01-20')
    expect(f.next).toMatchObject({ date: '2027-02-01', amount: 31 })
    // 365 € al 3,65 %, y algo más porque los de un mes cuentan en el siguiente.
    expect(f.interest).toBeGreaterThan(365)
    expect(f.interest).toBeLessThan(372)
    expect(f.fee).toBe(15)
    expect(forecast(account({ interest: undefined }), [], '2027-01-20')).toEqual({ next: undefined, interest: 0, fee: 0 })
  })

  it('dicho en una frase, y nada si no hay nada que decir', () => {
    const money = (v: number) => `${v} €`
    const next = { date: '2027-02-01', amount: 31, auto: { type: 'interest' as const, from: '2027-01-01' } }
    expect(forecastPhrase({ next, interest: 370, fee: 15 }, money)).toBe(
      'El 1 feb 2027 entrarán unos 31 € y en un año, unos 370 €. La comisión serán 15 € al año.',
    )
    // Un solo abono al año.
    expect(forecastPhrase({ next, interest: 31, fee: 0 }, money)).toBe('El 1 feb 2027 entrarán unos 31 €.')
    expect(forecastPhrase({ interest: 0, fee: 0 }, money)).toBeUndefined()

    const interest = { concept: 'Intereses de Hucha', amount: 8.43, auto: { type: 'interest' as const, from: '2027-01-01' } }
    const fee = { concept: 'Comisión de Hucha', amount: -3, auto: { type: 'fee' as const, from: '2027-01-01' } }
    expect(postedPhrase([interest], money)).toBe('Intereses de Hucha: +8.43 €')
    expect(postedPhrase([interest, interest], money)).toBe('Intereses al día: +16.86 €')
    expect(postedPhrase([fee, fee], money)).toBe('Comisiones al día: -6 €')
    expect(postedPhrase([interest, fee], money)).toBe('Intereses y comisiones al día: +5.43 €')
  })
})
