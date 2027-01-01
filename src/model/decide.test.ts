import { describe, expect, it } from 'vitest'
import { dailyAllowance } from './allowance'
import { roundBudget, suggestBudgets } from './budgets'
import { mainConcept, paceCause } from './insights'
import { detectRecurring } from './recurring'
import type { Category, Kind, Movement } from './types'

let seq = 0
const mov = (date: string, amount: number, categoryId = 'c', concept = 'x', kind: Kind = amount < 0 ? 'expense' : 'income'): Movement => ({
  id: `d${seq++}`,
  date,
  amount,
  kind,
  concept,
  conceptKey: concept.toLowerCase(),
  categoryId,
  tags: [],
  source: 'manual',
  createdAt: 0,
})
const cat = (id: string, parentId: string | null = null, extra: Partial<Category> = {}): Category => ({
  id,
  name: id,
  kind: 'expense',
  parentId,
  color: '#3987e5',
  icon: 'X',
  order: 0,
  ...extra,
})
const allowance = (ms: Movement[], day: string) =>
  dailyAllowance(
    ms,
    detectRecurring(
      ms.filter((m) => m.date <= day),
      day,
    ),
    day,
  )

describe('cuánto puedes gastar al día', () => {
  const months = ['2026-07', '2026-08', '2026-09']
  const base = months.flatMap((m) => [
    mov(`${m}-01`, 2000, 'n', 'Nómina'),
    mov(`${m}-20`, -600, 'casa', 'Alquiler'),
    mov(`${m}-25`, -300, 'ah', 'Ahorro', 'transfer'),
  ])

  it('descuenta los cargos fijos que faltan y lo que sueles apartar', () => {
    const a = allowance([...base, mov('2026-10-01', 2000, 'n', 'Nómina'), mov('2026-10-05', -100)], '2026-10-11')!
    expect(a).toMatchObject({ income: 2000, expected: 0, spent: 100, pendingTotal: 600, setAside: 300, free: 1000, days: 21, perDay: 47 })
    expect(a.pending).toEqual([{ label: 'Alquiler', date: '2026-10-20', amount: 600 }])
  })

  it('lo ya pagado y lo ya apartado no se descuentan dos veces', () => {
    const a = allowance(
      [...base, mov('2026-10-01', 2000, 'n', 'Nómina'), mov('2026-10-20', -600, 'casa', 'Alquiler'), mov('2026-10-25', -300, 'ah', 'Ahorro', 'transfer')],
      '2026-10-26',
    )!
    expect(a).toMatchObject({ pendingTotal: 0, setAside: 300, free: 1100, days: 6 })
  })

  it('cuenta con la nómina que aún no ha llegado, pero no espera otra si se adelantó', () => {
    const late = months.flatMap((m) => [mov(`${m}-25`, 1500, 'n', 'Nómina')])
    expect(allowance([...late, mov('2026-10-02', -200)], '2026-10-10')).toMatchObject({ income: 0, expected: 1500, free: 1300 })
    expect(allowance([...late, mov('2026-10-20', 1500, 'n', 'Nómina')], '2026-10-21')).toMatchObject({ income: 1500, expected: 0 })
  })

  it('un traspaso entre dos cuentas propias no es apartar', () => {
    const a = allowance([mov('2026-10-01', 1000), mov('2026-10-02', -400, 't', 'a', 'transfer'), mov('2026-10-02', 400, 't', 'b', 'transfer')], '2026-10-11')!
    expect(a.setAside).toBe(0)
  })

  it('mandar dinero a una cuenta virtual del día a día no es apartarlo; a una de ahorro, sí', () => {
    const sent = mov('2026-10-02', -400, 't', 'a', 'transfer')
    const ms = [mov('2026-10-01', 1000), sent]
    expect(dailyAllowance(ms, [], '2026-10-11')).toMatchObject({ setAside: 400, free: 600 })
    expect(dailyAllowance([ms[0], { ...sent, still: 'monzo' }], [], '2026-10-11')).toMatchObject({ setAside: 0, free: 1000 })
  })

  it('los intereses que calcula la app se quedan en su cuenta: ni son para gastar ni bastan para dar una cifra', () => {
    const interest: Movement = { ...mov('2026-10-01', 7), accountId: 'hucha', auto: { type: 'interest', from: '2026-09-01' } }
    expect(dailyAllowance([mov('2026-10-01', 1000), interest], [], '2026-10-11')).toMatchObject({ income: 1000, free: 1000 })
    expect(dailyAllowance([interest], [], '2026-10-11')).toBeNull()
  })

  it('sin margen no da una cifra diaria, y sin ingresos no dice nada', () => {
    expect(allowance([mov('2026-10-01', 100), mov('2026-10-02', -250)], '2026-10-11')).toMatchObject({ free: -150, perDay: 0 })
    expect(allowance([mov('2026-10-02', -250)], '2026-10-11')).toBeNull()
  })

  it('un cargo semanal se descuenta tantas veces como falta', () => {
    const weekly = ['2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28', '2026-10-05'].map((d) => mov(d, -20, 'c', 'Clase'))
    expect(allowance([...weekly, mov('2026-10-01', 500)], '2026-10-06')!.pending.map((p) => p.date)).toEqual(['2026-10-12', '2026-10-19', '2026-10-26'])
  })
})

describe('el porqué', () => {
  const cats = [cat('ocio'), cat('cine', 'ocio'), cat('super')]
  it('señala la categoría principal que empuja, sumando sus subcategorías', () => {
    const ms = [mov('2026-09-05', -50, 'cine'), mov('2026-09-05', -100, 'super'), mov('2026-10-05', -250, 'cine'), mov('2026-10-06', -90, 'super')]
    expect(paceCause(ms, cats, '2026-10-10')).toEqual({ categoryId: 'ocio', name: 'ocio', diff: 200 })
  })
  it('también cuando gastas menos', () => {
    const ms = [mov('2026-09-05', -200, 'cine'), mov('2026-10-05', -20, 'cine'), mov('2026-10-06', -30, 'super')]
    expect(paceCause(ms, cats, '2026-10-10')).toMatchObject({ categoryId: 'ocio', diff: -180 })
  })
  it('si está repartido o no hay con qué comparar, no culpa a nadie', () => {
    const many = ['a', 'b', 'c'].map((id) => cat(id))
    const ms = [mov('2026-09-01', 1, 'n'), ...many.map((c) => mov('2026-10-02', -50, c.id))]
    expect(paceCause(ms, many, '2026-10-10')).toBeNull()
    expect(paceCause([mov('2026-10-02', -50, 'super')], cats, '2026-10-10')).toBeNull()
  })
  it('el concepto que más pesa en un presupuesto', () => {
    const ms = [mov('2026-10-02', -50, 'cine', 'Entradas'), mov('2026-10-03', -80, 'ocio', 'Bolera'), mov('2026-10-04', -45, 'cine', 'Entradas')]
    expect(mainConcept(ms, new Set(['ocio', 'cine']), '2026-10-01', '2026-10-31')).toBe('Entradas')
    expect(mainConcept([], new Set(['ocio']), '2026-10-01', '2026-10-31')).toBeNull()
  })
})

describe('presupuestos sugeridos', () => {
  const cats = [cat('Ocio'), cat('Cine', 'Ocio'), cat('Casa'), cat('Otros'), cat('Coche', null, { budgetMonthly: 90 }), cat('Sellos')]
  const ms = ['2026-06', '2026-07', '2026-08', '2026-09'].flatMap((m, i) => [
    mov(`${m}-01`, -700, 'Casa', 'Alquiler'),
    mov(`${m}-05`, i === 2 ? -900 : -80 - i, 'Cine', `plan ${i}`),
    mov(`${m}-06`, -40, 'Ocio', `otro ${i}`),
    mov(`${m}-07`, -200, 'Otros', `? ${i}`),
    mov(`${m}-08`, -95, 'Coche', `taller ${i}`),
    mov(`${m}-09`, -3, 'Sellos', `sello ${i}`),
  ])

  it('propone un mes normal, sin que uno raro lo dispare, y solo donde se decide', () => {
    const s = suggestBudgets([...ms, mov('2026-10-02', -999, 'Ocio')], cats, '2026-10-03')
    expect(s.map((x) => x.category.id)).toEqual(['Ocio'])
    expect(s[0]).toMatchObject({ usual: 122, suggested: 130, months: 4 })
  })
  it('sin tres meses completos no propone nada', () => {
    expect(suggestBudgets(ms.slice(0, 12), cats, '2026-08-03')).toEqual([])
  })
  it('redondea a cifras fáciles', () => {
    expect([42, 100, 101, 487, 512].map(roundBudget)).toEqual([45, 100, 110, 490, 525])
  })
})
