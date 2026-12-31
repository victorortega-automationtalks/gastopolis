import { describe, expect, it } from 'vitest'
import { goalsAfterMerge, mergedBudget, parentsAfterMerge, rulesAfterSplit, splitGroups } from './categoryOps'
import type { Goal, Rule } from './types'

const c = (id: string, parentId: string | null = null) => ({ id, parentId })
const parents = (cats: { id: string; parentId: string | null }[], gone: string[], into: string) =>
  Object.fromEntries(parentsAfterMerge(cats, new Set(gone), into))

describe('fusionar categorías', () => {
  it('las subcategorías de las que desaparecen cuelgan de la que se queda', () => {
    expect(parents([c('a'), c('b'), c('b1', 'b'), c('x', 'a')], ['b'], 'a')).toEqual({ b1: 'a' })
  })

  it('un padre fusionado dentro de su hija no deja un ciclo', () => {
    expect(parents([c('p'), c('h', 'p'), c('otra', 'p')], ['p'], 'h')).toEqual({ h: null, otra: 'h' })
    // Con otra en medio: la de en medio sube de nivel y sigue siendo la madre.
    expect(parents([c('p'), c('m', 'p'), c('h', 'm')], ['p'], 'h')).toEqual({ m: null })
    // Si desaparecen dos niveles seguidos, se sube hasta el primero que queda.
    expect(parents([c('r'), c('p', 'r'), c('m', 'p'), c('h', 'm')], ['p', 'm'], 'h')).toEqual({ h: 'r' })
  })

  it('los presupuestos se suman solo si todas tenían uno', () => {
    expect(mergedBudget({ budgetMonthly: 100 }, [{ budgetMonthly: 50 }, { budgetMonthly: 25 }])).toBe(175)
    expect(mergedBudget({ budgetMonthly: 100 }, [{}])).toBe(100)
    expect(mergedBudget({}, [{ budgetMonthly: 50 }])).toBeUndefined()
  })

  it('un objetivo sigue recibiendo lo suyo, y una categoría alimenta solo a uno', () => {
    const g = (id: string, ...linkedCategoryIds: string[]) => ({ id, linkedCategoryIds }) as Goal
    const run = (goals: Goal[], into: string | null) => goalsAfterMerge(goals, new Set(['b']), into).map((x) => [x.id, x.linkedCategoryIds])
    expect(run([g('casa', 'b', 'z'), g('otro', 'q')], 'a')).toEqual([['casa', ['z', 'a']]])
    expect(run([g('casa', 'b'), g('coche', 'a')], 'a')).toEqual([['casa', []]])
    expect(run([g('casa', 'a', 'b')], 'a')).toEqual([['casa', ['a']]])
    expect(run([g('casa', 'b')], null)).toEqual([['casa', []]])
  })
})

describe('dividir una categoría', () => {
  const mv = (concept: string, amount: number, date = '2026-05-01') => ({ concept, amount, date })

  it('agrupa por comercio, primero los que más se repiten', () => {
    const gs = splitGroups([mv('Quelo', -50), mv('Zurba 1001', -5, '2026-01-01'), mv('Zurba 1002', -7, '2026-02-01')])
    expect(gs.map((g) => [g.name, g.total, g.movements.map((m) => m.date)])).toEqual([
      ['Zurba', -12, ['2026-02-01', '2026-01-01']],
      ['Quelo', -50, ['2026-05-01']],
    ])
  })

  it('solo se lleva las reglas que no cumple nada de lo que se queda', () => {
    const r = (id: string, pattern: string, categoryId = 'a') => ({ id, matchType: 'contains', pattern, set: { categoryId } }) as Rule
    const rules = [r('1', 'zurba'), r('2', 'comun'), r('3', 'quelo'), r('4', 'zurba', 'otra')]
    expect(rulesAfterSplit(rules, 'a', [mv('Zurba comun', -1)], [mv('Quelo comun', -1)]).map((x) => x.id)).toEqual(['1'])
  })
})
