import { describe, expect, it } from 'vitest'
import { applyFilters } from './aggregate'
import { alikeOf } from './alike'
import { DEFAULT_FILTERS } from './period'
import type { Movement } from './types'

const mv = (id: string, date: string, amount: number, concept: string, extra: Partial<Movement> = {}): Movement => ({
  id,
  date,
  amount,
  kind: amount < 0 ? 'expense' : 'income',
  concept,
  conceptKey: concept.toLowerCase(),
  categoryId: 'c',
  tags: [],
  source: 'bank',
  createdAt: 0,
  ...extra,
})

describe('con el mismo comercio o la misma cuenta', () => {
  // IBAN de ejemplo del registro de SWIFT: no es de nadie.
  const account = 'GB82WEST12345698765432'
  const ms = [
    mv('a', '2026-10-05', -12.5, 'Trinco centro 1234'),
    mv('b', '2026-11-05', -7.5, 'TRINCO Norte'),
    mv('c', '2026-12-05', 5, 'Devolución Trinco'),
    mv('d', '2026-10-06', -45, 'Alquiler', { details: { peer: { account } } }),
    mv('e', '2026-11-06', -45, 'Piso', { details: { peer: { account } } }),
    mv('f', '2026-10-08', -30, 'Bizum a Eva'),
    mv('g', '2026-10-09', -30, 'Bizum a Eva'),
    mv('h', '2026-10-09', -3, 'Plimo'),
  ]
  const by = (id: string) =>
    alikeOf(
      ms.find((m) => m.id === id)!,
      ms,
    )

  it('suma lo de un comercio, y aparte lo que te ha devuelto', () => {
    expect(by('a')).toMatchObject({
      by: 'shop',
      ids: ['a', 'b', 'c'],
      out: 20,
      in: 5,
      first: '2026-10-05',
      last: '2026-12-05',
      filters: { fine: { text: 'trinco' } },
    })
  })

  it('lo de una cuenta, aunque ponga otra cosa', () => {
    expect(by('d')).toMatchObject({ by: 'account', ids: ['d', 'e'], out: 90, in: 0, filters: { search: account } })
  })

  it('nada si es el único, ni entre personas', () => {
    expect(by('h')).toBeUndefined()
    expect(by('f')).toBeUndefined()
  })

  it('sus filtros enseñan justo esos', () => {
    for (const id of ['a', 'd']) {
      const x = by(id)!
      const shown = applyFilters(ms, { ...DEFAULT_FILTERS, period: { preset: 'all' }, ...x.filters }, [], '2026-12-30')
      expect(shown.map((m) => m.id)).toEqual(x.ids)
    }
  })
})
