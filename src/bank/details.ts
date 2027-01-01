import { normalizeKey } from '../lib/text'
import { realCurrency } from '../model/accounts'
import { cleanAccount, ibanIn, ibanOfCcc, sameAccount } from '../model/iban'
import type { AccountInfo, BankDetails, ISODate } from '../model/types'
import type { EbAccount, EbAccountRef, EbId, EbParty, EbTransaction } from './enablebanking'

/**
 * Todo lo que Enable Banking cuenta de un movimiento o de una cuenta, en la forma en que lo guarda la app. Cada banco rellena
 * unos campos y otros no: aquí solo queda lo que viene y dice algo que no se sabía ya.
 */

const text = (s?: string | null) => s?.replace(/\s+/g, ' ').trim() || undefined
const list = <T>(x?: T | T[] | null): T[] => (Array.isArray(x) ? x : x ? [x] : [])
const day = (s?: string | null): ISODate | undefined => (/^\d{4}-\d{2}-\d{2}/.test(s ?? '') ? s!.slice(0, 10) : undefined)
const number = (s?: string | null) => (s && Number.isFinite(Number(s)) ? Number(s) : undefined)
/** Sin las claves vacías; nada si no queda ninguna. */
function tidy<T extends object>(o: T): T | undefined {
  const entries = Object.entries(o).filter(([, v]) => v !== undefined)
  return entries.length ? (Object.fromEntries(entries) as T) : undefined
}

/** El identificador de una cuenta, limpio. Un número de tarjeta no lo es. */
function accountFrom(ref: EbAccountRef | null | undefined, more: EbId[]): string | undefined {
  const ids = [{ identification: ref?.iban, scheme_name: 'IBAN' }, ...list(ref?.other), ...more]
  for (const scheme of ['IBAN', 'MIBN', 'BBAN', ''])
    for (const { identification, scheme_name } of ids) {
      if (!identification || scheme_name === 'CPAN' || (scheme && scheme_name !== scheme)) continue
      const id = cleanAccount(identification)
      if (id.length >= 6) return ibanOfCcc(id) ?? id
    }
  return undefined
}

/** «5402XXXXXXXX1234» → «1234», venga en su campo o escrito en el concepto. */
function cardIn(s: string): string | undefined {
  return /(?:^|[^a-z0-9])\d{0,6}[x*•]{4,}(\d{4})(?!\d)/i.exec(s)?.[1]
}
function cardFrom(ids: EbId[], raw: string): string | undefined {
  const id = ids.find((x) => x.scheme_name === 'CPAN' && /\d{4}$/.test(x.identification ?? ''))
  return id?.identification!.slice(-4) ?? cardIn(raw)
}

/** La dirección, entera si viene en su sitio; si no, lo que haya puesto el banco. Sin gritar. */
function placeOf(p?: EbParty | null): string | undefined {
  const a = p?.postal_address
  if (!a) return undefined
  const street = [text(a.street_name), text(a.building_number)].filter(Boolean).join(' ')
  const town = [text(a.post_code), text(a.town_name)].filter(Boolean).join(' ')
  const s = [street, town].filter(Boolean).join(', ') || list(a.address_line).map(text).filter(Boolean).join(', ') || text(a.country_sub_division)
  return s && s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s,.\-/(])(\p{L})/gu, (_, x: string, y: string) => x + y.toUpperCase()) : s
}

/**
 * Lo que añade el banco a un movimiento. `known` es lo que ya se guarda por su cuenta (fecha, concepto y texto original);
 * `mine`, tus cuentas conectadas, para no confundir la tuya con la del otro lado.
 */
export function detailsOf(tx: EbTransaction, known: { date: ISODate; concept: string; raw: string }, mine: string[] = []): BankDetails | undefined {
  const out = tx.credit_debit_indicator === 'DBIT'
  const party = out ? tx.creditor : tx.debtor
  const agent = out ? tx.creditor_agent : tx.debtor_agent
  const theirs = list(out ? tx.creditor_account_additional_identification : tx.debtor_account_additional_identification)
  const ours = list(out ? tx.debtor_account_additional_identification : tx.creditor_account_additional_identification)
  const ownRef = out ? tx.debtor_account : tx.creditor_account
  const theirRef = out ? tx.creditor_account : tx.debtor_account
  const own = [...mine, ...[ownRef?.iban, ownRef?.other?.identification].filter((x): x is string => !!x)]
  const peerAccount = accountFrom(theirRef, theirs)
  // Algunos bancos ponen la tuya en los dos lados.
  const account = peerAccount && !own.some((x) => sameAccount(x, peerAccount)) ? peerAccount : ibanIn(known.raw, own.map(cleanAccount))
  const country = text(party?.postal_address?.country)
  const contact = [text(party?.contact_details?.phone_number), text(party?.contact_details?.email_address)].filter(Boolean).join(' · ')

  const code = tx.bank_transaction_code
  const op = text(code?.description)
  const madeOn = day(tx.transaction_date)
  const valueOn = day(tx.value_date)
  const rate = tx.exchange_rate
  const paid = rate?.instructed_amount
  const currency = realCurrency(paid?.currency)
  const foreign = currency && currency !== tx.transaction_amount.currency
  const note = text(tx.note)
  const said = normalizeKey(known.raw)
  const mcc = text(tx.merchant_category_code)
  const reference = text(tx.reference_number)

  return tidy<BankDetails>({
    peer: tidy({
      name: text(party?.name),
      account,
      bank: text(agent?.name) ?? text(agent?.bic_fi),
      place: placeOf(party),
      country: /^[A-Z]{2}$/i.test(country ?? '') ? country!.toUpperCase() : undefined,
      taxId: text(party?.organisation_id?.identification),
      contact: contact || undefined,
    }),
    mcc: /^(?!0000)\d{4}$/.test(mcc ?? '') ? mcc : undefined,
    op: tidy({ code: text(code?.code), sub: text(code?.sub_code), text: op && normalizeKey(op) !== normalizeKey(known.concept) ? op : undefined }),
    card: cardFrom([...ours, ...list(ownRef?.other), ...theirs, ...list(theirRef?.other)], known.raw),
    madeOn: madeOn !== known.date ? madeOn : undefined,
    valueOn: valueOn !== known.date && valueOn !== madeOn ? valueOn : undefined,
    // Un cero aquí suele querer decir que no lo sabe.
    balance: number(tx.balance_after_transaction?.amount) || undefined,
    reference,
    mandate: reference && tx.reference_number_schema === 'SDDM' ? true : undefined,
    original: foreign ? tidy({ amount: number(paid?.amount) && Math.abs(number(paid?.amount)!), currency, rate: number(rate?.exchange_rate) }) : undefined,
    note: note && !said.includes(normalizeKey(note)) ? note : undefined,
  })
}

/** Lo que cuenta el banco de una cuenta tuya. */
export function accountInfo(a: EbAccount): AccountInfo & { iban?: string } {
  const others = list(a.all_account_ids).flatMap((x) => (x.scheme_name === 'IBAN' && x.identification ? [x.identification] : []))
  const [iban, ...also] = new Set([a.account_id?.iban, ...others].flatMap((x) => (x ? [cleanAccount(x)] : [])))
  const limit = number(a.credit_limit?.amount)
  return {
    ...tidy({
      iban,
      also: also.length ? also : undefined,
      holder: text(a.name),
      product: text(a.product) ?? text(a.details),
      type: text(a.cash_account_type),
      shared: a.psu_status && !/^(account )?holder$/i.test(a.psu_status) ? true : undefined,
      limit: limit || undefined,
      bic: text(a.account_servicer?.bic_fi),
    }),
  }
}
