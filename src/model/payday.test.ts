import { describe, expect, it } from 'vitest'
import { monthlyTotals } from './series'
import { bookMovements, dayOffset, joinSplit, namesExtra, paydayShifts, shownDate, storedMovement } from './payday'
import type { Movement } from './types'

let seq = 0
const mv = (date: string, amount: number, categoryId = 'nomina', kind: Movement['kind'] = 'income'): Movement => ({
  id: `m${seq++}`,
  date,
  amount,
  kind,
  concept: 'Nómina',
  conceptKey: 'nomina',
  categoryId,
  tags: [],
  source: 'manual',
  createdAt: 0,
})

describe('nómina inteligente', () => {
  it('desfase respecto al día 1', () => {
    expect(dayOffset('2026-09-28')).toBe(-3)
    expect(dayOffset('2026-09-30')).toBe(-1)
    expect(dayOffset('2026-10-01')).toBe(0)
    expect(dayOffset('2026-10-03')).toBe(2)
  })

  it('si suele llegar a final de mes, cuenta para el siguiente; y si un mes se retrasa al día 1, también', () => {
    const late = [mv('2026-06-27', 2000), mv('2026-07-28', 2000), mv('2026-08-28', 2000), mv('2026-10-01', 2000)]
    const { shifts, series } = paydayShifts(late)
    expect(series).toHaveLength(1)
    expect(series[0].offset).toBeLessThan(0)
    expect(shifts.get(late[0].id)).toBe('2026-07-01')
    expect(shifts.get(late[1].id)).toBe('2026-08-01')
    expect(shifts.get(late[2].id)).toBe('2026-09-01')
    // El del 1 de octubre se retrasó: ya es de octubre, no se mueve (y septiembre no se queda sin nómina).
    expect(shifts.has(late[3].id)).toBe(false)
    const months = monthlyTotals(bookMovements(late), ['2026-07', '2026-08', '2026-09', '2026-10']).map((r) => r.income)
    expect(months).toEqual([2000, 2000, 2000, 2000])
  })

  it('si suele llegar a primeros, se queda en su mes salvo que se adelante al final del anterior', () => {
    const early = [mv('2026-06-01', 1800), mv('2026-07-02', 1800), mv('2026-08-01', 1800), mv('2026-08-29', 1800), mv('2026-10-01', 1800)]
    const { shifts } = paydayShifts(early)
    expect(shifts.size).toBe(1)
    expect(shifts.get(early[3].id)).toBe('2026-09-01')
  })

  it('los ingresos pequeños de la misma categoría y los que no son mensuales no se mueven', () => {
    const list = [mv('2026-06-28', 2000), mv('2026-07-28', 2000), mv('2026-08-28', 2000), mv('2026-08-30', 15)]
    const { shifts } = paydayShifts(list)
    expect(shifts.has(list[3].id)).toBe(false)
    // Bizums de amigos: varios al mes, no es una nómina.
    const bizum = ['01', '05', '12', '20', '28'].flatMap((d) => ['06', '07', '08'].map((m) => mv(`2026-${m}-${d}`, 20, 'bizum')))
    expect(paydayShifts(bizum).shifts.size).toBe(0)
    // Ventas de segunda mano sueltas: una al mes algunos meses, cualquier día. Tampoco.
    const sales = ['2026-03-04', '2026-04-22', '2026-06-11', '2026-07-27', '2026-10-19'].map((d) => mv(d, 30, 'ventas'))
    expect(paydayShifts(sales).series).toHaveLength(0)
  })

  it('la fecha real se conserva para enseñarla', () => {
    const list = [mv('2026-06-28', 2000), mv('2026-07-28', 2000), mv('2026-08-28', 2000)]
    const booked = bookMovements(list)
    expect(booked[0].date).toBe('2026-07-01')
    expect(shownDate(booked[0])).toBe('2026-06-28')
    // Sin nada que mover, el mismo array (no invalida memorias).
    const none = [mv('2026-06-02', 10, 'otros')]
    expect(bookMovements(none)).toBe(none)
  })
})

describe('paga extra', () => {
  const MONTHS = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01']
  const usual = () => ['2026-07-28', '2026-08-28', '2026-09-28', '2026-10-28', '2026-11-27'].map((d) => mv(d, 1850))
  const income = (ms: Movement[]) => monthlyTotals(bookMovements(ms), MONTHS).map((r) => r.income)
  const named = (m: Movement, concept: string) => ({ ...m, concept })

  it('si llega aparte, se queda en el mes en que se cobra y la nómina pasa al siguiente', () => {
    // Antes que la nómina, el mismo día o después, y sin que el concepto lo diga.
    for (const day of ['2026-12-15', '2026-12-20', '2026-12-28', '2026-12-30']) {
      const extra = mv(day, 1700)
      const list = [...usual(), extra, mv('2026-12-28', 1850)]
      expect(income(list), day).toEqual([0, 1850, 1850, 1850, 1850, 1850 + 1700, 1850])
      expect(paydayShifts(list).series[0].extras).toBe(1)
    }
  })

  it('si el concepto dice que es la extra, no se mueve aunque la nómina no haya llegado todavía', () => {
    const list = [...usual(), named(mv('2026-12-22', 1850), 'PAGA EXTRA NAVIDAD')]
    expect(income(list)).toEqual([0, 1850, 1850, 1850, 1850, 3700, 0])
  })

  it('una nómina que se adelanta en diciembre sigue pagando enero', () => {
    expect(income([...usual(), mv('2026-12-21', 1850)])).toEqual([0, 1850, 1850, 1850, 1850, 1850, 1850])
  })

  it('si vienen en el mismo ingreso, una nómina normal pasa al mes siguiente y el resto se queda', () => {
    const both = mv('2026-12-28', 3623.45)
    const list = [...usual(), both]
    expect(income(list)).toEqual([0, 1850, 1850, 1850, 1850, 1850 + 1773.45, 1850])
    const parts = bookMovements(list).filter((m) => m.split)
    expect(parts).toHaveLength(2)
    expect(new Set(parts.map((m) => m.id)).size).toBe(2)
    expect(parts.map(shownDate)).toEqual(['2026-12-28', '2026-12-28'])
    // En las listas, una vez y entero, aunque el filtro solo deje una parte; y al guardar, el original.
    for (const some of [parts, parts.slice(0, 1), parts.slice(1)]) {
      expect(joinSplit(some)).toMatchObject([{ id: both.id, date: '2026-12-28', amount: 3623.45, concept: 'Nómina' }])
      expect(storedMovement(joinSplit(some)[0])).toBe(both)
    }
    expect(parts.map(storedMovement)).toEqual([both, both])
  })

  it('también con dos extras al año y para quien cobra a primeros', () => {
    const year = Array.from({ length: 12 }, (_, i) => mv(`2026-${String(i + 1).padStart(2, '0')}-27`, i === 5 || i === 11 ? 3700 : 1850))
    expect(paydayShifts(year).series[0].extras).toBe(2)
    expect(monthlyTotals(bookMovements(year), ['2026-06', '2026-07', '2026-12', '2027-01']).map((r) => r.income)).toEqual([3700, 1850, 3700, 1850])
    const early = [...['2026-09-01', '2026-10-01', '2026-11-02', '2026-12-01', '2027-01-01'].map((d) => mv(d, 1850)), mv('2026-12-20', 1800)]
    expect(income(early).slice(-2)).toEqual([3650, 1850])
  })

  it('una subida de sueldo o unos ingresos que varían no son una paga extra', () => {
    const raise = [...usual(), mv('2026-12-28', 2100)]
    expect(paydayShifts(raise).salaries.size).toBe(0)
    const uneven = [900, 2400, 1500, 3100, 1200, 2900].map((a, i) => mv(`2026-${String(i + 7).padStart(2, '0')}-28`, a))
    expect(paydayShifts(uneven).salaries.size).toBe(0)
  })

  it('reconoce cómo la llaman', () => {
    for (const c of ['Paga extra', 'NOMINA EXTRA DICIEMBRE', 'Nómina y paga extra', 'P.EXTRA NAVIDAD', 'Paga extraordinaria'])
      expect(namesExtra(c), c).toBe(true)
    for (const c of ['Nómina diciembre', 'Nómina con extra prorrateada', 'Nómina y horas extra', 'Extracto']) expect(namesExtra(c), c).toBe(false)
  })
})
