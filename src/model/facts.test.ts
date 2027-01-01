import { describe, expect, it } from 'vitest'
import { accountFacts, alikeSum, alikeTitle, autoPhrase, countryName, mayBeOwn, movementFacts, originPhrase, payPhrase, payWay } from './facts'
import { AUTO_CATEGORIES } from './autocat'
import { MCC_TYPES, shopKey, shopType } from './mcc'
import type { BankDetails, BankLink } from './types'

const say = (concept: string, details?: BankDetails, amount = -10) => payWay({ concept, amount, details })
const nbsp = (s?: string) => s?.replace(/[\u00a0\u202f]/g, ' ')

describe('cómo se pagó', () => {
  it('por los códigos del banco y, si no los manda, por el texto', () => {
    expect(say('Trinco', { op: { code: 'CCRD', sub: 'POSD' } })).toBe('card')
    expect(say('Trinco', { op: { code: 'CCRD', sub: 'CWDL' } })).toBe('cash')
    expect(say('Zurba Luz', { op: { code: 'RDDT', sub: 'ESDD' } })).toBe('bill')
    expect(say('Ana López', { op: { code: 'ICDT', sub: 'ESCT' } })).toBe('transfer')
    expect(say('Mantenimiento', { op: { code: 'MDOP', sub: 'CHRG' } })).toBe('fee')
    expect(say('Trinco', { mcc: '5812' })).toBe('card')
    expect(say('Trinco', { mcc: '6011' })).toBe('cash')
    expect(say('Trinco', { mandate: true, reference: 'M1' })).toBe('bill')
    expect(say('Trinco', { card: '1234' })).toBe('card')
    expect(say('PAGO BIZUM - cena')).toBe('bizum')
    // Un Bizum va como transferencia en los códigos, pero es un Bizum.
    expect(say('Bizum a Ana', { op: { code: 'ICDT' } })).toBe('bizum')
    expect(payWay({ concept: 'Trinco', amount: -3, notes: 'COMPRA TARJ. 5402XXXXXXXX1234 TRINCO' })).toBe('card')
    expect(say('Reintegro cajero 24h')).toBe('cash')
    expect(say('Recibo Zurba Luz')).toBe('bill')
    expect(say('Trinco \\zurbalejos\\es2610012030')).toBe('card')
    expect(say('Trinco')).toBeUndefined()
  })

  it('con la tarjeta, o con lo que concreta el banco', () => {
    const phrase = (d: BankDetails, amount = -10) => payPhrase({ concept: 'Trinco', amount, details: d })
    expect(phrase({ op: { code: 'CCRD', sub: 'POSD' }, card: '1234' })).toBe('Tarjeta •••• 1234')
    expect(phrase({ op: { code: 'ICDT', sub: 'STDO' } })).toBe('Transferencia periódica')
    expect(phrase({ op: { code: 'RCDT', sub: 'SALA' } }, 2000)).toBe('Nómina')
    expect(phrase({ op: { code: 'RDDT', sub: 'ESDD' }, card: '1234' })).toBe('Recibo domiciliado')
    expect(phrase({})).toBeUndefined()
  })
})

describe('cuántos van como este', () => {
  it('en un sitio, con una cuenta o persona, o sin más', () => {
    const title = (concept: string, details?: BankDetails, by: 'account' | 'shop' = 'shop') =>
      alikeTitle({ concept, amount: -9, details }, { by, ids: ['a', 'b'] })
    expect(title('Zurba', { op: { code: 'CCRD' } })).toBe('2 veces en este sitio')
    expect(title('Zurba', { mcc: '5411' })).toBe('2 veces en este sitio')
    expect(title('Ana', { peer: { account: 'ES9020800000000000000100' } }, 'account')).toBe('2 veces con esta cuenta')
    expect(title('Cena', { op: { text: 'Bizum' } })).toBe('2 veces con esta persona')
    expect(title('Zurba Energía', { op: { code: 'RDDT' } })).toBe('2 movimientos como este')
    expect(title('Intereses de Hucha')).toBe('2 movimientos como este')
  })
  it('y suman; con dinero en los dos sentidos, cada uno por su lado', () => {
    const sum = (out: number, got: number) => alikeSum({ ids: ['a', 'b'], out, in: got }, (v) => `${v} €`)
    expect(sum(30, 0)).toBe('30 € en total · 15 € de media')
    expect(sum(0, 1800)).toBe('1800 € en total · 900 € de media')
    expect(sum(30, 10)).toBe('Han salido 30 € y han entrado 10 €')
  })
})

describe('¿puede ser una cuenta tuya?', () => {
  it('una transferencia sí; la nómina, lo que va a una empresa, una compra o lo que ya es un traspaso, no', () => {
    const own = (details: BankDetails, kind: 'expense' | 'income' | 'transfer' = 'expense', concept = 'Alquiler') =>
      mayBeOwn({ concept, amount: kind === 'income' ? 900 : -900, kind, details })
    const op = { code: 'ICDT' }
    expect(own({ op, peer: { name: 'Luis Gil' } })).toBe(true)
    expect(own({ op })).toBe(true)
    expect(own({ op, peer: { name: 'Zurba Alquileres SL' } })).toBe(false)
    expect(own({ op: { code: 'RCDT', sub: 'SALA' }, peer: { name: 'Zurba' } }, 'income')).toBe(false)
    expect(own({ op: { code: 'CCRD' } })).toBe(false)
    expect(own({ op }, 'transfer')).toBe(false)
  })
})

describe('la ficha de un movimiento', () => {
  const opts = { locale: 'es-ES', currency: 'EUR' }

  it('solo dice lo que se sabe, y sin repetir lo que ya está a la vista', () => {
    expect(movementFacts({ concept: 'Trinco', amount: -3, date: '2027-01-12' }, opts)).toEqual([])
    // El nombre ya es el título.
    expect(movementFacts({ concept: 'Ana López', amount: -3, date: '2027-01-12', details: { peer: { name: 'ANA LOPEZ' } } }, opts)).toEqual([])
  })

  it('de lo que más interesa a lo que solo sirve para reclamar', () => {
    const facts = movementFacts(
      {
        concept: 'Cena del viaje',
        amount: -20.1,
        date: '2027-01-12',
        bankText: 'CARD TRINCO LTD LONDON',
        notes: 'Con Eva',
        details: {
          peer: {
            name: 'Trinco Ltd',
            account: 'GB82WEST12345698765432',
            bank: 'MONZGB2L',
            place: 'London',
            country: 'GB',
            taxId: 'X1',
            contact: 'hola@example.com',
          },
          mcc: '5812',
          op: { code: 'CCRD', sub: 'POSD', text: 'Compra' },
          card: '1234',
          madeOn: '2027-01-10',
          valueOn: '2027-01-13',
          balance: 99.5,
          reference: 'REF-1',
          original: { amount: 16.8, currency: 'GBP', rate: 0.84 },
          note: 'Con la tarjeta nueva',
        },
      },
      opts,
    )
    expect(facts.map((f) => [f.label, nbsp(f.value)])).toEqual([
      ['A quién', 'Trinco Ltd'],
      ['Cómo', 'Tarjeta •••• 1234'],
      ['Tipo de comercio', 'Restaurante'],
      ['Dónde', 'London, Reino Unido'],
      ['En su moneda', '16,80 GBP · cambio 0,84'],
      ['Comprado el', '10 ene 2027'],
      ['A la cuenta', 'GB82 WEST 1234 5698 7654 32'],
      ['Su banco', 'Monzo'],
      ['Contacto', 'hola@example.com'],
      ['Tu nota en el banco', 'Con la tarjeta nueva'],
      ['Quedó en la cuenta', '99,50 €'],
      ['Fecha valor', '13 ene 2027'],
      ['Referencia', 'REF-1'],
      ['Identificación', 'X1'],
      ['Operación', 'Compra'],
      ['Texto del banco', 'CARD TRINCO LTD LONDON'],
    ])
    expect(facts.filter((f) => f.extra).map((f) => f.key)).toEqual(['value', 'reference', 'tax', 'op', 'text'])
    // Lo que se copia va limpio.
    expect(facts.find((f) => f.key === 'account')?.copy).toBe('GB82WEST12345698765432')
  })

  it('si entra dinero, de quién y desde dónde', () => {
    const facts = movementFacts(
      {
        concept: 'Nómina enero',
        amount: 1500,
        date: '2027-02-01',
        realDate: '2027-01-28',
        details: { peer: { name: 'Zurba SL', account: 'ES9121000418450200051332' }, valueOn: '2027-01-28' },
      },
      opts,
    )
    // La fecha valor es la del movimiento, aunque cuente para el mes siguiente: no aporta nada.
    expect(facts.map((f) => [f.label, f.value])).toEqual([
      ['De quién', 'Zurba SL'],
      ['Desde la cuenta', 'ES91 2100 0418 4502 0005 1332'],
      ['Su banco', 'CaixaBank'],
    ])
  })

  it('un país o una moneda raros no la rompen', () => {
    expect(countryName('GB')).toBe('Reino Unido')
    expect(countryName(undefined)).toBeUndefined()
    const facts = movementFacts({ concept: 'Trinco', amount: -3, date: '2027-01-12', details: { original: { amount: 3, currency: 'zz' } } }, opts)
    expect(facts[0].value).toBe('3 zz')
  })

  it('de dónde ha salido', () => {
    const createdAt = new Date(2027, 0, 3, 10).getTime()
    expect(originPhrase({ source: 'bank', createdAt })).toBe('Lo trajo el banco el 3 ene 2027')
    expect(originPhrase({ source: 'import', createdAt }, 'gastos.xlsx')).toBe('Importado de gastos.xlsx el 3 ene 2027')
    expect(originPhrase({ source: 'manual', createdAt })).toBe('Apuntado a mano el 3 ene 2027')
    expect(originPhrase({ source: 'manual', createdAt, auto: { type: 'fee', from: '2026-12-15' } })).toBe('Calculado por la app el 3 ene 2027')
    expect(originPhrase({ source: 'sample', createdAt })).toBe('De ejemplo')
  })

  it('de una cuenta conectada, lo que dice su banco', () => {
    const link = (p: Partial<BankLink>) => accountFacts({ currency: 'EUR', ...p } as BankLink, opts).map((f) => [f.label, nbsp(f.value)])
    expect(link({})).toEqual([])
    expect(
      link({
        iban: 'ES9121000418450200051332',
        info: {
          holder: 'GARCIA LOPEZ, ANA',
          product: 'Cuenta Clara',
          type: 'CACC',
          shared: true,
          limit: 600,
          bic: 'CAIXESBBXXX',
          also: ['DE89370400440532013000'],
        },
        balance: { amount: 10, booked: 12.5, date: '2027-01-12' },
      }),
    ).toEqual([
      ['IBAN', 'ES91 2100 0418 4502 0005 1332'],
      ['Otro IBAN', 'DE89 3704 0044 0532 0130 00'],
      ['BIC', 'CAIXESBBXXX'],
      ['Titular', 'GARCIA LOPEZ, ANA'],
      ['Producto', 'Cuenta Clara'],
      ['Tipo', 'Cuenta corriente'],
      ['De quién es', 'Compartida'],
      ['Crédito que admite', '600,00 €'],
      ['Saldo contabilizado', '12,50 €'],
    ])
    expect(link({ ibanMasked: 'ES91 •••• 1332', info: { holder: 'Cuenta del piso' } })).toEqual([
      ['IBAN', 'ES91 •••• 1332'],
      ['Nombre en el banco', 'Cuenta del piso'],
    ])
  })

  it('explica lo que ha calculado la app', () => {
    const money = (v: number) => `${v.toFixed(2)} €`
    expect(autoPhrase({ date: '2027-02-01', auto: { type: 'interest', from: '2027-01-01', rate: 2.5, tax: 19, gross: 10 } }, money)).toBe(
      'Un 2,5 % anual sobre lo que hubo cada día, del 1 ene al 31 ene 2027: 10.00 € menos el 19 % de retención.',
    )
    expect(autoPhrase({ date: '2027-01-01', auto: { type: 'fee', from: '2026-01-01' } }, money)).toBe('Comisión del 1 ene al 31 dic 2026.')
    expect(autoPhrase({ date: '2027-01-15', auto: { type: 'fee', from: '2026-12-15' } }, money)).toBe('Comisión del 15 dic 2026 al 14 ene 2027.')
    expect(autoPhrase({ date: '2027-01-01' }, money)).toBeUndefined()
  })
})

describe('tipo de comercio (MCC)', () => {
  it('dice qué vende y a qué categoría va, si está claro', () => {
    expect([shopType('5411'), shopKey('5411')]).toEqual(['Supermercado', 'supermarket'])
    expect([shopType('3102'), shopKey('3102')]).toEqual(['Aerolínea', 'travel'])
    expect([shopType('0001'), shopKey(undefined)]).toEqual([undefined, undefined])
  })

  it('ningún código está en dos sitios y todas las categorías existen', () => {
    const seen = new Map<number, string>()
    for (const [codes, label, key] of MCC_TYPES) {
      if (key) expect(AUTO_CATEGORIES, label).toHaveProperty(key)
      for (const part of codes.split(' ')) {
        const [from, to = from] = part.split('-').map(Number)
        expect(to, part).toBeGreaterThanOrEqual(from)
        for (let c = from; c <= to; c++) {
          expect(seen.get(c), `${c}: ${seen.get(c)} y ${label}`).toBeUndefined()
          seen.set(c, label)
        }
      }
    }
  })
})
