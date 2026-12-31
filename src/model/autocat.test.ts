import { describe, expect, it } from 'vitest'
import { autoContext, classify, findCategory } from './autocat'

const mv = (concept: string, amount: number, date = '2026-05-10') => ({ concept, amount, date })
const name = (concept: string, amount: number, ctx = autoContext([])) => classify({ concept, amount }, ctx)?.name

describe('clasificación automática', () => {
  it('reconoce comercios habituales de los extractos españoles, con su sentido', () => {
    expect(name('COMPRA EN MERCADONA S.A.', -54.2)).toBe('Supermercado')
    expect(name('E.S. Repsol Getafe 000000', -60)).toBe('Gasolina')
    expect(name('Uber * Eats Pending Amsterdam', -22)).toBe('Comida a domicilio')
    expect(name('Uber *Trip Madrid', -12)).toBe('Transporte')
    expect(name('Hotel at Booking.com Amsterdam 0100', -170)).toBe('Viajes')
    expect(name('Media Markt On\\aeroport Del\\es2601', -129)).toBe('Tecnología')
    expect(name('Apple.Com/Bill Cork 3677', -9.99)).toBe('Suscripciones')
    expect(name('Compra En Farmacia Lopez', -12)).toBe('Salud')
    expect(name('Winamax Es Internet 0100', -20)).toBe('Apuestas y juego')
    expect(name('Myinvestor Fondo, Trf.Periodica: 5', -300)).toBe('Ahorro e inversión')
    expect(name('Revolut**1234* Dublin', -200)).toBe('Traspasos entre mis cuentas')
    expect(name('Traspaso Desde Hucha Principal', 100)).toBe('Traspasos entre mis cuentas')
    // «ES» delante es una estación de servicio; en medio o en otra palabra, no.
    expect(name('Es Zurbalejos 0000', -40)).toBe('Gasolina')
    expect(name('Zurba Es Quelo', -40)).toBeUndefined()
    expect(name('Espacio Zurba', -40)).toBeUndefined()
    // «bp» entero, no dentro de otra palabra.
    expect(name('BPM Musica Online', -10)).not.toBe('Gasolina')
    expect(name('Concepto raro', -10)).toBeUndefined()
  })

  it('lo que te devuelve un comercio es una devolución, nunca un gasto en positivo', () => {
    expect(name('Www.Amazon* AB12 Luxembourg', 35)).toBe('Devoluciones de compras')
    expect(name('Www.Amazon* AB12 Luxembourg', -35)).toBe('Compras online')
    expect(name('Winamax Es Internet 0100', 50)).toBe('Premios de apuestas')
  })

  it('Bizum: el concepto manda y, si no dice nada, va a Bizum', () => {
    expect(name('PAGO BIZUM - cena viernes', -25)).toBe('Restaurantes y bares')
    expect(name('PAGO BIZUM - taller coche', -120)).toBe('Coche y moto')
    expect(name('PAGO BIZUM - jeje', -10)).toBe('Bizum enviados')
    expect(name('INGRESO BIZUM - cena', 25)).toBe('Bizum recibidos')
  })

  it('Bizum: entiende cómo escribe la gente', () => {
    for (const [concept, category] of [
      ['PAGO BIZUM - comidaaa', 'Restaurantes y bares'],
      ['PAGO BIZUM - Bocata', 'Restaurantes y bares'],
      ['PAGO BIZUM - Terapia mayo', 'Salud'],
      ['PAGO BIZUM - tribbu', 'Transporte'],
      ['PAGO BIZUM - ssd', 'Tecnología'],
      ['PAGO BIZUM - silla wallapop', 'Compras online'],
      ['PAGO BIZUM - LOTERIA navidad', 'Apuestas y juego'],
      ['PAGO BIZUM - feliz dia', 'Bizum enviados'],
      ['PAGO BIZUM - deudas', 'Bizum enviados'],
      ['PAGO BIZUM - bizum', 'Bizum enviados'],
    ])
      expect(name(concept, -10), concept).toBe(category)
  })

  it('un envío que dice a quién va: a ti es un traspaso; a otro, lo que ponga el concepto', () => {
    const ctx = { ...autoContext([]), selfTokens: ['ana', 'garcia', 'lopez'] }
    expect(name('Pago LUIS - CUOTA MAYO To Ana Garcia', -70, ctx)).toBe('Traspasos entre mis cuentas')
    expect(name('Ana Garcia Lopez ahorro mes To Ana G', -70, ctx)).toBe('Traspasos entre mis cuentas')
    expect(name('Luis Gil propinas To Luis G', -7, ctx)).toBe('Restaurantes y bares')
    expect(name('Ana Garcia Lopez cena To Luis G', -7, ctx)).toBe('Restaurantes y bares')
    expect(name('Pago cuota To Maria Garcia', -7, ctx)).toBeUndefined()
    expect(name('To LUIS GIL', -7, ctx)).toBeUndefined()
  })

  it('reutiliza una categoría tuya más amplia en vez de crear otra', () => {
    const cats = [{ id: 'o', name: 'Ocio y fiesta', kind: 'expense' as const }]
    expect(findCategory(classify({ concept: 'PAGO BIZUM - cine', amount: -8 })!, cats)).toBe('o')
    expect(findCategory(classify({ concept: 'PAGO BIZUM - cena', amount: -8 })!, cats)).toBeUndefined()
  })

  it('ingresos: Hacienda, intereses, ventas y quién te paga', () => {
    expect(name('Declaracion I.R.P.F 25mod:100', 500)).toBe('Devolución de Hacienda')
    expect(name('Intereses Cta.', 3.2)).toBe('Intereses y rendimientos')
    expect(name('Mangopay', 40)).toBe('Ventas de segunda mano')
    const ctx = autoContext([
      mv('Acme Consulting S.L.', 1800, '2026-01-28'),
      mv('Acme Consulting S.L.', 1800, '2026-02-27'),
      mv('Acme Consulting, S.L.U.', 1850, '2026-03-30'),
      mv('Federacion Regional De Tenis', 120, '2026-03-02'),
      mv('Federacion Regional De Tenis', 90, '2026-04-02'),
      mv('Federacion Regional De Tenis', 150, '2026-05-02'),
    ])
    expect(name('Acme Consulting S.L.', 1800, ctx)).toBe('Nómina')
    // Paga a menudo, pero poco: no es la nómina; y aunque «tenis» suene a tienda, es un organismo que te paga.
    expect(name('Federacion Regional De Tenis', 120, ctx)).toBe('Trabajos y colaboraciones')
    expect(name('Pago Nomina Octubre', 1500)).toBe('Nómina')
  })

  it('tu nombre se deduce de lo que te mandas entre cuentas, y solo cuenta como traspaso si el concepto es tu nombre', () => {
    const ctx = autoContext([
      mv('Ana Garcia', 300),
      mv('Ana Garcia', 200),
      mv('Ana Garcia Lopez', -500),
      mv('Luis Perez Gil', 50),
      mv('INGRESO BIZUM - Ana Garcia', 10),
    ])
    expect(ctx.selfTokens.sort()).toEqual(['ana', 'garcia'])
    // Una compra y su devolución en una tienda con nombre de persona no son un traspaso.
    expect(autoContext([mv('Zapatos Lola', -60), mv('Zapatos Lola', 60)]).selfTokens).toEqual([])
    expect(name('T012-Ana Garcia Lopez', -200, ctx)).toBe('Traspasos entre mis cuentas')
    expect(name('Garcia Lopez Ana', 80, ctx)).toBe('Traspasos entre mis cuentas')
    // Otra persona con tu apellido, o una compra con tu nombre, no.
    expect(name('Maria Garcia Lopez', -50, ctx)).toBeUndefined()
    expect(name('Uniforme Arbitro Ana Garcia', -60, ctx)).toBe('Deporte')
  })

  it('reutiliza tus categorías por nombre o sinónimo y del mismo tipo', () => {
    const cats = [
      { id: 'c1', name: 'Comida', kind: 'expense' as const },
      { id: 'c2', name: 'Gasolina', kind: 'income' as const },
    ]
    expect(findCategory(classify({ concept: 'Mercadona', amount: -5 })!, cats)).toBe('c1')
    expect(findCategory(classify({ concept: 'Repsol', amount: -5 })!, cats)).toBeUndefined()
  })
})
