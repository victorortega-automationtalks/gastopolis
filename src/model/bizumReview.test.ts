import { describe, expect, it } from 'vitest'
import { bizumGroups } from './bizumReview'
import type { Category } from './types'

const cats = [
  { id: 'b', name: 'Bizum enviados', kind: 'expense' },
  { id: 'r', name: 'Restaurantes', kind: 'expense' },
] as Category[]
let n = 0
const mv = (concept: string, amount = -10, categoryId = 'b', date = '2026-05-01') => ({ id: `m${++n}`, concept, amount, categoryId, date })
const ctx = { selfTokens: ['ana', 'garcia'], payroll: new Set<string>(), work: new Set<string>() }

describe('Bizum que dicen en qué fueron', () => {
  it('agrupa por lo que dicen y propone la categoría que ya tienes, o la nueva', () => {
    const ms = [
      mv('PAGO BIZUM - cena', -20),
      mv('PAGO BIZUM - cena', -30),
      mv('PAGO BIZUM - ssd', -40),
      mv('Pago ZURBA - CUOTA MAYO To Ana Garcia', -90),
      mv('PAGO BIZUM - jeje', -99),
      mv('PAGO BIZUM - cena', -20, 'r'),
      mv('INGRESO BIZUM - cena', 20),
    ]
    const gs = bizumGroups(ms, cats, ctx, new Set())
    expect(gs.map((g) => [g.option.name, g.option.categoryId, g.ids.length, g.total])).toEqual([
      ['Traspasos entre mis cuentas', undefined, 1, -90],
      ['Restaurantes', 'r', 2, -50],
      ['Tecnología', undefined, 1, -40],
    ])
  })
  it('no vuelve a preguntar por lo que se ha dejado a propósito, ni si no hay «Bizum enviados»', () => {
    const m = mv('PAGO BIZUM - cena')
    expect(bizumGroups([m], cats, ctx, new Set([m.id]))).toEqual([])
    expect(bizumGroups([m], [cats[1]], ctx, new Set())).toEqual([])
  })
})
