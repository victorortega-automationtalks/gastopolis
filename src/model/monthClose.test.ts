import { describe, expect, it } from 'vitest'
import { monthClose, monthToClose } from './monthClose'
import type { Category, Goal, Kind, Movement } from './types'

let seq = 0
const mov = (date: string, amount: number, categoryId = 'c', concept = `x${seq}`, kind: Kind = amount < 0 ? 'expense' : 'income'): Movement => ({
  id: `z${seq++}`,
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
const cat = (id: string, parentId: string | null = null, budgetMonthly?: number): Category => ({
  id,
  name: id,
  kind: 'expense',
  parentId,
  color: '#3987e5',
  icon: 'X',
  order: 0,
  budgetMonthly,
})
const cats = [cat('Ocio'), cat('Cine', 'Ocio'), cat('Compras'), cat('Casa')]
const past = ['2026-08', '2026-09', '2026-10'].flatMap((m) => [
  mov(`${m}-01`, 2000, 'n'),
  mov(`${m}-04`, -200, 'Cine'),
  mov(`${m}-06`, -100, 'Compras'),
  mov(`${m}-08`, -700, 'Casa', 'Alquiler'),
])
const goal: Goal = {
  id: 'g',
  name: 'Viaje',
  icon: 'Plane',
  color: '#3987e5',
  target: 1000,
  initial: 100,
  startDate: '2026-09-01',
  linkedCategoryIds: ['ah'],
  contributions: [],
  priority: 0,
  createdAt: 0,
}

describe('cierre del mes', () => {
  it('cómo fue, lo mejor, una cosa que mirar y el objetivo', () => {
    const c = monthClose(
      [
        ...past,
        mov('2026-11-01', 2000, 'n'),
        mov('2026-11-04', -120, 'Cine'),
        mov('2026-11-06', -90, 'Compras', 'Tele'),
        mov('2026-11-07', -160, 'Compras', 'Sofá'),
        mov('2026-11-08', -700, 'Casa', 'Alquiler'),
        mov('2026-11-20', -300, 'ah', 'Ahorro', 'transfer'),
        mov('2026-12-01', -5000, 'Ocio'), // del mes siguiente: no cuenta
      ],
      cats,
      [goal, { ...goal, id: 'futuro', startDate: '2026-12-01' }, { ...goal, id: 'viejo', archived: true }],
      '2026-11',
    )
    expect(c).toMatchObject({ income: 2000, expense: 1070, net: 930, usual: 1000 })
    expect(c.best).toEqual({ type: 'category', categoryId: 'Ocio', name: 'Ocio', less: 80 })
    expect(c.look).toEqual({ type: 'category', categoryId: 'Compras', name: 'Compras', spent: 250, reference: 100, concept: 'Sofá', suggestBudget: 100 })
    expect(c.goals).toHaveLength(1)
    expect(c.goals[0]).toMatchObject({ id: 'g', saved: 400, added: 300, ratio: 0.4 })
  })

  it('un presupuesto superado se señala, y no se propone otro', () => {
    const c = monthClose(
      [...past, mov('2026-11-04', -260, 'Cine'), mov('2026-11-05', -190, 'Compras')],
      [cat('Ocio'), cat('Cine', 'Ocio', 150), cat('Compras')],
      [],
      '2026-11',
    )
    expect(c.look).toMatchObject({ type: 'budget', categoryId: 'Cine', spent: 260, reference: 150 })
    expect(c.look?.suggestBudget).toBeUndefined()
  })

  it('manda lo que más se salió, y unos pocos euros no se mencionan', () => {
    const budgeted = [cat('Ocio'), cat('Cine', 'Ocio', 150), cat('Compras')]
    const big = monthClose([...past, mov('2026-11-04', -190, 'Cine'), mov('2026-11-05', -900, 'Compras')], budgeted, [], '2026-11')
    expect(big.look).toMatchObject({ type: 'category', categoryId: 'Compras', spent: 900 })
    const small = monthClose([...past, mov('2026-11-04', -164, 'Cine'), mov('2026-11-05', -100, 'Compras')], budgeted, [], '2026-11')
    expect(small.look).toBeNull()
  })

  it('una subida de un cargo fijo no es algo que se decida', () => {
    const c = monthClose(
      [...past, mov('2026-11-04', -200, 'Cine'), mov('2026-11-06', -100, 'Compras'), mov('2026-11-08', -800, 'Casa', 'Alquiler')],
      cats,
      [],
      '2026-11',
    )
    expect(c.look).toBeNull()
  })

  it('siempre hay algo bueno que decir, también en el primer mes o en uno malo', () => {
    expect(monthClose([mov('2026-11-01', 1000, 'n'), mov('2026-11-02', -400, 'Casa')], cats, [], '2026-11')).toMatchObject({
      usual: null,
      best: { type: 'saved', net: 600 },
      look: null,
    })
    expect(monthClose([mov('2026-11-02', -400, 'Casa')], cats, [], '2026-11').best).toEqual({ type: 'quiet', days: 29 })
    const daily = Array.from({ length: 28 }, (_, i) => mov(`2026-11-${String(i + 1).padStart(2, '0')}`, -10, 'Casa'))
    expect(monthClose(daily, cats, [], '2026-11').best).toEqual({ type: 'tracked', count: 28 })
  })
})

describe('cuándo se propone', () => {
  const nov = ['01', '05', '10', '20', '29'].map((d) => ({ date: `2026-11-${d}` }))
  it('del día 2 al 15 del mes siguiente, una sola vez', () => {
    expect(monthToClose(nov, '2026-12-01')).toBeNull()
    expect(monthToClose(nov, '2026-12-02')).toBe('2026-11')
    expect(monthToClose(nov, '2026-12-15')).toBe('2026-11')
    expect(monthToClose(nov, '2026-12-16')).toBeNull()
    expect(monthToClose(nov, '2026-12-05', '2026-11')).toBeNull()
    expect(monthToClose(nov, '2026-12-05', '2026-10')).toBe('2026-11')
  })
  it('enero cierra diciembre', () => {
    expect(
      monthToClose(
        ['01', '02', '03', '04', '30'].map((d) => ({ date: `2026-12-${d}` })),
        '2027-01-03',
      ),
    ).toBe('2026-12')
  })
  it('con datos a medias o casi vacío, no', () => {
    expect(monthToClose(nov.slice(0, 4), '2026-12-05')).toBeNull()
    expect(monthToClose([...nov.slice(0, 4), { date: '2026-11-21' }], '2026-12-05')).toBeNull()
    expect(monthToClose([{ date: '2026-11-30' }], '2026-12-05')).toBeNull()
  })
})
