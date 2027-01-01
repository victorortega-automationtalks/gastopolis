import { describe, expect, it } from 'vitest'
import { classifyRows, fitOptions, groupKey, isPending, pendingGroups, popularCategories } from './classify'
import { longDate } from './format'

const cats = [
  { id: 'sin', name: 'Sin clasificar', kind: 'expense' as const },
  { id: 'otros', name: 'Otros ingresos', kind: 'income' as const },
  { id: 'gas', name: 'Gasolina', kind: 'expense' as const },
  { id: 'ocio', name: 'Ocio', kind: 'expense' as const },
  { id: 'super', name: 'Supermercado', kind: 'expense' as const },
  { id: 'nomina', name: 'Nómina', kind: 'income' as const },
]
const reserve = ['sin', 'otros']
let n = 0
const mv = (concept: string, amount: number, categoryId: string, date = '2026-05-10') => ({ id: `m${n++}`, concept, amount, categoryId, date })
const names = (r: ReturnType<typeof classifyRows>[number]) => r.options.map((o) => o.name)

describe('Clasificar', () => {
  it('agrupa el mismo comercio escrito de varias formas', () => {
    expect(groupKey('Revolut**1234* Dublin 0000')).toBe(groupKey('Revolut**5678* Dublin 0100'))
    expect(groupKey('PAGO BIZUM - cena 12')).toBe('pago bizum cena')
  })

  it('solo entra lo que sigue sin clasificar, y primero lo que más arregla', () => {
    const ms = [
      mv('Revolut**1234* Dublin 0000', -100, 'sin', '2026-01-02'),
      mv('Revolut**5678* Dublin 0100', -50, 'sin', '2026-03-02'),
      mv('Revolut**9012* Dublin 0000', -20, 'sin', '2026-02-02'),
      mv('PAGO BIZUM - cena', -30, 'sin'),
      mv('Mercadona', -10, 'super'),
      mv('Zurbano Consulting S.L.', 1500, 'otros'),
    ]
    const groups = pendingGroups(ms, reserve)
    expect(groups.map((c) => [c.key, c.kind, c.ids.length])).toEqual([
      ['revolut', 'expense', 3],
      ['zurbano', 'income', 1],
      ['pago bizum cena', 'expense', 1],
    ])
    expect(groups[0]).toMatchObject({ total: -170, from: '2026-01-02', to: '2026-03-02', rule: { matchType: 'contains', pattern: 'revolut' } })
    // Sin texto fiable para «contiene» (Bizum), la regla es el concepto exacto.
    expect(groups[2].rule).toEqual({ matchType: 'equals', pattern: 'PAGO BIZUM - cena' })
  })

  it('lo que ya tiene ese comercio manda sobre el catálogo, y es seguro', () => {
    const ms = [
      mv('Repsol Getafe', -40, 'sin'),
      mv('Repsol Madrid 22', -30, 'ocio'),
      ...[1, 2, 3].map(() => mv('Mercadona', -10, 'super')),
      mv('Nomina', 2000, 'nomina'),
    ]
    const [row] = classifyRows(ms, cats, reserve)
    // Y las que más usas, para completar; nunca una de ingresos en un gasto.
    expect(names(row)).toEqual(['Ocio', 'Gasolina', 'Supermercado'])
    expect(row.sure).toBe(true)
  })

  it('lo que reconoce el catálogo es seguro aunque haya que crear la categoría', () => {
    const [row] = classifyRows([mv('Codere Es 01', -5, 'sin')], cats, reserve)
    expect(row).toMatchObject({ sure: true, hints: 1 })
    expect(row.options[0]).toMatchObject({ name: 'Apuestas y juego', auto: { key: 'betting' } })
    expect(row.options[0].categoryId).toBeUndefined()
  })

  it('una compra con tarjeta no es un traspaso, aunque antes acabara ahí', () => {
    const tras = [...cats, { id: 'mis', name: 'Traspasos entre mis cuentas', kind: 'transfer' as const }]
    const [row] = classifyRows([mv('Zurbabar Quelo SL', -6, 'mis'), mv('Zurbabar Quelo \\zurbalejos\\es2601010101', -8, 'sin')], tras, ['sin'])
    expect(row.sure).toBe(false)
    // Sin tarjeta de por medio, lo de antes vale.
    expect(classifyRows([mv('Zurbabar Quelo SL', -6, 'mis'), mv('Zurbabar Quelo', -8, 'sin')], tras, ['sin'])[0].sure).toBe(true)
  })

  it('no da por seguro lo que no conoce, ni un comercio con categorías repartidas', () => {
    const ms = [
      mv('Zurbarambla Tres', -9, 'sin'),
      mv('Zurbarambla Dos', -9, 'ocio'),
      mv('Kiosko Pepe', -5, 'sin'),
      mv('Kiosko Pepe', -5, 'ocio'),
      mv('Kiosko Pepe', -5, 'super'),
    ]
    const rows = classifyRows(ms, cats, reserve)
    expect(rows.filter((r) => r.key.startsWith('kiosko')).map((r) => r.sure)).toEqual([false])
    const [none] = classifyRows([mv('Qwxyz', -9, 'sin'), mv('Mercadona', -9, 'super')], cats, reserve)
    expect([none.sure, names(none)]).toEqual([false, ['Supermercado', 'Gasolina', 'Ocio']])
  })

  it('las populares: por comercios distintos, sin Bizum, y las que nunca has usado al final', () => {
    const all = [...cats, { id: 'tras', name: 'Traspasos', kind: 'transfer' as const }, { id: 'viajes', name: 'Viajes', kind: 'expense' as const }]
    const ms = [
      ...[1, 2, 3, 4, 5].map(() => mv('Traspaso Hucha', -50, 'tras')),
      ...['cena', 'regalo', 'padel'].map((c) => mv(`Bizum ${c}`, -5, 'viajes')),
      mv('Mercadona', -10, 'super'),
      mv('Lidl', -10, 'super'),
      mv('Repsol', -10, 'gas'),
      mv('Zurbarambla', -10, 'sin'),
    ]
    const p = popularCategories(ms, all, reserve)
    expect(p.expense).toEqual(['super', 'gas', 'tras', 'ocio', 'viajes'])
    // Lo que entra también puede ser dinero devuelto: detrás, las de gasto.
    expect(p.income).toEqual(['nomina', 'tras', 'super', 'gas', 'ocio', 'viajes'])
  })

  it('mandar dinero a muchas personas no pone los traspasos por delante de las tiendas', () => {
    const all = [...cats, { id: 'tras', name: 'Traspasos', kind: 'transfer' as const }]
    const ms = [...['Ana Ruiz', 'Luis Vega', 'Eva Mora', 'Ivan Rey'].map((c) => mv(c, -50, 'tras')), mv('Mercadona', -10, 'super')]
    expect(popularCategories(ms, all, reserve).expense.slice(0, 2)).toEqual(['super', 'tras'])
  })

  it('no mezcla comercios que solo comparten la pasarela de pago, la ciudad o una palabra corriente', () => {
    const keys = (...cs: string[]) => cs.map(groupKey)
    expect(keys('Paypal *zurbashop99', 'Paypal *otracosa', 'Sumup *Bar Zeta')).toEqual(['zurbashop99', 'otracosa', 'bar zeta'])
    expect(keys('Paypal', 'PayPal Europe S.a.r.l.')).toEqual(['paypal', 'paypal'])
    expect(keys('Madrid Zurba 04774', 'Madrid Trinco')).toEqual(['madrid zurba', 'madrid trinco'])
    // Corto y desconocido: solo, «zeno» saldría dentro de otras palabras. Una marca del catálogo, en cambio, basta.
    expect(keys('Zeno Bazar 1', 'Lidl Cuenca', 'Lidl Madrid')).toEqual(['zeno bazar', 'lidl', 'lidl'])
    expect(keys('Xz Trincolandia 22', 'Xz Trincolandia 23')).toEqual(['xz trincolandia', 'xz trincolandia'])
  })

  it('la lista enseña todo lo que cuenta el número del menú: también conceptos sin letras, y nada de 0 €', () => {
    const ms = [mv('?', -5, reserve[0]), mv('000123', -6, reserve[0]), mv('', -7, reserve[0]), mv('Zurba', 0, reserve[0]), mv('Zurba', -8, reserve[0])]
    const ids = pendingGroups(ms, reserve).flatMap((g) => g.ids)
    expect(ids).toHaveLength(ms.filter((m) => isPending(m, new Set(reserve))).length)
    expect(ids).toHaveLength(4)
  })

  it('en la fila ampliada cada categoría tiene su hueco; lo propio que no cabe ocupa el último', () => {
    const o = (id: string) => ({ categoryId: id, name: id })
    const popular = ['a', 'b', 'c', 'd', 'e'].map(o)
    const ids = (own: string[], slots: number) => fitOptions(popular, own.map(o), slots).map((x) => x.categoryId)
    expect(ids([], 3)).toEqual(['a', 'b', 'c'])
    expect(ids(['b'], 3)).toEqual(['a', 'b', 'c'])
    expect(ids(['e'], 3)).toEqual(['a', 'b', 'e'])
    expect(ids(['c', 'e'], 3)).toEqual(['a', 'c', 'e'])
    expect(ids(['z'], 9)).toEqual(['a', 'b', 'c', 'd', 'e', 'z'])
  })

  it('un traspaso que solo se deduce de tu nombre se propone, pero hay que confirmarlo', () => {
    const ctx = { selfTokens: ['marta', 'lopez'], payroll: new Set<string>(), work: new Set<string>() }
    const [row] = classifyRows([mv('Marta Lopez Ruiz', -100, 'sin')], cats, reserve, ctx)
    expect([row.options[0].name, row.sure]).toEqual(['Traspasos entre mis cuentas', false])
  })

  it('los códigos del banco proponen, pero no dan nada por seguro', () => {
    const shop = (concept: string, mcc?: string, account?: string) => ({ ...mv(concept, -20, 'sin'), details: { mcc, peer: { account } } })
    const all = [...cats, { id: 'rest', name: 'Restaurantes', kind: 'expense' as const }, { id: 'casa', name: 'Casa', kind: 'expense' as const }]
    const [gest] = classifyRows([shop('Inv Gestzurba', '5812'), shop('Inv Gestzurba', '5812')], all, reserve)
    expect(gest).toMatchObject({ codes: { mcc: '5812' }, hints: 1, sure: false })
    expect(names(gest)[0]).toBe('Restaurantes')
    // Si el mismo nombre vende cosas distintas, no dice nada.
    expect(pendingGroups([shop('Inv Gestzurba', '5812'), shop('Inv Gestzurba', '5411')], reserve)[0].codes.mcc).toBeUndefined()
    // Lo que se paga siempre a la misma cuenta, aunque cada vez ponga otra cosa.
    const rent = [{ ...mv('Quelo marzo', -600, 'casa'), details: { peer: { account: 'ACC1' } } }, shop('Plimo abril', undefined, 'ACC1')]
    expect(names(classifyRows(rent, all, reserve)[0])[0]).toBe('Casa')
  })

  it('fecha larga con el día de la semana', () => {
    expect(longDate('2026-10-17')).toBe('sábado 17 de octubre de 2026')
    expect(longDate('2026-01-05')).toBe('lunes 5 de enero de 2026')
  })
})
