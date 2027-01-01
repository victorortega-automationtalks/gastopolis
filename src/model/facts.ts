import { normalizeKey } from '../lib/text'
import type { Alike } from './alike'
import { isCompany, isPersonal, isPersonName, words } from './autocat'
import { bankTextOf, displayName, isCardPurchase } from './concept'
import { fmtDate, fmtMoney } from './format'
import { bankOf, showAccount } from './iban'
import { shopType } from './mcc'
import { isoOf, shiftDays } from './period'
import type { BankLink, Movement } from './types'

/**
 * Lo que se sabe de un movimiento, dicho con palabras: cómo se pagó, a quién, dónde, con qué tarjeta, en qué moneda… Solo lo
 * que hay: un dato que el banco no da no sale como vacío.
 */

export type PayWay = 'card' | 'bizum' | 'transfer' | 'bill' | 'cash' | 'fee'

export const PAY_WAYS: Record<PayWay, string> = {
  card: 'Tarjeta',
  bizum: 'Bizum',
  transfer: 'Transferencia',
  bill: 'Recibo domiciliado',
  cash: 'Cajero',
  fee: 'Cargo del banco',
}

/** Códigos ISO 20022: el subtipo concreta más que la familia. */
const BY_SUB: Record<string, PayWay> = {
  CWDL: 'cash',
  XBCW: 'cash',
  CDPT: 'cash',
  POSD: 'card',
  POSC: 'card',
  XBCP: 'card',
  SMRT: 'card',
  CHRG: 'fee',
  FEES: 'fee',
  COMM: 'fee',
  COME: 'fee',
  COMI: 'fee',
  COMT: 'fee',
}
const BY_FAMILY: Record<string, PayWay> = {
  CCRD: 'card',
  MCRD: 'card',
  RDDT: 'bill',
  IDDT: 'bill',
  ICDT: 'transfer',
  RCDT: 'transfer',
  IRCT: 'transfer',
  RRCT: 'transfer',
}
/** Lo que pone el banco en el texto, cuando no manda códigos (o en lo que ya tenías guardado). */
const SAID: [PayWay, RegExp][] = [
  ['bizum', / bizum /],
  ['cash', / (?:cajeros?|reintegro|(?:retirada|disposicion|ingreso)(?: de)? efectivo|cash (?:withdrawal|at)|atm) /],
  [
    'card',
    / (?:(?:compra|pago|operacion|dev(?:olucion)?)(?: con)?(?: en)? (?:tarj|tarjeta|tj|movil|contactless|tpv)|card (?:transaction|payment)|compra internet) /,
  ],
  ['bill', / (?:recibo|recib|adeudo|domiciliacion|domiciliado|direct debit) /],
  ['fee', / (?:comision|comisiones|liquidacion(?: de)? intereses) /],
  ['transfer', / (?:transferencias?|transf|trf|traspasos?|transfer|sepa|(?:to|from) [a-zñ]+ [a-zñ]+) /],
]

type Known = Pick<Movement, 'concept' | 'amount' | 'notes' | 'bankText' | 'details'>

/** Cómo se movió ese dinero, por los códigos del banco o por lo que pone el texto. */
export function payWay(m: Known): PayWay | undefined {
  const d = m.details
  const said = words([bankTextOf(m), m.concept, d?.text, d?.op?.text].filter(Boolean).join(' '))
  if (/ bizum /.test(said)) return 'bizum'
  const coded = BY_SUB[d?.op?.sub ?? ''] ?? BY_FAMILY[d?.op?.code ?? '']
  if (coded) return coded
  if (d?.mcc) return d.mcc === '6010' || d.mcc === '6011' ? 'cash' : 'card'
  if (d?.mandate) return 'bill'
  const way = SAID.find(([, re]) => re.test(said))?.[0]
  return way ?? (d?.card || isCardPurchase(m.concept) ? 'card' : undefined)
}

/** Qué operación es, cuando los códigos dicen algo más que la forma de pago. */
const OPERATION: Record<string, string> = {
  SALA: 'Nómina',
  INTR: 'Intereses',
  STDO: 'Transferencia periódica',
  TAXE: 'Impuestos',
  RIMB: 'Reembolso',
  CDPT: 'Ingreso de efectivo',
  UPDD: 'Recibo devuelto',
  URDD: 'Recibo devuelto',
}

/** «Tarjeta •••• 1234», «Transferencia periódica», «Recibo domiciliado». */
export function payPhrase(m: Known): string | undefined {
  const way = payWay(m)
  const base = OPERATION[m.details?.op?.sub ?? ''] ?? (way && PAY_WAYS[way]) ?? (m.details?.card && PAY_WAYS.card)
  return base && m.details?.card && (way === 'card' || way === 'cash') ? `${base} •••• ${m.details.card}` : base
}

let regions: Intl.DisplayNames | undefined
/** «GB» → «Reino Unido». */
export function countryName(code?: string): string | undefined {
  if (!code) return undefined
  try {
    return (regions ??= new Intl.DisplayNames(['es'], { type: 'region' })).of(code)
  } catch {
    return code
  }
}

export interface Fact {
  key: string
  label: string
  value: string
  /** Lo que se copia al pulsar, si sirve para algo fuera (un IBAN, una referencia). */
  copy?: string
  /** Va plegado: solo hace falta para reclamar o cuadrar. */
  extra?: boolean
}

export interface FactOptions {
  locale: string
  /** La moneda de la cuenta. */
  currency: string
}

/** Todo lo que hay de un movimiento que no esté ya a la vista (nombre, importe, fecha, categoría y cuenta), en orden de interés. */
export function movementFacts(m: Known & Pick<Movement, 'date' | 'realDate'> & Partial<Pick<Movement, 'kind'>>, { locale, currency }: FactOptions): Fact[] {
  const d = m.details ?? {}
  const p = d.peer ?? {}
  const out = m.amount < 0
  const facts: Fact[] = []
  const add = (key: string, label: string, value?: string | false, more: Partial<Fact> = {}) => value && facts.push({ key, label, value, ...more })
  const title = normalizeKey(displayName(m.concept))
  const money = (v: number, c: string) => {
    try {
      return fmtMoney(v, { locale, currency: c })
    } catch {
      return `${v} ${c}`
    }
  }
  const booked = m.realDate ?? m.date

  add('who', out ? 'A quién' : 'De quién', p.name && normalizeKey(p.name) !== title && p.name)
  // De un traspaso que no ha traído un banco, decir que es una transferencia no dice nada.
  add('how', 'Cómo', !(m.kind === 'transfer' && !m.details && payWay(m) === 'transfer') && payPhrase(m))
  add('shop', 'Tipo de comercio', shopType(d.mcc))
  const country = p.country && p.country !== 'ES' ? countryName(p.country) : undefined
  add('place', 'Dónde', [p.place, country].filter(Boolean).join(', '))
  const o = d.original
  const rate = o?.rate && o.currency ? `cambio ${o.rate.toLocaleString(locale, { maximumFractionDigits: 4 })}` : ''
  add('original', 'En su moneda', o && [o.amount && o.currency && money(o.amount, o.currency), rate].filter(Boolean).join(' · '))
  add('made', out && payWay(m) === 'card' ? 'Comprado el' : 'Hecho el', d.madeOn && fmtDate(d.madeOn))
  add('account', out ? 'A la cuenta' : 'Desde la cuenta', p.account && showAccount(p.account), { copy: p.account })
  add('bank', 'Su banco', bankOf(p.account, p.bank) ?? p.bank)
  add('contact', 'Contacto', p.contact, { copy: p.contact })
  add('note', 'Tu nota en el banco', d.note)
  add('balance', 'Quedó en la cuenta', d.balance !== undefined && money(d.balance, currency))

  add('value', 'Fecha valor', d.valueOn && d.valueOn !== booked && fmtDate(d.valueOn), { extra: true })
  add('reference', d.mandate ? 'Mandato del recibo' : 'Referencia', d.reference, { copy: d.reference, extra: true })
  add('tax', 'Identificación', p.taxId, { copy: p.taxId, extra: true })
  add('op', 'Operación', d.op?.text, { extra: true })
  const raw = bankTextOf(m) ?? d.text
  add('text', 'Texto del banco', raw && raw !== m.concept && raw, { copy: raw, extra: true })
  return facts
}

/** Tipos de cuenta (ISO 20022) que pueden llegar por PSD2. */
const ACCOUNT_TYPE: Record<string, string> = { CACC: 'Cuenta corriente', SVGS: 'Cuenta de ahorro', CARD: 'Tarjeta', LOAN: 'Préstamo', CASH: 'Efectivo' }

/** Lo que cuenta el banco de una cuenta conectada. Solo lo que dice. */
export function accountFacts(bank: BankLink, { locale, currency }: FactOptions): Fact[] {
  const i = bank.info ?? {}
  const facts: Fact[] = []
  const add = (key: string, label: string, value?: string | false, more: Partial<Fact> = {}) => value && facts.push({ key, label, value, ...more })
  const money = (v: number) => fmtMoney(v, { locale, currency })
  add('iban', 'IBAN', bank.iban ? showAccount(bank.iban) : bank.ibanMasked, { copy: bank.iban })
  for (const iban of i.also ?? []) add(`also:${iban}`, 'Otro IBAN', showAccount(iban), { copy: iban })
  add('bic', 'BIC', i.bic, { copy: i.bic })
  // Hay bancos que mandan aquí el nombre que les has puesto tú, no el del titular.
  add('holder', i.holder && isPersonName(i.holder) ? 'Titular' : 'Nombre en el banco', i.holder)
  add('product', 'Producto', i.product)
  add('type', 'Tipo', ACCOUNT_TYPE[i.type ?? ''])
  add('shared', 'De quién es', i.shared && 'Compartida')
  add('limit', 'Crédito que admite', !!i.limit && money(i.limit))
  add('booked', 'Saldo contabilizado', bank.balance?.booked !== undefined && money(bank.balance.booked))
  return facts
}

/** «3 % anual sobre lo que hubo cada día, del 1 al 31 ene 2027: 12,34 € menos el 19 % de retención». */
export function autoPhrase(m: Pick<Movement, 'auto' | 'date'>, money: (v: number) => string, locale = 'es-ES'): string | undefined {
  const a = m.auto
  if (!a) return undefined
  const until = shiftDays(m.date, 1)
  const span = `del ${fmtDate(a.from, a.from.slice(0, 4) !== until.slice(0, 4))} al ${fmtDate(until)}`
  if (a.type === 'fee') return `Comisión ${span}.`
  const rate = `${(a.rate ?? 0).toLocaleString(locale, { maximumFractionDigits: 3 })} %`
  const tax = a.tax && a.gross ? `: ${money(a.gross)} menos el ${a.tax} % de retención` : ''
  return `Un ${rate} anual sobre lo que hubo cada día, ${span}${tax}.`
}

const ORIGIN = { bank: 'Lo trajo el banco', manual: 'Apuntado a mano', import: 'Importado', sample: 'De ejemplo' } as const

/** De dónde ha salido: «Lo trajo el banco el 3 ene 2027», «Importado de gastos.xlsx el 1 dic 2026». */
export function originPhrase(m: Pick<Movement, 'source' | 'createdAt' | 'auto'>, file?: string): string {
  const what = m.auto ? 'Calculado por la app' : file ? `${ORIGIN[m.source]} de ${file}` : ORIGIN[m.source]
  return m.createdAt && m.source !== 'sample' ? `${what} el ${fmtDate(isoOf(new Date(m.createdAt)))}` : what
}

/** ¿Puede ser dinero tuyo que cambia de sitio? Una transferencia que no es la nómina ni va a una empresa. */
export const mayBeOwn = (m: Known & Pick<Movement, 'kind'>) =>
  m.kind !== 'transfer' && payWay(m) === 'transfer' && m.details?.op?.sub !== 'SALA' && !isCompany(m.details?.peer?.name ?? m.concept)

/** Cuántos van como este: «41 veces en este sitio», «4 veces con esta cuenta», «2 movimientos como este» (unos intereses, un recibo). */
export function alikeTitle(m: Known, { by, ids }: Pick<Alike, 'by' | 'ids'>): string {
  const way = payWay(m)
  if (by === 'account') return `${ids.length} veces con esta cuenta`
  if (isPersonal(m.concept) || way === 'bizum') return `${ids.length} veces con esta persona`
  return way === 'card' || m.details?.mcc ? `${ids.length} veces en este sitio` : `${ids.length} movimientos como este`
}

/** Cuánto suman. Si van en los dos sentidos (compras y devoluciones, lo que va y vuelve), cada uno por su lado: la media no diría nada. */
export function alikeSum({ ids, out, in: got }: Pick<Alike, 'ids' | 'out' | 'in'>, money: (v: number) => string): string {
  if (out && got) return `Han salido ${money(out)} y han entrado ${money(got)}`
  return `${money(out + got)} en total · ${money((out + got) / ids.length)} de media`
}
