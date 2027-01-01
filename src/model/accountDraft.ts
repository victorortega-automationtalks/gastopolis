import { parseAmount } from '../import/values'
import { normalizeKey } from '../lib/text'
import { movedIn } from './accounts'
import { cleanAccount, ibanOfCcc, isIban, sameAccount } from './iban'
import { shiftDays } from './period'
import type { Account, AccountKind, Every, ISODate } from './types'
import { ownWords } from './virtual'
import { forecast, nextMonth, startOn, type Forecast, type YieldMovement } from './yield'

/** Lo que se escribe al crear o cambiar una cuenta, tal cual, y cómo pasa a guardarse. */
export interface AccountDraft {
  name: string
  kind: AccountKind
  icon?: string
  color: string
  /** Vacío: no se sabe cuánto hay. */
  balance: string
  saving: boolean
  /** Con qué se reconocen sus traspasos. */
  ibans: string[]
  words: string[]
  /** Los que son suyos aunque no digan nada con que reconocerlos. */
  links: string[]
  earns: boolean
  rate: string
  tax: number
  earnEvery: Every
  earnOn: ISODate
  pays: boolean
  fee: string
  payEvery: Every
  payOn: ISODate
}

/** Lo que retiene Hacienda de los intereses en España (hasta 6.000 € al año). Un banco de fuera no retiene nada. */
export const SPANISH_TAX = 19

const asText = (n: number | null | undefined) => (n == null ? '' : String(n).replace('.', ','))

export function draftOf(a: Account | undefined, balance: number | null, color: string, today: ISODate): AccountDraft {
  const first = nextMonth(today)
  return {
    name: a?.name ?? '',
    kind: a?.kind ?? 'other',
    icon: a?.icon,
    color: a?.color ?? color,
    balance: asText(balance),
    // Las de antes de la 0.29 no lo dicen: se quedan como estaban.
    saving: a ? !!a.saving : true,
    ibans: a?.match?.ibans ?? [],
    words: a?.match?.words ?? [],
    links: [],
    earns: !!a?.interest,
    rate: asText(a?.interest?.rate),
    tax: a?.interest?.tax ?? SPANISH_TAX,
    earnEvery: a?.interest?.every ?? 'month',
    earnOn: a?.interest?.next ?? first,
    pays: !!a?.fee,
    fee: asText(a?.fee?.amount),
    payEvery: a?.fee?.every ?? 'month',
    payOn: a?.fee?.next ?? first,
  }
}

/** Un porcentaje, con tres decimales como mucho: «2,5», «2.375 %». */
function parseRate(s: string): number | null {
  const n = Number(s.replace('%', '').replace(',', '.').trim() || NaN)
  return n > 0 && n <= 100 ? Math.round(n * 1000) / 1000 : null
}

export type AccountFields = Pick<Account, 'name' | 'kind' | 'icon' | 'color' | 'saving' | 'match' | 'interest' | 'fee'>

/** Lo que se guarda o, si falta algo, qué. `was`: cómo estaba. */
export function readDraft(d: AccountDraft, was?: Account): { error: string } | { fields: AccountFields; balance: number | null } {
  const name = d.name.trim()
  if (!name) return { error: 'Ponle un nombre' }
  const balance = d.balance.trim() ? parseAmount(d.balance) : null
  if (d.balance.trim() && balance === null) return { error: 'Lo que hay ahora no se entiende: pon solo la cifra' }
  const fields: AccountFields = { name, kind: d.kind, icon: d.icon, color: d.color }
  if (d.kind !== 'other') return { fields: { ...fields, match: was?.match }, balance }

  // El 30 de cada mes, visto en febrero, es el 28: si no se ha tocado la fecha, sigue siendo el 30.
  const when = (date: ISODate, every: Every, before?: Account['interest'] | Account['fee']) =>
    before && before.next === date && before.every === every ? { next: date, every, day: before.day } : startOn(date, every)
  const rate = parseRate(d.rate)
  const fee = parseAmount(d.fee)
  if (d.earns) {
    if (!rate) return { error: 'Falta el interés anual, en %. Por ejemplo: 2,5' }
    if (balance === null) return { error: 'Pon cuánto hay ahora: los intereses salen de ahí' }
    if (!d.earnOn) return { error: 'Falta el día del próximo abono de intereses' }
  }
  if (d.pays) {
    if (!fee) return { error: 'Falta cuánto cobra de comisión' }
    if (!d.payOn) return { error: 'Falta el día de la próxima comisión' }
  }
  return {
    fields: {
      ...fields,
      saving: d.saving || undefined,
      match: d.ibans.length || d.words.length ? { ibans: d.ibans, words: d.words } : undefined,
      interest: d.earns ? { rate: rate!, tax: d.tax, ...when(d.earnOn, d.earnEvery, was?.interest) } : undefined,
      fee: d.pays ? { amount: Math.abs(fee!), ...when(d.payOn, d.payEvery, was?.fee) } : undefined,
    },
    balance,
  }
}

/** Lo que dará y costará con lo que hay escrito, mientras se escribe. Nada si aún falta algo. */
export function previewDraft(d: AccountDraft, was: Account | undefined, movements: YieldMovement[], today: ISODate): Forecast | undefined {
  if (d.kind !== 'other' || (!d.earns && !d.pays)) return undefined
  const read = readDraft({ ...d, name: d.name || '·' }, was)
  if ('error' in read) return undefined
  const { interest, fee } = read.fields
  const id = was?.id ?? 'draft'
  const balanceAt = Date.parse(`${shiftDays(today, -1)}T00:00:00`) - 1
  // Con el saldo escrito, sea el de siempre u otro: lo de antes de hoy ya está dentro.
  const opening = read.balance === null ? undefined : read.balance - movedIn({ id, balanceAt }, movements)
  return forecast({ id, name: '', kind: 'other', color: '', order: 0, opening, balanceAt, interest, fee }, movements, today)
}

/** Lo que se escribe para reconocer una cuenta: un IBAN (o una cuenta española de 20 cifras) o un texto del concepto. */
export function readSign(text: string): { iban: string } | { words: string } | { error: string } | undefined {
  const t = text.trim()
  if (!t) return undefined
  const iban = isIban(t) ? cleanAccount(t) : ibanOfCcc(t)
  if (iban) return { iban }
  // Lo que empieza como un IBAN y no lo es está mal copiado o a medias: como texto no encajaría nunca.
  if (/^[A-Z]{2}\d{2}(?:.*\d){4}/.test(cleanAccount(t))) return { error: 'Ese IBAN no está bien: revisa los números' }
  if (normalizeKey(t).length < 3) return { error: 'Escribe al menos tres letras' }
  return ownWords(t) ? { words: t } : { error: 'Eso lo pone cualquier traspaso: escribe algo que solo salga en los de esta cuenta' }
}

/** Con qué se reconoce un traspaso. Si no dice nada, los que sean, uno a uno. */
export interface Sign {
  iban?: string
  words?: string
  ids?: string[]
}

/** Le añade (o le quita) algo con lo que reconocerla. */
export function withSign(d: AccountDraft, { iban, words, ids = [] }: Sign, on = true): AccountDraft {
  const ibans = d.ibans.filter((x) => !iban || !sameAccount(x, iban))
  const texts = d.words.filter((x) => !words || normalizeKey(x) !== normalizeKey(words))
  const loose = iban || words ? [] : ids
  const links = d.links.filter((x) => !loose.includes(x))
  return {
    ...d,
    ibans: on && iban ? [...ibans, iban] : ibans,
    words: on && words ? [...texts, words] : texts,
    links: on ? [...links, ...loose] : links,
  }
}

export function hasSign(d: AccountDraft, { iban, words, ids }: Sign): boolean {
  if (iban) return d.ibans.some((x) => sameAccount(x, iban))
  if (words) return d.words.some((x) => normalizeKey(x) === normalizeKey(words))
  return !!ids?.length && ids.every((x) => d.links.includes(x))
}
