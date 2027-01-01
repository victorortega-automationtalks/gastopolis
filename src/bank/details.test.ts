import { describe, expect, it } from 'vitest'
import { accountInfo, detailsOf } from './details'
import type { EbTransaction } from './enablebanking'

// IBAN de ejemplo (los del registro de SWIFT): no son de nadie.
const MINE = 'ES9121000418450200051332'
const THEIRS = 'GB82WEST12345698765432'

const tx = (p: Partial<EbTransaction>): EbTransaction => ({
  transaction_amount: { amount: '20.00', currency: 'EUR' },
  credit_debit_indicator: 'DBIT',
  booking_date: '2027-01-12',
  ...p,
})
const of = (p: Partial<EbTransaction>, raw = 'Pago', mine: string[] = []) => detailsOf(tx(p), { date: '2027-01-12', concept: raw, raw }, mine)

describe('lo que cuenta el banco de un movimiento', () => {
  it('sin nada que añadir, nada', () => {
    expect(of({})).toBeUndefined()
    expect(of({ value_date: '2027-01-12', transaction_date: '2027-01-12', merchant_category_code: '0000', creditor: {} })).toBeUndefined()
  })

  it('una transferencia: a quién, su cuenta, su banco y la referencia', () => {
    const d = of({
      creditor: {
        name: '  Ana   López ',
        postal_address: { street_name: 'CALLE MAYOR', building_number: '3', post_code: '10001', town_name: 'ZURBALEJOS', country: 'es' },
        organisation_id: { identification: 'B00000000', scheme_name: 'TXID' },
        contact_details: { phone_number: '600 000 000', email_address: 'hola@example.com' },
      },
      debtor: { name: 'Yo' },
      creditor_account: { iban: 'GB82 WEST 1234 5698 7654 32' },
      debtor_account: { iban: MINE },
      creditor_agent: { bic_fi: 'MONZGB2L' },
      bank_transaction_code: { code: 'ICDT', sub_code: 'ESCT', description: 'Transferencia SEPA' },
      reference_number: 'REF-1',
      value_date: '2027-01-13',
      balance_after_transaction: { amount: '812.40', currency: 'EUR' },
    })
    expect(d).toEqual({
      peer: {
        name: 'Ana López',
        account: THEIRS,
        bank: 'MONZGB2L',
        place: 'Calle Mayor 3, 10001 Zurbalejos',
        country: 'ES',
        taxId: 'B00000000',
        contact: '600 000 000 · hola@example.com',
      },
      op: { code: 'ICDT', sub: 'ESCT', text: 'Transferencia SEPA' },
      valueOn: '2027-01-13',
      balance: 812.4,
      reference: 'REF-1',
    })
  })

  it('si entra dinero, el otro lado es quien paga', () => {
    const d = of({ credit_debit_indicator: 'CRDT', creditor: { name: 'Yo' }, debtor: { name: 'Luis Pérez' }, debtor_account: { iban: THEIRS } })
    expect(d).toEqual({ peer: { name: 'Luis Pérez', account: THEIRS } })
  })

  it('una compra: qué vende, dónde, con qué tarjeta, cuándo y en qué moneda', () => {
    const d = of({
      creditor: { name: 'Trinco Ltd', postal_address: { address_line: ['LONDON'], country: 'GB' } },
      merchant_category_code: '5812',
      transaction_date: '2027-01-10',
      debtor_account_additional_identification: [{ identification: '5402XXXXXXXX1234', scheme_name: 'CPAN' }],
      exchange_rate: { unit_currency: 'GBP', exchange_rate: '0.84', instructed_amount: { amount: '16.80', currency: 'GBP' } },
      note: 'Cena del viaje',
    })
    expect(d).toEqual({
      peer: { name: 'Trinco Ltd', place: 'London', country: 'GB' },
      mcc: '5812',
      card: '1234',
      madeOn: '2027-01-10',
      original: { amount: 16.8, currency: 'GBP', rate: 0.84 },
      note: 'Cena del viaje',
    })
    // El número de una tarjeta no es una cuenta, y su final también puede venir en el texto.
    expect(of({ creditor_account: { other: { identification: '5402XXXXXXXX1234', scheme_name: 'CPAN' } } })).toEqual({ card: '1234' })
    expect(of({}, 'COMPRA TARJ. 5402XXXXXXXX1234 TRINCO')).toEqual({ card: '1234' })
    // Un solo objeto donde la documentación dice lista, y el mismo euro: no es otra moneda.
    expect(of({ debtor_account_additional_identification: { identification: '****9876', scheme_name: 'CPAN' } })).toEqual({ card: '9876' })
    expect(of({ exchange_rate: { instructed_amount: { amount: '20.00', currency: 'EUR' } } })).toBeUndefined()
  })

  it('un recibo lleva siempre el mismo mandato', () => {
    expect(of({ reference_number: 'M-77', reference_number_schema: 'SDDM' })).toEqual({ reference: 'M-77', mandate: true })
  })

  it('tu cuenta nunca es la del otro lado, aunque el banco la repita', () => {
    expect(of({ creditor_account: { iban: MINE }, debtor_account: { iban: MINE } })).toBeUndefined()
    expect(of({ creditor_account: { iban: MINE } }, 'Pago', [MINE])).toBeUndefined()
    expect(of({ creditor_account: { iban: MINE }, debtor_account: { iban: MINE } }, `A ${THEIRS}`)).toEqual({ peer: { account: THEIRS } })
    expect(of({}, `De ${MINE} a ${THEIRS}`, [MINE])).toEqual({ peer: { account: THEIRS } })
  })

  it('una cuenta española sin IBAN se guarda como IBAN; otro número, tal cual', () => {
    expect(of({ creditor_account: { other: { identification: '2100 0418 45 0200051332', scheme_name: 'BBAN' } } })?.peer?.account).toBe(MINE)
    expect(of({ creditor_account: { other: { identification: 'ACC-12345678' } } })?.peer?.account).toBe('ACC12345678')
  })

  it('no repite lo que ya dice el concepto ni se cree un saldo a cero', () => {
    expect(of({ bank_transaction_code: { description: 'PAGO' }, note: 'pago', balance_after_transaction: { amount: '0', currency: 'EUR' } })).toBeUndefined()
  })
})

describe('lo que cuenta de una cuenta', () => {
  it('su IBAN y los demás que tenga, el titular, el tipo y el límite', () => {
    expect(
      accountInfo({
        uid: 'u',
        account_id: { iban: 'ES91 2100 0418 4502 0005 1332' },
        all_account_ids: [
          { identification: MINE, scheme_name: 'IBAN' },
          { identification: THEIRS, scheme_name: 'IBAN' },
          { identification: '5402XXXXXXXX1234', scheme_name: 'CPAN' },
        ],
        account_servicer: { bic_fi: 'CAIXESBBXXX' },
        name: 'ANA LÓPEZ',
        product: 'Cuenta Uno',
        cash_account_type: 'CACC',
        psu_status: 'Joint account holder',
        credit_limit: { amount: '300', currency: 'EUR' },
      }),
    ).toEqual({
      iban: MINE,
      also: [THEIRS],
      holder: 'ANA LÓPEZ',
      product: 'Cuenta Uno',
      type: 'CACC',
      shared: true,
      limit: 300,
      bic: 'CAIXESBBXXX',
    })
    expect(accountInfo({ uid: 'u', all_account_ids: [{ identification: THEIRS, scheme_name: 'IBAN' }], psu_status: 'Account holder' })).toEqual({
      iban: THEIRS,
    })
    expect(accountInfo({ uid: 'u' })).toEqual({})
  })
})
