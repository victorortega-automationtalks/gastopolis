import { describe, expect, it } from 'vitest'
import { categoryStats } from './categoryStats'
import { activeFilterCount, dayLabel, foundElsewhere, freshIds, groupByDay, searchEverywhere } from './movementList'
import { DEFAULT_FILTERS } from './period'
import type { Category, Movement } from './types'

const mv = (id: string, date: string, amount: number, extra: Partial<Movement> = {}): Movement => ({
  id,
  date,
  amount,
  kind: amount < 0 ? 'expense' : 'income',
  concept: id,
  conceptKey: id,
  categoryId: 'c',
  tags: [],
  source: 'manual',
  createdAt: 0,
  ...extra,
})
const cat = (id: string, parentId: string | null = null): Category => ({ id, name: id, kind: 'expense', color: '#000000', icon: 'Circle', parentId, order: 0 })

describe('lista del móvil', () => {
  it('pone una cabecera por día con lo gastado, sin contar ingresos', () => {
    const items = groupByDay([mv('a', '2026-12-29', -10), mv('b', '2026-12-29', -5.5), mv('c', '2026-12-28', 2000)])
    expect(items.map((i) => (i.type === 'day' ? `${i.date}:${i.spent}` : i.movement.id))).toEqual(['2026-12-29:15.5', 'a', 'b', '2026-12-28:0', 'c'])
  })

  it('agrupa la nómina por su fecha real, que es la que se enseña', () => {
    const [head] = groupByDay([mv('nómina', '2027-01-01', 2000, { realDate: '2026-12-28' })])
    expect(head).toMatchObject({ type: 'day', date: '2026-12-28' })
  })

  it('nombra los días como se dicen', () => {
    expect(dayLabel('2026-12-30', '2026-12-30')).toBe('Hoy')
    expect(dayLabel('2026-12-29', '2026-12-30')).toBe('Ayer')
    expect(dayLabel('2026-12-28', '2026-12-30')).toBe('Lunes 28 dic')
    expect(dayLabel('2025-12-31', '2026-01-01')).toBe('Ayer')
    expect(dayLabel('2025-12-28', '2026-01-01')).toBe('Domingo 28 dic 2025')
  })
})

describe('buscar fuera de lo que se ve', () => {
  const ms = [mv('panaderia', '2026-10-02', -2), mv('panaderia 2', '2026-11-02', -2), mv('lidl', '2026-12-02', -30)]

  it('dice cuántos hay en el resto del historial y conserva la búsqueda', () => {
    const f = { ...DEFAULT_FILTERS, search: 'Panadería', categoryIds: ['otra'] }
    expect(foundElsewhere(ms, f, [], 0, '2026-12-30')).toBe(2)
    expect(searchEverywhere(f)).toMatchObject({ search: 'Panadería', period: { preset: 'all' }, categoryIds: [] })
  })

  it('sin búsqueda no ofrece nada', () => {
    expect(foundElsewhere(ms, DEFAULT_FILTERS, [], 1, '2026-12-30')).toBe(0)
  })

  it('cuenta los filtros que no se ven en la barra', () => {
    expect(activeFilterCount(DEFAULT_FILTERS)).toBe(0)
    expect(activeFilterCount({ ...DEFAULT_FILTERS, kinds: ['expense'], accountIds: ['a', 'b'], origin: 'bank' })).toBe(4)
    expect(activeFilterCount({ ...DEFAULT_FILTERS, kinds: ['expense'] }, false)).toBe(0)
  })
})

describe('etiqueta «nuevo»', () => {
  const now = Date.parse('2026-12-30T12:00:00Z')
  const h = 3_600_000
  const bank = (id: string, accountId: string, ago: number) => mv(id, '2026-12-01', -1, { source: 'bank', accountId, createdAt: now - ago })

  it('la primera carga de una cuenta no es nueva; lo que llega después, sí', () => {
    const ids = freshIds([bank('carga1', 'a', 48 * h), bank('carga2', 'a', 48 * h - 5000), bank('hoy', 'a', h), bank('otra', 'b', h)], now)
    expect([...ids]).toEqual(['hoy'])
  })

  it('lo de hace más de una semana deja de ser nuevo', () => {
    expect(freshIds([bank('carga', 'a', 900 * h), bank('viejo', 'a', 200 * h)], now).size).toBe(0)
  })
})

describe('estadísticas por categoría', () => {
  it('la categoría padre suma sus subcategorías; lo propio va aparte', () => {
    const cats = [cat('hogar'), cat('alquiler', 'hogar'), cat('luz', 'hogar')]
    const ms = [
      mv('1', '2026-11-01', -700, { categoryId: 'alquiler' }),
      mv('2', '2026-12-01', -700, { categoryId: 'alquiler' }),
      mv('3', '2026-12-05', -60, { categoryId: 'luz' }),
    ]
    const { own, all } = categoryStats(ms, cats)
    expect(all.get('hogar')).toEqual({ count: 3, total: -1460, months: 2 })
    expect(own.get('hogar')).toBeUndefined()
    expect(all.get('luz')).toEqual({ count: 1, total: -60, months: 1 })
  })

  it('un ciclo de padres no cuelga la app', () => {
    const { all } = categoryStats([mv('1', '2026-11-01', -5, { categoryId: 'a' })], [cat('a', 'b'), cat('b', 'a')])
    expect(all.get('b')?.count).toBe(1)
  })
})
