import { describe, expect, it } from 'vitest'
import { narrowRules, rulePattern, sharedWords, suggestRules } from './ruleSuggest'

describe('sugerencias de reglas', () => {
  it('saca el texto que identifica al comercio, sin números ni relleno, y siempre literal', () => {
    expect(rulePattern('Revolut**1234* Dublin 000000000')).toBe('revolut')
    expect(rulePattern('Compra En Amazon')).toBe('amazon')
    expect(rulePattern('Www.Amazon* Zz9zz0z99 Luxembourg 0100000')).toBe('amazon')
    expect(rulePattern('Codere Es Internet 010000001')).toBe('codere')
    // Primera palabra genérica: se añade la siguiente, tal cual aparece en el concepto.
    expect(rulePattern('Consulta Dental \\zurbalejos\\es2601')).toBe('consulta dental')
    expect(rulePattern('Hotel at Booking.com Amsterdam')).toBe('hotel at booking')
    expect(rulePattern('PAGO BIZUM - cena')).toBeUndefined()
    expect(rulePattern('12345')).toBeUndefined()
    // A una persona cada vez le pagas por una cosa: no hay comercio que reconocer.
    expect(rulePattern('Luis Gil cena To Luis G')).toBeUndefined()
  })

  it('de una misma marca, cosas distintas; y con una pasarela, el comercio que cobra', () => {
    expect(rulePattern('Uber * Eats Pending 000')).toBe('uber * eats')
    expect(rulePattern('Uber Rides 000')).toBe('uber rides')
    expect(rulePattern('Uber *one Membership')).toBe('uber *one')
    expect(rulePattern('Uber')).toBe('uber')
    expect(rulePattern('Klarna*zurbatienda Stockholm')).toBe('zurbatienda')
    expect(rulePattern('Klarna')).toBe('klarna')
  })

  it('el nombre de tu pueblo no identifica a ningún comercio', () => {
    const concepts = ['Shell Zurbalejos', 'Bar Trinco \\zurbalejos', 'Mercadona Zurbalejos', 'Zurbalejos Centro 12', 'Zurbalejos Centro 15']
    const shared = sharedWords(concepts)
    expect([...shared]).toEqual(['zurbalejos'])
    expect(rulePattern('Zurbalejos Centro 12')).toBe('zurbalejos')
    expect(rulePattern('Zurbalejos Centro 12', shared)).toBe('zurbalejos centro')

    const rule = (pattern: string, categoryId: string) => ({
      id: pattern,
      name: pattern,
      matchType: 'contains' as const,
      pattern,
      set: { categoryId },
      priority: 0,
      enabled: true,
    })
    const ms = concepts.map((concept) => ({ concept, categoryId: 'gas' }))
    // La regla se hizo por «Zurbalejos Centro»: se queda con ese nombre y suelta lo demás.
    expect(narrowRules([rule('zurbalejos', 'gas'), rule('shell', 'gas')], ms)).toEqual([{ id: 'zurbalejos', pattern: 'zurbalejos centro', place: true }])
    // Si ningún comercio empieza así, la escribiste tú a propósito.
    expect(narrowRules([rule('zurbalejos', 'gas')], ms.slice(0, 3))).toEqual([])
  })

  it('agrupa lo que más se repite, por sentido, sin lo que ya cubre una regla, y propone categoría', () => {
    const cats = [
      { id: 'sin', name: 'Sin clasificar', kind: 'expense' as const },
      { id: 'otros', name: 'Otros ingresos', kind: 'income' as const },
      { id: 'gas', name: 'Gasolina', kind: 'expense' as const },
      { id: 'ocio', name: 'Ocio', kind: 'expense' as const },
    ]
    const ms = [
      ...[1, 2, 3, 4].map((i) => ({ concept: `Repsol Getafe 00${i}`, amount: -40, categoryId: 'sin' })),
      ...[1, 2, 3].map((i) => ({ concept: `Codere Es Internet 0${i}`, amount: -10, categoryId: i === 1 ? 'ocio' : 'sin' })),
      ...[1, 2, 3].map(() => ({ concept: 'Mercadona', amount: -20, categoryId: 'sin' })),
      ...[1, 2].map(() => ({ concept: 'Raro SL', amount: -5, categoryId: 'sin' })),
      ...[1, 2, 3].map(() => ({ concept: 'Codere Es Internet', amount: 30, categoryId: 'otros' })),
    ]
    const out = suggestRules(ms, [{ matchType: 'contains', pattern: 'mercadona', enabled: true }], cats, ['sin', 'otros'])
    expect(out.map((s) => [s.pattern, s.kind, s.count])).toEqual([
      ['repsol', 'expense', 4],
      // Lo que paga la casa de apuestas no pide otra regla: va con lo que se juega y lo compensa.
      ['codere', 'expense', 3],
    ])
    expect(out[0]).toMatchObject({ categoryId: 'gas', total: -160 })
    // Ya tenías uno en Ocio: se propone esa antes que la del catálogo.
    expect(out[1].categoryId).toBe('ocio')
    // Sin categoría que encaje: la del catálogo, para crearla al aceptar.
    const [first] = suggestRules(ms, [], cats.slice(0, 2), ['sin', 'otros'])
    expect(first).toMatchObject({ categoryId: undefined, newCategory: { name: 'Gasolina', kind: 'expense' } })
  })
})
