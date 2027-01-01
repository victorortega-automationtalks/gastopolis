import type { EbAccount, EbRequest, EbTransport, EbTransaction } from './enablebanking'

/**
 * Banco simulado: solo se usa al compilar con VITE_BANK_MOCK=1 (desarrollo y pruebas de punta a punta). Responde como
 * la API de Enable Banking con datos inventados y estables: dos cuentas, nómina, súper, recibos, un traspaso entre ellas y
 * otros a dos cuentas de ahorro que no están conectadas. Los IBAN son válidos, pero de cuentas que no existen (todo ceros).
 */

const BANKS = [
  { name: 'ABANCA', country: 'ES', maximum_consent_validity: 15_552_000 },
  { name: 'BBVA', country: 'ES', maximum_consent_validity: 15_552_000 },
  { name: 'Banco Santander', country: 'ES', maximum_consent_validity: 7_776_000 },
  { name: 'CaixaBank', country: 'ES', maximum_consent_validity: 7_776_000 },
  { name: 'Revolut', country: 'LT', maximum_consent_validity: 15_552_000 },
]

const ACCOUNTS: EbAccount[] = [
  {
    uid: 'acc-corriente',
    identification_hash: 'h-corriente',
    account_id: { iban: 'ES93 0182 0000 0000 0000 3456' },
    currency: 'EUR',
    name: 'ANA GARCIA LOPEZ',
    product: 'Cuenta Online',
    cash_account_type: 'CACC',
    psu_status: 'Account Holder',
    credit_limit: { amount: '300.00', currency: 'EUR' },
    account_servicer: { bic_fi: 'BBVAESMMXXX', name: 'BBVA' },
  },
  {
    uid: 'acc-revolut',
    identification_hash: 'h-revolut',
    account_id: { iban: 'LT69 3250 0000 0000 9012' },
    currency: 'EUR',
    name: 'Ana García López',
    product: 'Revolut',
    cash_account_type: 'CACC',
  },
]

const MONZO = 'GB46MONZ04000400000000'
const SAVINGS = 'ES9020800000000000000100'
const PAYROLL = 'ES3221000000000000000777'
const LANDLORD = 'ES5614650000000000000042'
const ME = 'Ana García López'

const iso = (d: Date) => d.toISOString().slice(0, 10)
const before = (date: string, days: number) => iso(new Date(Date.parse(date) - days * 86_400_000))

/** Una compra con tarjeta: qué vende, dónde y qué día se hizo (el apunte llega después). */
const card = (date: string, mcc: string, name: string, town: string, country = 'ES'): Partial<EbTransaction> => ({
  merchant_category_code: mcc,
  creditor: { name, postal_address: { town_name: town, country } },
  debtor_account_additional_identification: [{ identification: '5402XXXXXXXX1234', scheme_name: 'CPAN' }],
  bank_transaction_code: { code: 'CCRD', sub_code: 'POSD', description: 'Compra con tarjeta' },
  transaction_date: before(date, 2),
})
/** Un recibo domiciliado: quien cobra y su mandato, que es siempre el mismo. */
const bill = (name: string, mandate: string): Partial<EbTransaction> => ({
  creditor: { name },
  bank_transaction_code: { code: 'RDDT', sub_code: 'ESDD', description: 'Adeudo domiciliado' },
  reference_number: mandate,
  reference_number_schema: 'SDDM',
})
const transfer = (name: string, iban: string, sub = 'ESCT'): Partial<EbTransaction> => ({
  creditor: { name },
  creditor_account: { iban },
  bank_transaction_code: { code: 'ICDT', sub_code: sub },
})

function transactionsFor(uid: string, from: string, to: string): EbTransaction[] {
  const out: EbTransaction[] = []
  const end = new Date(`${to}T00:00:00Z`)
  for (let d = new Date(`${from}T00:00:00Z`); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.getUTCDate()
    const date = iso(d)
    const add = (ref: string, amount: number, text: string, dir: 'CRDT' | 'DBIT', more: Partial<EbTransaction> = {}) =>
      out.push({
        entry_reference: `${uid}-${date}-${ref}`,
        booking_date: date,
        transaction_amount: { amount: amount.toFixed(2), currency: 'EUR' },
        credit_debit_indicator: dir,
        status: 'BOOK',
        remittance_information: [text],
        ...more,
      })
    if (uid === 'acc-corriente') {
      if (day === 28)
        add('nom', 2150, 'TRANSFERENCIA RECIBIDA DE ACME SOLUCIONES SL NOMINA', 'CRDT', {
          debtor: { name: 'ACME SOLUCIONES SL', organisation_id: { identification: 'B00000000' } },
          debtor_account: { iban: PAYROLL },
          bank_transaction_code: { code: 'RCDT', sub_code: 'SALA' },
          balance_after_transaction: { amount: '3412.18', currency: 'EUR' },
        })
      if (day === 2) add('alq', 750, 'TRANSFERENCIA ALQUILER VIVIENDA', 'DBIT', transfer('Zurba Alquileres SL', LANDLORD, 'STDO'))
      if (day % 3 === 0)
        add('sup', 20 + ((day * 7) % 45), 'COMPRA TARJ. 5402XXXXXXXX1234 MERCADONA S.A.', 'DBIT', card(date, '5411', 'MERCADONA S.A.', 'VALENCIA'))
      if (day === 12) add('luz', 48.3, 'RECIBO IBERDROLA CLIENTES', 'DBIT', bill('IBERDROLA CLIENTES SAU', 'ES00000000000Z0042'))
      if (day === 15) add('rev', 200, 'TRANSFERENCIA A REVOLUT', 'DBIT', transfer(ME, 'LT693250000000009012'))
      if (day === 20) add('spo', 11.99, 'SPOTIFY', 'DBIT', card(date, '5815', 'Spotify AB', 'Stockholm', 'SE'))
      // Lo que se aparta cada mes en dos cuentas que no se pueden conectar.
      if (day === 3) add('b100', 150, 'TRANSFERENCIA A ANA GARCIA LOPEZ', 'DBIT', transfer(ME, SAVINGS))
      if (day === 5) add('mon', 60, 'TRANSFERENCIA A ANA GARCIA LOPEZ VIAJES', 'DBIT', transfer(ME, MONZO))
      // Un nombre que no dice nada: qué es lo dice el tipo de comercio.
      if (day === 17) add('ges', 27.4, 'COMPRA TARJ. 5402XXXXXXXX1234 INV GESTZURBA SL', 'DBIT', card(date, '5812', 'INV GESTZURBA SL', 'MADRID'))
      if (day === 24)
        add('lon', 20.1, 'COMPRA TARJ. 5402XXXXXXXX1234 TRINCO LTD LONDON', 'DBIT', {
          ...card(date, '5942', 'TRINCO LTD', 'London', 'GB'),
          exchange_rate: { unit_currency: 'GBP', exchange_rate: '0.8358', instructed_amount: { amount: '16.80', currency: 'GBP' } },
        })
      // Una compra que se devuelve unos días después: deben anularse, no contar como gasto e ingreso.
      if (day === 10) add('amz', 35.9, 'COMPRA TARJ. 5402XXXXXXXX1234 AMAZON EU SARL', 'DBIT')
      if (day === 14) add('dev', 35.9, 'DEVOLUCION TARJ. 5402XXXXXXXX1234 AMAZON EU SARL', 'CRDT')
    } else {
      if (day === 15) add('top', 200, 'TOP-UP FROM ES12 •••• 9012', 'CRDT')
      if (day % 5 === 1) add('caf', 3.2, 'CAFETERIA LA PLAZA', 'DBIT', { merchant_category_code: '5814' })
      if (day === 22) add('cin', 18, 'CINESA', 'DBIT', { merchant_category_code: '7832' })
    }
  }
  // Algo pendiente al final (no debe entrar hasta asentarse).
  out.push({
    entry_reference: `${uid}-pend`,
    booking_date: to,
    transaction_amount: { amount: '9.99', currency: 'EUR' },
    credit_debit_indicator: 'DBIT',
    status: 'PDNG',
    remittance_information: ['AMAZON'],
  })
  return out
}

export const mockTransport: EbTransport = async (req: EbRequest) => {
  await new Promise((r) => setTimeout(r, 250))
  const ok = (body: unknown) => ({ status: 200, body: JSON.stringify(body) })
  if (req.path === '/aspsps') return ok({ aspsps: BANKS.filter((b) => !req.query?.country || b.country === req.query.country) })
  if (req.path === '/auth') {
    // Una página https de verdad que redirige a la dirección de vuelta, como haría el banco al terminar.
    const b = req.body as { redirect_url: string; state: string }
    const back = `${b.redirect_url}?code=mock-code&state=${b.state}`
    return ok({ url: `https://httpbin.org/redirect-to?url=${encodeURIComponent(back)}`, authorization_id: 'auth-1' })
  }
  if (req.path === '/sessions' && req.method === 'POST') {
    const until = new Date(Date.now() + 180 * 86_400_000).toISOString()
    return ok({
      session_id: 'sess-1',
      aspsp: { name: 'BBVA', country: 'ES' },
      access: { valid_until: until },
      accounts: ACCOUNTS,
    })
  }
  const m = /^\/accounts\/([^/]+)\/(transactions|balances|details)$/.exec(req.path)
  if (m && m[2] === 'details') return ok(ACCOUNTS.find((a) => a.uid === decodeURIComponent(m[1])) ?? {})
  if (m && m[2] === 'transactions')
    return ok({
      transactions: transactionsFor(decodeURIComponent(m[1]), req.query?.date_from ?? '2026-01-01', req.query?.date_to ?? iso(new Date())),
      continuation_key: null,
    })
  if (m)
    return ok({
      balances: [
        { balance_type: 'ITAV', balance_amount: { amount: m[1] === 'acc-corriente' ? '3184.27' : '412.60', currency: 'EUR' }, reference_date: iso(new Date()) },
        ...(m[1] === 'acc-corriente'
          ? [{ balance_type: 'ITBD', balance_amount: { amount: '3194.26', currency: 'EUR' }, reference_date: iso(new Date()) }]
          : []),
      ],
    })
  return { status: 404, body: '{"message":"not found"}' }
}

/** La «vuelta del banco» llega sola al cabo de un momento. */
export async function mockCallback(state: string): Promise<string> {
  await new Promise((r) => setTimeout(r, 1200))
  return `/callback?code=mock-code&state=${state}`
}
