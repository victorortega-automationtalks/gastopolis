import { describe, expect, it } from 'vitest'
import { applyFilters } from './aggregate'
import { fineChips, fineCount, payOptions, type FineFilters } from './fineFilter'
import { foundElsewhere, searchEverywhere } from './movementList'
import { DEFAULT_FILTERS, type Filters } from './period'
import type { Category, Movement } from './types'

const mv = (id: string, date: string, amount: number, concept: string, extra: Partial<Movement> = {}): Movement => ({
  id,
  date,
  amount,
  kind: amount < 0 ? 'expense' : 'income',
  concept,
  conceptKey: concept.toLowerCase(),
  categoryId: 'c',
  tags: [],
  source: 'manual',
  createdAt: 0,
  ...extra,
})
const cats: Category[] = [
  { id: 'c', name: 'Compras', kind: 'expense', color: '#000000', icon: 'Circle', parentId: null, order: 0 },
  { id: 'd', name: 'Hija', kind: 'expense', color: '#000000', icon: 'Circle', parentId: 'c', order: 1 },
  { id: 'e', name: 'Ocio', kind: 'expense', color: '#000000', icon: 'Circle', parentId: null, order: 2 },
]
const all: Filters = { ...DEFAULT_FILTERS, period: { preset: 'all' } }
const now = '2026-12-30'
const ids = (ms: Movement[], fine: FineFilters, extra: Partial<Filters> = {}) => applyFilters(ms, { ...all, ...extra, fine }, cats, now).map((m) => m.id)
const found = (ms: Movement[], search: string) => applyFilters(ms, { ...all, search }, cats, now).map((m) => m.id)

describe('filtros finos', () => {
  // 2026-10-05 es lunes.
  const ms = [
    mv('a', '2026-10-05', -12.5, 'Zurba centro'),
    mv('b', '2026-10-31', -50, 'Quelo norte', { notes: 'regalo' }),
    mv('c', '2026-11-02', 50, 'Devuelve Quelo', { categoryId: 'd' }),
    mv('d', '2026-12-06', -55, 'Plimo', { categoryId: 'e' }),
  ]

  it('importe: entre, desde, hasta, al revés, exacto y aproximado, sin mirar el signo', () => {
    expect(ids(ms, { min: '20', max: '50' })).toEqual(['b', 'c'])
    expect(ids(ms, { min: '50', max: '20' })).toEqual(['b', 'c'])
    expect(ids(ms, { min: '51' })).toEqual(['d'])
    expect(ids(ms, { max: '12,50' })).toEqual(['a'])
    expect(ids(ms, { amountMode: 'exact', min: '12,5' })).toEqual(['a'])
    expect(ids(ms, { amountMode: 'near', min: '50' })).toEqual(['b', 'c', 'd'])
    expect(ids(ms, { min: 'abc' })).toHaveLength(4)
    expect(ids(ms, { flow: 'in' })).toEqual(['c'])
    expect(ids(ms, { round: true })).toEqual(['b', 'c', 'd'])
  })

  it('concepto: contiene cualquiera, empieza por, es, y no contiene', () => {
    expect(ids(ms, { text: 'ZURBA, plimo' })).toEqual(['a', 'd'])
    expect(ids(ms, { text: 'quelo' })).toEqual(['b', 'c'])
    expect(ids(ms, { text: 'quelo', textMode: 'starts' })).toEqual(['b'])
    expect(ids(ms, { text: 'plimo', textMode: 'is' })).toEqual(['d'])
    expect(ids(ms, { without: 'quelo, zurba' })).toEqual(['d'])
    expect(ids(ms, { text: ' , ' })).toHaveLength(4)
  })

  it('todas menos una categoría quita también sus subcategorías', () => {
    expect(ids(ms, { notCategoryIds: ['c'] })).toEqual(['d'])
  })

  it('por día de la semana, día del mes (también dando la vuelta), mes y nota', () => {
    expect(ids(ms, { weekdays: [1] })).toEqual(['a', 'c'])
    expect(ids(ms, { dayFrom: '28', dayTo: '3' })).toEqual(['b', 'c'])
    expect(ids(ms, { dayTo: '5' })).toEqual(['a', 'c'])
    expect(ids(ms, { months: [10, 12] })).toEqual(['a', 'b', 'd'])
    expect(ids(ms, { note: 'yes' })).toEqual(['b'])
    expect(ids(ms, { note: 'no' })).toEqual(['a', 'c', 'd'])
  })

  it('usa la fecha real, no la contable, para el día', () => {
    expect(ids([mv('n', '2026-11-01', 900, 'Paga', { realDate: '2026-10-28' })], { dayFrom: '28', months: [10] })).toEqual(['n'])
  })

  it('repetición: cuenta todo el historial aunque el periodo enseñe menos', () => {
    const r = [
      mv('1', '2026-09-01', -10, 'Zurba'),
      mv('2', '2026-10-01', -10, 'Zurba'),
      mv('3', '2026-11-01', -10, 'Zurba'),
      mv('4', '2026-12-01', -40, 'Zurba'),
      mv('5', '2026-12-10', -7, 'Quelo'),
      mv('6', '2026-12-12', -7, 'Quelo'),
      mv('7', '2026-12-20', -3, 'Plimo'),
    ]
    expect(ids(r, { repeat: 'once' })).toEqual(['7'])
    expect(ids(r, { repeat: 'often' }, { period: { preset: 'thisMonth' } })).toEqual(['4'])
    expect(ids(r, { repeat: 'same' })).toEqual(['1', '2', '3'])
    expect(ids(r, { repeat: 'dup' })).toEqual(['5', '6'])
    expect(ids(r, { repeat: 'high' })).toEqual(['4'])
    expect(ids(r, { repeat: 'very' })).toEqual([])
  })

  it('cada filtro puesto tiene su chip y al quitarlo deja de contar', () => {
    const f: FineFilters = { min: '5', max: 'x', text: 'a, b', weekdays: [0, 1], notCategoryIds: ['c', 'e'], round: true, dayFrom: '99' }
    const chips = fineChips(
      f,
      (n) => `${n} €`,
      (id) => id,
    )
    expect(chips.map((c) => c.label)).toEqual(['Desde 5 €', 'Sin céntimos', 'Contiene «a» o «b»', 'Menos c', 'Menos e', 'lun, dom'])
    for (const c of chips) expect(fineCount({ ...f, ...c.clear })).toBe(5)
    expect(fineCount(undefined)).toBe(0)
  })

  it('si en el periodo no hay nada, ofrece todo el historial con los demás filtros puestos', () => {
    const f: Filters = { ...DEFAULT_FILTERS, categoryIds: ['c'], fine: { min: '50' } }
    expect(foundElsewhere(ms, f, cats, 0, now)).toBe(2)
    expect(searchEverywhere(f)).toMatchObject({ categoryIds: ['c'], fine: { min: '50' }, period: { preset: 'all' } })
  })
})

describe('búsqueda de la barra', () => {
  const ms = [
    mv('a', '2026-10-05', -12.5, 'Zurba gran centro'),
    mv('b', '2026-10-06', -12, 'Quelo', { notes: 'cena', bankText: 'PAGO QUELO 881' }),
    mv('c', '2026-10-07', -1250, 'Plimo'),
  ]
  it('las palabras en cualquier orden, y en el texto del banco', () => {
    expect(found(ms, 'centro zurba')).toEqual(['a'])
    expect(found(ms, 'cena quelo')).toEqual(['b'])
    expect(found(ms, '881')).toEqual(['b'])
    expect(found(ms, 'compras')).toHaveLength(3)
  })
  it('un número busca también por importe', () => {
    expect(found(ms, '12,50')).toEqual(['a'])
    expect(found(ms, '12')).toEqual(['a', 'b'])
    expect(found(ms, '1.250 €')).toEqual(['c'])
  })
  it('y el importe puede ir con las palabras', () => {
    expect(found(ms, 'zurba 12,50')).toEqual(['a'])
    expect(found(ms, '12 € cena')).toEqual(['b'])
    expect(found(ms, 'zurba 12,40')).toEqual([])
    expect(found(ms, 'plimo 12')).toEqual([])
  })
})

describe('con los datos del banco', () => {
  // IBAN de ejemplo del registro de SWIFT: no son de nadie.
  const ms = [
    mv('a', '2026-10-05', -12.5, 'Inv Gestzurba', {
      details: { mcc: '5812', card: '1234', peer: { place: 'Zurbalejos', country: 'GB' }, original: { currency: 'GBP' }, reference: 'REF-778899' },
    }),
    mv('b', '2026-10-06', -45, 'Alquiler', { details: { op: { code: 'ICDT' }, peer: { name: 'Eva Gil', account: 'ES9121000418450200051332' } } }),
    mv('c', '2026-10-07', -45, 'Recibo Quelo', { details: { card: '9876' } }),
    mv('d', '2026-10-08', -30, 'Bizum a Eva'),
    mv('e', '2026-10-09', -3, 'Plimo'),
  ]

  it('se filtra por cómo se pagó y con qué tarjeta', () => {
    expect(payOptions(ms)).toEqual({ ways: ['card', 'transfer', 'bill', 'bizum'], cards: ['1234', '9876'] })
    expect(ids(ms, { ways: ['transfer', 'bizum'] })).toEqual(['b', 'd'])
    expect(ids(ms, { cards: ['1234'] })).toEqual(['a'])
    expect(ids(ms, { ways: [] })).toHaveLength(5)
    const f: FineFilters = { ways: ['card', 'bill'], cards: ['9876'] }
    expect(fineChips(f, String, String).map((c) => c.label)).toEqual(['Tarjeta', 'Recibo domiciliado', '•••• 9876'])
    expect(fineChips(f, String, String)[0].clear).toEqual({ ways: ['bill'] })
    expect(fineCount(f)).toBe(3)
  })

  it('la búsqueda mira también su ficha: quién, qué vende, dónde, su cuenta, la tarjeta y la referencia', () => {
    expect(found(ms, 'restaurante zurbalejos')).toEqual(['a'])
    expect(found(ms, 'reino unido')).toEqual(['a'])
    expect(found(ms, 'gbp')).toEqual(['a'])
    expect(found(ms, 'eva gil')).toEqual(['b'])
    expect(found(ms, 'caixabank')).toEqual(['b'])
    expect(found(ms, 'ES91 2100 0418 4502 0005 1332')).toEqual(['b'])
    expect(found(ms, 'es9121000418')).toEqual(['b'])
    expect(found(ms, '9876')).toEqual(['c'])
    expect(found(ms, '778899')).toEqual(['a'])
    // «45» es un importe: no se busca dentro de los números de cuenta (ese IBAN lo lleva, pero aquí vale por lo que costó).
    expect(found(ms, '45')).toEqual(['b', 'c'])
    expect(found(ms, '13')).toEqual([])
    expect(found(ms, 'compras zurba')).toEqual(['a'])
  })
})
