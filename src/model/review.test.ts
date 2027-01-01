import { describe, expect, it } from 'vitest'
import { keptIn, reviewCount, reviewEffect, reviewLines, reviewPlan, reviewStored, type Review } from './review'
import type { Category, ClassifiedEntry, Kind, Movement, Rule } from './types'

const cat = (id: string, name: string, kind: Kind): Category => ({ id, name, kind, parentId: null, color: '#3987e5', icon: 'X', order: 0 })
const CATS = [
  cat('sin', 'Sin clasificar', 'expense'),
  cat('otros', 'Otros ingresos', 'income'),
  cat('rest', 'Restaurantes', 'expense'),
  cat('ocio', 'Ocio y espectáculos', 'expense'),
  cat('gas', 'Gasolina', 'expense'),
  cat('casa', 'Comida a domicilio', 'expense'),
  cat('bus', 'Transporte', 'expense'),
  cat('bizo', 'Bizum enviados', 'expense'),
  cat('rev', 'Revolut', 'expense'),
  cat('bizi', 'Bizum recibidos', 'income'),
  cat('dev', 'Devoluciones de compras', 'income'),
  cat('trab', 'Trabajos', 'income'),
  cat('premios', 'Premios de apuestas', 'income'),
  cat('tras', 'Traspasos entre mis cuentas', 'transfer'),
  cat('anul', 'Compras devueltas', 'transfer'),
]
const NAMES = new Map(CATS.map((c) => [c.id, c.name]))
let n = 0
const mv = (concept: string, amount: number, categoryId: string, date = '2026-05-10'): Movement => ({
  id: `m${++n}`,
  concept,
  conceptKey: concept.toLowerCase(),
  amount,
  categoryId,
  date,
  kind: CATS.find((c) => c.id === categoryId)!.kind,
  tags: [],
  source: 'bank',
  createdAt: 0,
})
const rule = (pattern: string, categoryId: string): Rule => ({
  id: `r-${pattern}`,
  name: pattern,
  matchType: 'contains',
  pattern,
  set: { categoryId },
  priority: 0,
  enabled: true,
})
const ctx = { selfTokens: ['ana', 'garcia'], payroll: new Set<string>(), work: new Set<string>() }
const review = (ms: Movement[], rules: Rule[] = [], kept?: Set<string>, cats = CATS) => reviewStored(ms, cats, rules, ctx, ['sin', 'otros'], kept)
/** «motivo: de dónde → a dónde (cuántos)», una por línea. */
const lines = (r: Review) =>
  reviewLines(r.items)
    .map((l) => `${l.reason}: ${l.from.map((id) => NAMES.get(id)).join(' + ')} → ${l.turn ? 'resta' : l.option.name}${l.option.auto ? '*' : ''} (${l.count})`)
    .sort()

describe('revisión de lo que ya tiene categoría', () => {
  it('lo que el banco dice que te mandaste a ti es un traspaso, salvo que una regla tuya lo quiera donde está', () => {
    const sent = { ...mv('Transferencia viajes', -60, 'ocio'), details: { peer: { name: 'Ana Garcia Lopez' } } }
    expect(lines(review([sent]))).toEqual(['own: Ocio y espectáculos → Traspasos entre mis cuentas (1)'])
    expect(lines(review([sent], [rule('viajes', 'ocio')]))).toEqual([])
    expect(lines(review([{ ...sent, details: { peer: { name: 'Luis Gil Mora' } } }]))).not.toContain(
      'own: Ocio y espectáculos → Traspasos entre mis cuentas (1)',
    )
  })

  it('lo que te devolvieron va con sus compras; lo que no dice de qué era se queda, pero restando', () => {
    const r = review([
      mv('Zurbatickets', -40, 'ocio', '2026-04-01'),
      mv('Zurbatickets', 45, 'trab'),
      mv('INGRESO BIZUM - cena', 20, 'bizi'),
      mv('INGRESO BIZUM - jeje', 15, 'bizi'),
      mv('Luis Perez', 10, 'bizi'),
      mv('Codere Es Internet', 30, 'premios'),
      // Un ingreso de verdad no se toca: ni uno grande, ni quien te paga todos los meses.
      mv('Zurbaweb SL', 900, 'trab'),
    ])
    expect(lines(r)).toEqual([
      'returned: Bizum recibidos → Restaurantes (1)',
      'returned: Bizum recibidos → resta (2)',
      'returned: Premios de apuestas → Apuestas y juego* (1)',
    ])
  })

  it('una tienda a la que compras y que te paga: devolución si es suelta, ingreso si es cada mes', () => {
    const shop = (concept: string, dates: string[]) => [mv(concept, -12, 'rest', '2026-01-02'), ...dates.map((d) => mv(concept, 12, 'trab', d))]
    expect(lines(review(shop('Mc Donalds Zurbalejos', ['2026-02-01'])))).toEqual(['returned: Trabajos → Restaurantes (1)'])
    expect(lines(review(shop('Mc Donalds Zurbalejos', ['2026-02-01', '2026-03-01', '2026-04-01'])))).toEqual([])
  })

  it('tu propio dinero no es un gasto ni un ingreso, y lo que se escondía en traspasos sí', () => {
    const r = review([
      mv('Exchanged to BTC', -15, 'rev'),
      mv('From Robo portfolio', 900, 'bizi'),
      mv('Zurbafit To Ana Garcia', -50, 'bizo'),
      mv('Bet365 000', -20, 'tras'),
      mv('Zurbabar Quelo 000123456', -8, 'tras'),
      mv('Luis Perez To Luis P', -30, 'tras'),
      mv('Luis Perez,interno', 25, 'tras'),
      mv('Compra Teclado Transferencia', -90, 'tras'),
      // Lo que sí es un traspaso, y lo que no se sabe, se queda.
      mv('Traspaso a mi hucha', -100, 'tras'),
      mv('Revolut**1234* Dublin', -200, 'tras'),
      mv('Quelo', -7, 'tras'),
      // El mismo bar, pagado de otra forma: tampoco es un traspaso.
      mv('Zurbabar Quelo SL', -6, 'tras'),
    ])
    expect(lines(r)).toEqual([
      'hidden: Traspasos entre mis cuentas → Apuestas y juego* (1)',
      'hidden: Traspasos entre mis cuentas → Bizum enviados (1)',
      'hidden: Traspasos entre mis cuentas → Bizum recibidos (1)',
      'hidden: Traspasos entre mis cuentas → Sin clasificar (2)',
      'hidden: Traspasos entre mis cuentas → Tecnología* (1)',
      'own: Bizum enviados → Traspasos entre mis cuentas (1)',
      // Van al mismo sitio por lo mismo: una línea, aunque salgan de dos.
      'own: Bizum recibidos + Revolut → Ahorro e inversión* (2)',
    ])
  })

  it('una compra devuelta a la que le falta la otra mitad no se anula con nada', () => {
    const r = review([mv('Zurbatienda', -50, 'anul'), mv('Zurbatienda', 50, 'anul', '2026-05-20'), mv('Mercadona', 12, 'anul')])
    expect(lines(r)).toEqual(['hidden: Compras devueltas → Supermercado* (1)'])
  })

  it('una regla con el nombre de tu pueblo suelta lo que no era suyo y se queda con el comercio', () => {
    const ms = [
      mv('Zurbalejos Centro 12', -40, 'gas'),
      mv('Zurbalejos Centro 15', -40, 'gas'),
      mv('Bar Trinco \\zurbalejos', -9, 'gas'),
      mv('Mc Donalds Zurbalejos', -8, 'gas'),
      mv('Quelo Zurbalejos', -60, 'gas'),
    ]
    const r = review(ms, [rule('zurbalejos', 'gas')])
    expect(r.rules).toEqual([{ id: 'r-zurbalejos', was: 'zurbalejos', pattern: 'zurbalejos centro' }])
    expect(lines(r)).toEqual(['rule: Gasolina → Restaurantes (2)', 'rule: Gasolina → Sin clasificar (1)'])
    // Desactivada, ya no se lleva nada: se propone lo que diga cada concepto, no la regla.
    expect(review(ms, [{ ...rule('zurbalejos', 'gas'), enabled: false }]).rules).toEqual([])
  })

  it('de una marca, cada cosa a su sitio; pero si lo dice tu regla, es que lo quieres ahí', () => {
    const ms = [mv('Uber * Eats Pending', -20, 'casa'), mv('Uber * Eats Pending', -22, 'casa'), mv('Uber Rides 000', -9, 'casa')]
    expect(lines(review(ms))).toEqual(['mixed: Comida a domicilio → Transporte (1)'])
    expect(review(ms, [rule('uber', 'casa')]).rules).toEqual([{ id: 'r-uber', was: 'uber', pattern: 'uber * eats' }])
    expect(lines(review(ms, [rule('uber rides', 'casa')]))).toEqual([])
  })

  it('lo que has vendido es un ingreso aunque esté con las devoluciones', () => {
    expect(lines(review([mv('Venta Wallapop zapatos', 25, 'dev')]))).toEqual(['mixed: Devoluciones de compras → Ventas de segunda mano* (1)'])
  })

  it('aceptada una vez, no vuelve con lo mismo: lo que se quedó restando ya está bien', () => {
    const cats = CATS.map((c) => (c.id === 'bizi' || c.id === 'dev' ? { ...c, kind: 'expense' as const } : c))
    const ms = [mv('INGRESO BIZUM - jeje', 15, 'bizi'), mv('Zurbatienda SL Payment', 3, 'dev'), mv('INGRESO BIZUM - cena', 20, 'bizi')]
    expect(lines(review(ms, [], undefined, cats))).toEqual(['said: Bizum recibidos → Restaurantes (1)'])
  })

  it('los Bizum que dicen en qué fueron se agrupan por concepto, con la categoría que ya tienes o la nueva', () => {
    const ms = [
      mv('PAGO BIZUM - cena', -20, 'bizo'),
      mv('PAGO BIZUM - cena', -30, 'bizo', '2026-06-01'),
      mv('PAGO BIZUM - teclado', -40, 'bizo'),
      mv('PAGO BIZUM - jeje', -99, 'bizo'),
      mv('PAGO BIZUM - cena', -20, 'rest'),
    ]
    const r = review(ms)
    expect(r.items.map((it) => [it.reason, it.option.name, it.option.categoryId, it.ids.length, it.total])).toEqual([
      ['said', 'Restaurantes', 'rest', 2, -50],
      ['said', 'Tecnología', undefined, 1, -40],
    ])
    expect(lines(review(ms, [rule('teclado', 'bizo')]))).toEqual(['said: Bizum enviados → Restaurantes (2)'])
  })

  it('no pregunta por lo que falta por clasificar ni por lo que ya decidiste', () => {
    const a = mv('INGRESO BIZUM - cena', 20, 'bizi')
    const b = mv('INGRESO BIZUM - jeje', 15, 'bizi')
    expect(lines(review([mv('Bet365', -5, 'sin'), mv('Exchanged to BTC', 20, 'otros')]))).toEqual([])
    // Si algo de esa categoría se quedó a propósito, la categoría entera se queda como está.
    expect(lines(review([a, b], [], new Set([a.id])))).toEqual([])
    const e = (id: string, categoryId: string, was: string, extra: Partial<ClassifiedEntry> = {}): ClassifiedEntry => ({
      id: `e${id}`,
      at: 0,
      name: 'x',
      categoryId,
      categoryName: '',
      items: [{ id, categoryId: was, kind: 'expense' }],
      ...extra,
    })
    const history = [e('se queda', 'rest', 'rest'), e('movido', 'ocio', 'rest'), e('a bizum', 'bizo', 'sin'), e('girada', 'bizi', 'bizi', { turned: [] })]
    expect([...keptIn(history, CATS)]).toEqual(['se queda', 'a bizum'])
  })

  it('enseña cómo quedan las cifras con lo elegido, y un plan que solo toca eso', () => {
    const ms = [
      mv('Zurbabar', -100, 'rest'),
      mv('INGRESO BIZUM - cena', 30, 'bizi'),
      mv('INGRESO BIZUM - jeje', 10, 'bizi'),
      mv('Exchanged to BTC', -15, 'rev'),
      mv('Nómina', 2000, 'trab'),
      mv('Exchanged to BTC', -500, 'rev', '2025-01-01'),
    ]
    const r = review(ms)
    const effect = (chosen = {}) => reviewEffect(ms, CATS, '2026-01-01', reviewPlan(r, chosen))
    expect(effect()).toEqual({ before: { expense: 115, income: 2040 }, after: { expense: 60, income: 2000 } })
    expect(reviewCount(reviewPlan(r))).toBe(4)

    const turn = r.items.find((it) => it.turn)!
    const btc = r.items.find((it) => it.reason === 'own')!
    // La categoría se queda como ingreso, y lo de BTC va a otra elegida a mano.
    const plan = reviewPlan(r, { [turn.id]: '', [btc.id]: 'ocio' })
    expect(plan.turns).toEqual([])
    expect(plan.moves.map((m) => [m.from, m.categoryId, m.ids.length]).sort()).toEqual([
      ['bizi', 'bizi', 1],
      ['bizi', 'rest', 1],
      ['rev', 'ocio', 2],
    ])
    expect(reviewCount(plan)).toBe(3)
    expect(reviewEffect(ms, CATS, '2026-01-01', plan).after).toEqual({ expense: 85, income: 2010 })
    // Dejarlo todo: ni un movimiento cambia.
    expect(reviewCount(reviewPlan(r, Object.fromEntries(r.items.map((it) => [it.id, '']))))).toBe(0)
  })
})
