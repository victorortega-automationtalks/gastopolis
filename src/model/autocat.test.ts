import { describe, expect, it } from 'vitest'
import { autoContext, classify, findCategory, isBlank, isOwnMoney, isPersonal, isPersonName, isSomeoneElse, isToMe } from './autocat'
import type { BankDetails, BankLink } from './types'

const mv = (concept: string, amount: number, date = '2026-05-10') => ({ concept, amount, date })
const name = (concept: string, amount: number, ctx = autoContext([])) => classify({ concept, amount }, ctx)?.name

describe('clasificación automática', () => {
  it('reconoce comercios habituales de los extractos españoles, con su sentido', () => {
    expect(name('COMPRA EN MERCADONA S.A.', -54.2)).toBe('Supermercado')
    expect(name('E.S. Repsol Getafe 000000', -60)).toBe('Gasolina')
    expect(name('Uber * Eats Pending Amsterdam', -22)).toBe('Comida a domicilio')
    expect(name('Uber *Trip Madrid', -12)).toBe('Transporte')
    expect(name('Hotel at Booking.com Amsterdam 0100', -170)).toBe('Viajes')
    expect(name('Media Markt On\\zurbalejos\\es2601', -129)).toBe('Tecnología')
    expect(name('Apple.Com/Bill Cork 0000', -9.99)).toBe('Suscripciones')
    expect(name('Compra En Farmacia Lopez', -12)).toBe('Salud')
    expect(name('Codere Es Internet 0100', -20)).toBe('Apuestas y juego')
    expect(name('Indexa Capital Cartera', -300)).toBe('Ahorro e inversión')
    expect(name('Revolut**1234* Dublin', -200)).toBe('Traspasos entre mis cuentas')
    expect(name('Traspaso Desde Mi Hucha', 100)).toBe('Traspasos entre mis cuentas')
    // «ES» delante es una estación de servicio; en medio o en otra palabra, no.
    expect(name('Es Zurbalejos 0000', -40)).toBe('Gasolina')
    expect(name('Zurba Es Quelo', -40)).toBeUndefined()
    expect(name('Espacio Zurba', -40)).toBeUndefined()
    // «bp» entero, no dentro de otra palabra.
    expect(name('BPM Musica Online', -10)).not.toBe('Gasolina')
    expect(name('Concepto raro', -10)).toBeUndefined()
  })

  it('si el banco dice de quién es la cuenta, eres tú: con tu pareja también va y viene dinero', () => {
    const ms = ['2026-01-05', '2026-02-05', '2026-03-05'].flatMap((d) => [mv('To Luis Gil', -50, d), mv('Luis Gil', 50, d)])
    const of = (holder: string) => [{ bank: { info: { holder } } as BankLink }]
    expect(autoContext(ms).selfTokens).toEqual(['luis', 'gil'])
    expect(autoContext(ms, of('GARCIA LOPEZ, ANA')).selfTokens).toEqual(['ana', 'garcia'])
    expect(autoContext(ms, of('GIL PEREZ LUIS')).selfTokens).toEqual(['luis', 'gil'])
    // Lo que no es el nombre de una sola persona no dice quién eres.
    for (const holder of ['ANA GARCIA / LUIS GIL', 'Cuenta Online', '']) expect(autoContext(ms, of(holder)).selfTokens, holder).toEqual(['luis', 'gil'])
    expect(['GARCIA LOPEZ, ANA', 'ANA GARCIA / LUIS GIL'].map(isPersonName)).toEqual([true, true])
    expect(['Cuenta Online', 'Zurba Ana SL', 'ANA'].map(isPersonName)).toEqual([false, false, false])
  })

  it('si el banco dice que el otro lado eres tú, es un traspaso, escribas lo que escribas', () => {
    const ctx = autoContext([], [{ bank: { info: { holder: 'GARCIA LOPEZ, ANA' } } as BankLink }])
    const to = (peer: string, more: BankDetails = {}, concept = 'Transferencia viajes') => ({ concept, details: { peer: { name: peer }, ...more } })
    expect(classify({ ...to('Ana García López'), amount: -60 }, ctx)?.name).toBe('Traspasos entre mis cuentas')
    expect(isToMe(to('ANA GARCIA', { op: { code: 'ICDT' } }), ctx)).toBe(true)
    // Otra persona con tu nombre y tu primer apellido, y una sociedad.
    for (const name of ['Ana García Pérez', 'Luis García López', 'Ana García López SL', 'Zurba Viajes']) expect(isToMe(to(name), ctx), name).toBe(false)
    expect(classify({ ...to('Luis Gil Mora'), amount: -60 }, ctx)?.name).toBe('Viajes')
    // Hay bancos que ponen tu nombre en los dos lados de una compra, un recibo o una comisión.
    for (const more of [{ mcc: '5411' }, { card: '1234' }, { mandate: true as const }, { op: { code: 'CCRD' } }, { op: { code: 'ICDT', sub: 'CHRG' } }])
      expect(isToMe(to('Ana García López', more), ctx)).toBe(false)
    expect(isToMe(to('Ana García López', {}, 'COMISION MANTENIMIENTO'), ctx)).toBe(false)
    // Si el banco no dice de quién es la cuenta, con lo que se deduce de tus movimientos.
    expect(isToMe(to('Ana García López'), { ...autoContext([]), selfTokens: ['ana', 'garcia'] })).toBe(true)
    expect(isToMe(to('Ana García López'), autoContext([]))).toBe(false)
  })

  it('C&A no es una sociedad «S.C.A.»', () => {
    for (const c of ['C&A Madrid', 'Compra en C & A', 'COMPRA C&A MODAS']) expect(name(c, -20), c).toBe('Ropa y calzado')
    for (const c of ['Zurba Europe et Cie S.C.A', 'Zurba S.C.A. Pago']) expect(name(c, -20), c).toBeUndefined()
  })

  it('en una transferencia, lo que alguien escribe se lee como un Bizum', () => {
    expect(name('Compra teclado Transferencia', -45)).toBe('Tecnología')
    expect(name('Transferencia', -126)).toBeUndefined()
  })

  it('lo que te devuelve un comercio va con sus compras y resta: no es un ingreso', () => {
    expect(name('Www.Amazon* AB12 Luxembourg', -35)).toBe('Compras online')
    expect(name('Www.Amazon* AB12 Luxembourg', 35)).toBe('Compras online')
    expect(name('Codere Es Internet 0100', 50)).toBe('Apuestas y juego')
    const ctx = { ...autoContext([]), selfTokens: ['ana', 'garcia'] }
    // Con tu nombre delante también es la tienda quien devuelve, no un traspaso.
    expect(name('Ana Garcia Refund from Ikea', 40, ctx)).toBe('Hogar')
    expect(name('Devolucion De Zurbatienda', 40, ctx)).toBe('Devoluciones de compras')
    expect(name('Zurbatienda (Dcto. 2%)', 0.6)).toBe('Devoluciones de compras')
    // Un ingreso grande de una tienda puede ser quien te paga el sueldo.
    expect(name('Ikea Iberica', 1500)).toBeUndefined()
    expect(name('Devolucion Ikea Iberica', 1500)).toBe('Hogar')
  })

  it('Revolut: huchas, divisas, cripto e inversión son tu dinero cambiando de sitio', () => {
    for (const [concept, category] of [
      ['Off To Save 01/02', 'Traspasos entre mis cuentas'],
      ['Move to save día 12', 'Traspasos entre mis cuentas'],
      ['Payment from self', 'Traspasos entre mis cuentas'],
      ['To EUR', 'Traspasos entre mis cuentas'],
      ['Exchanged to EUR', 'Traspasos entre mis cuentas'],
      ['Exchanged to BTC', 'Ahorro e inversión'],
      ['To Robo portfolio', 'Ahorro e inversión'],
      ['From Robo portfolio', 'Ahorro e inversión'],
    ])
      for (const amount of [-20, 20]) expect(name(concept, amount), `${concept} ${amount}`).toBe(category)
  })

  it('de una misma marca, lo que es; y con una pasarela, el comercio que cobra', () => {
    expect(name('Uber Rides Amsterdam 000', -9)).toBe('Transporte')
    expect(name('Uber *one Membership', -5)).toBe('Suscripciones')
    expect(name('Klarna*zara Stockholm', -30)).toBe('Ropa y calzado')
    expect(name('Klarna*zurbatienda', -30)).toBe('Compras online')
    expect(name('Zurba Vapers', -12)).toBe('Tabaco y vapers')
  })

  it('Bizum: el concepto manda y, si no dice nada, va a Bizum', () => {
    expect(name('PAGO BIZUM - cena viernes', -25)).toBe('Restaurantes y bares')
    expect(name('PAGO BIZUM - taller coche', -120)).toBe('Coche y moto')
    expect(name('PAGO BIZUM - jeje', -10)).toBe('Bizum enviados')
    // Te pagan su parte de la cena: has gastado menos en restaurantes, no has ganado 25 €.
    expect(name('INGRESO BIZUM - cena', 25)).toBe('Restaurantes y bares')
    expect(name('INGRESO BIZUM - jeje', 25)).toBe('Bizum recibidos')
    // Vender algo tuyo sí es un ingreso.
    expect(name('INGRESO BIZUM - silla wallapop', 25)).toBe('Ventas de segunda mano')
    expect(classify({ concept: 'INGRESO BIZUM - jeje', amount: 25 })?.kind).toBe('expense')
  })

  it('sabe si es un pago entre personas y si dice algo', () => {
    for (const c of ['PAGO BIZUM - cena', 'Luis Gil cena To Luis G', 'Luis Gil cena From Luis G', 'Cena Payment from Luis Gil'])
      expect(isPersonal(c), c).toBe(true)
    for (const c of ['Mercadona', 'To Robo portfolio', 'Zurba Payment from Stripe', 'Ana Garcia Refund from Ikea']) expect(isPersonal(c), c).toBe(false)
    expect(['INGRESO BIZUM - Sin concepto', 'Ingreso Bizum - X', 'PAGO BIZUM - bizum'].map(isBlank)).toEqual([true, true, true])
    expect(['INGRESO BIZUM - cena', 'Bizum de Luis', 'Mercadona'].map(isBlank)).toEqual([false, false, false])
  })

  it('Bizum: entiende cómo escribe la gente', () => {
    for (const [concept, category] of [
      ['PAGO BIZUM - meriendaaa', 'Restaurantes y bares'],
      ['PAGO BIZUM - Bocatas', 'Restaurantes y bares'],
      ['PAGO BIZUM - ccumple Eva', 'Regalos'],
      ['PAGO BIZUM - Terapia mayo', 'Salud'],
      ['PAGO BIZUM - blablacar', 'Transporte'],
      ['PAGO BIZUM - teclado', 'Tecnología'],
      ['PAGO BIZUM - silla wallapop', 'Compras online'],
      ['PAGO BIZUM - LOTERIA navidad', 'Apuestas y juego'],
      ['PAGO BIZUM - feliz dia', 'Bizum enviados'],
      ['PAGO BIZUM - lo que te debia', 'Bizum enviados'],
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
    // Al revés, igual: de ti es un traspaso; de otro, te paga su parte.
    expect(name('Ahorro mes Payment from Ana Garcia', 70, ctx)).toBe('Traspasos entre mis cuentas')
    expect(name('Luis Gil cena From Luis G', 7, ctx)).toBe('Restaurantes y bares')
    expect(name('Luis Gil From Luis G', 7, ctx)).toBe('Bizum recibidos')
    // El apellido no es lo que dice el concepto.
    expect(name('Eva Reyes To Eva R', -7, ctx)).toBeUndefined()
    expect(isOwnMoney('Ana Garcia Lopez', ctx)).toBe(true)
    expect(isOwnMoney('Ana Garcia Refund from Ikea', ctx)).toBe(false)
    expect(isSomeoneElse('Luis Gil Mora', ctx)).toBe(true)
    expect(isSomeoneElse('Ana Garcia Lopez', ctx)).toBe(false)
  })

  it('reutiliza una categoría tuya más amplia en vez de crear otra', () => {
    const cats = [{ id: 'o', name: 'Ocio y fiesta', kind: 'expense' as const }]
    expect(findCategory(classify({ concept: 'PAGO BIZUM - cine', amount: -8 })!, cats)).toBe('o')
    expect(findCategory(classify({ concept: 'PAGO BIZUM - cena', amount: -8 })!, cats)).toBeUndefined()
    // Aunque lleve otra cosa delante.
    const health = [{ id: 's', name: 'Medicamentos, salud y farmacia', kind: 'expense' as const }]
    expect(findCategory(classify({ concept: 'Farmacia Zurba', amount: -8 })!, health)).toBe('s')
    // «Bizum recibidos» de antes de la 0.27, cuando era de ingresos: esa, no otra igual.
    const old = [{ id: 'b', name: 'Bizum recibidos', kind: 'income' as const }]
    expect(findCategory(classify({ concept: 'INGRESO BIZUM - jeje', amount: 8 })!, old)).toBe('b')
  })

  it('ingresos: Hacienda, intereses, ventas y quién te paga', () => {
    expect(name('Declaracion I.R.P.F. Ejercicio 2025', 500)).toBe('Devolución de Hacienda')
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
    // A quien le compras no te da trabajo: te devuelve.
    expect(autoContext([mv('Zurba Muebles S.L.', -90), mv('Zurba Muebles S.L.', 30)]).work.size).toBe(0)
    expect(autoContext([mv('Zurba Muebles S.L.', 30)]).work.size).toBe(1)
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
    expect(name('Gimnasio Zurba Ana Garcia', -60, ctx)).toBe('Deporte')
  })

  it('ni una hucha ni un familiar con tus apellidos se toman por tu nombre', () => {
    const ctx = autoContext([
      ...[1, 2, 3, 4, 5, 6].flatMap((i) => [mv(`Off To Save 0${i}/01`, -2), mv(`Off To Save 0${i}/01`, 2)]),
      ...[1, 2, 3, 4].map(() => mv('Luis Garcia Lopez', -50)),
      mv('Ana Garcia Lopez', -300),
      mv('Ana Garcia Lopez', -200),
      mv('Ana Garcia', 300),
    ])
    expect(ctx.selfTokens.sort()).toEqual(['ana', 'garcia'])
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
