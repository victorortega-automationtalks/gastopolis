import { parseAmount } from '../import/values'
import { normalizeKey } from '../lib/text'
import { groupKey } from './classify'
import { userNote } from './concept'
import { countryName, payWay, PAY_WAYS, type PayWay } from './facts'
import { bankOf, cleanAccount } from './iban'
import { shopType } from './mcc'
import { shownDate } from './payday'
import type { Movement } from './types'

/**
 * Filtros finos: por importe, por lo que dice el concepto, por día y por cuánto se repite. Lo escrito se guarda tal cual
 * (`min: '12,5'`) para que el campo y el chip salgan del mismo sitio; si no es un número, no filtra.
 */
export interface FineFilters {
  /** Sin signo. `between` = de `min` a `max`; `exact` = `min` al céntimo; `near` = `min` ±10 %. */
  amountMode?: 'between' | 'exact' | 'near'
  min?: string
  max?: string
  /** Dinero que entra o que sale, sea del tipo que sea (útil en transferencias). */
  flow?: 'in' | 'out'
  /** Importes sin céntimos. */
  round?: boolean
  textMode?: 'has' | 'starts' | 'is'
  /** Varios textos separados por comas: vale cualquiera de ellos. */
  text?: string
  without?: string
  notCategoryIds?: string[]
  /** 0 = domingo. Siempre sobre la fecha real, no la contable. */
  weekdays?: number[]
  /** Día del mes. Si `dayFrom` es mayor que `dayTo`, da la vuelta (del 28 al 5). */
  dayFrom?: string
  dayTo?: string
  /** 1–12, de cualquier año. */
  months?: number[]
  repeat?: Repeat
  note?: 'yes' | 'no'
  /** Cómo se pagó y con qué tarjeta (sus últimas cifras). */
  ways?: PayWay[]
  cards?: string[]
}

export type Repeat = 'once' | 'often' | 'very' | 'same' | 'dup' | 'high'

export const REPEAT_LABEL: Record<Repeat, string> = {
  once: 'Comercio de una sola vez',
  often: 'Comercio repetido (3 o más)',
  very: 'Comercio habitual (10 o más)',
  same: 'Mismo importe 3 veces o más',
  dup: 'Posibles duplicados',
  high: 'Más alto de lo normal',
}

/** Días entre dos cargos iguales para sospechar que uno sobra. */
const DUP_DAYS = 3
/** «Más alto de lo normal»: vez y media lo habitual en ese comercio, con al menos cuatro movimientos para saberlo. */
const HIGH = 1.5
const HIGH_MIN = 4
const NEAR = 0.1

const cents = (n: number) => Math.round(Math.abs(n) * 100)
const amountOf = (s?: string) => {
  const n = parseAmount(s)
  return n === null ? null : cents(n)
}
const dayOf = (s?: string) => {
  const n = Number(s)
  return s?.trim() && Number.isInteger(n) && n >= 1 && n <= 31 ? n : null
}
const terms = (s?: string) => (s ?? '').split(',').map(normalizeKey).filter(Boolean)

/** Límites en céntimos, o null si no hay ningún importe válido. Al revés («de 50 a 20») también se entiende. */
export function amountRange(f: FineFilters): { lo: number; hi: number } | null {
  const a = amountOf(f.min)
  if (f.amountMode === 'exact') return a === null ? null : { lo: a, hi: a }
  if (f.amountMode === 'near') return a === null ? null : { lo: Math.round(a * (1 - NEAR)), hi: Math.round(a * (1 + NEAR)) }
  const b = amountOf(f.max)
  if (a === null && b === null) return null
  if (a !== null && b !== null) return { lo: Math.min(a, b), hi: Math.max(a, b) }
  return { lo: a ?? 0, hi: b ?? Infinity }
}

interface Shops {
  key: Map<string, string>
  amounts: Map<string, number[]>
  dates: Map<string, number[]>
}
/** El comercio y el sentido. El de un traspaso visto desde la otra cuenta, el que tiene en el banco. */
const shopOf = (m: Movement, keys: Map<string, string>) => `${m.amount < 0 === !m.mirrored ? '-' : '+'}${keys.get(m.concept)}`
const shopCache = new WeakMap<Movement[], Shops>()
/** Cuánto aparece cada comercio en **todo** el historial, no solo en lo que se ve. Se calcula una vez por lista. */
function shopsOf(movements: Movement[]): Shops {
  const cached = shopCache.get(movements)
  if (cached) return cached
  const s: Shops = { key: new Map(), amounts: new Map(), dates: new Map() }
  const push = (map: Map<string, number[]>, k: string, v: number) => {
    const list = map.get(k)
    if (list) list.push(v)
    else map.set(k, [v])
  }
  for (const m of movements) {
    if (!s.key.has(m.concept)) s.key.set(m.concept, groupKey(m.concept) || m.conceptKey)
    const k = shopOf(m, s.key)
    push(s.amounts, k, cents(m.amount))
    push(s.dates, `${k}|${cents(m.amount)}`, Date.parse(shownDate(m)))
  }
  for (const list of s.amounts.values()) list.sort((a, b) => a - b)
  for (const list of s.dates.values()) list.sort((a, b) => a - b)
  shopCache.set(movements, s)
  return s
}

function repeats(m: Movement, repeat: Repeat, s: Shops): boolean {
  const k = shopOf(m, s.key)
  const amounts = s.amounts.get(k)!
  if (repeat === 'once') return amounts.length === 1
  if (repeat === 'often') return amounts.length >= 3
  if (repeat === 'very') return amounts.length >= 10
  if (repeat === 'high') return amounts.length >= HIGH_MIN && cents(m.amount) >= amounts[(amounts.length - 1) >> 1] * HIGH
  const dates = s.dates.get(`${k}|${cents(m.amount)}`)!
  if (repeat === 'same') return m.amount !== 0 && dates.length >= 3
  if (m.amount === 0 || dates.length < 2) return false
  // Ordenadas: basta mirar las de al lado.
  const t = Date.parse(shownDate(m))
  const i = dates.indexOf(t)
  const near = (d?: number) => d !== undefined && Math.abs(d - t) <= DUP_DAYS * 86_400_000
  return near(dates[i + 1]) || near(dates[i - 1])
}

/** Las formas de pago y las tarjetas que hay en unos movimientos, las más usadas primero: lo que se puede elegir. */
export function payOptions(movements: Movement[]): { ways: PayWay[]; cards: string[] } {
  const ways = new Map<PayWay, number>()
  const cards = new Map<string, number>()
  for (const m of movements) {
    const way = payWay(m)
    if (way) ways.set(way, (ways.get(way) ?? 0) + 1)
    const card = m.details?.card
    if (card) cards.set(card, (cards.get(card) ?? 0) + 1)
  }
  const ranked = <K>(n: Map<K, number>) => [...n].sort((a, b) => b[1] - a[1]).map(([k]) => k)
  return { ways: ranked(ways), cards: ranked(cards) }
}

/** Comprueba un movimiento, o null si no hay nada que filtrar. `movements` es todo el historial. */
export function fineMatcher(f: FineFilters | undefined, movements: Movement[]): ((m: Movement) => boolean) | null {
  if (!f) return null
  const tests: ((m: Movement) => boolean)[] = []
  const range = amountRange(f)
  if (range) tests.push((m) => cents(m.amount) >= range.lo && cents(m.amount) <= range.hi)
  if (f.flow) tests.push((m) => (f.flow === 'in' ? m.amount > 0 : m.amount < 0))
  if (f.round) tests.push((m) => m.amount !== 0 && cents(m.amount) % 100 === 0)
  const has = terms(f.text)
  if (has.length)
    tests.push((m) =>
      has.some((t) => (f.textMode === 'is' ? m.conceptKey === t : f.textMode === 'starts' ? m.conceptKey.startsWith(t) : m.conceptKey.includes(t))),
    )
  const not = terms(f.without)
  if (not.length) tests.push((m) => !not.some((t) => m.conceptKey.includes(t)))
  if (f.weekdays?.length) tests.push((m) => f.weekdays!.includes(new Date(`${shownDate(m)}T00:00:00Z`).getUTCDay()))
  if (f.months?.length) tests.push((m) => f.months!.includes(+shownDate(m).slice(5, 7)))
  const from = dayOf(f.dayFrom)
  const to = dayOf(f.dayTo)
  if (from !== null || to !== null) {
    const a = from ?? 1
    const b = to ?? 31
    tests.push((m) => {
      const d = +shownDate(m).slice(8, 10)
      return a <= b ? d >= a && d <= b : d >= a || d <= b
    })
  }
  if (f.note) tests.push((m) => !!userNote(m) === (f.note === 'yes'))
  if (f.cards?.length) tests.push((m) => !!m.details?.card && f.cards!.includes(m.details.card))
  if (f.ways?.length)
    tests.push((m) => {
      const way = payWay(m)
      return !!way && f.ways!.includes(way)
    })
  if (f.repeat) {
    const shops = shopsOf(movements)
    tests.push((m) => repeats(m, f.repeat!, shops))
  }
  return tests.length ? (m) => tests.every((t) => t(m)) : null
}

export const WEEKDAY_SHORT = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
export const MONTH_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** Cada filtro puesto, dicho con palabras, y lo que hay que cambiar para quitarlo. */
export function fineChips(
  f: FineFilters | undefined,
  money: (n: number) => string,
  categoryName: (id: string) => string,
): { key: string; label: string; clear: Partial<FineFilters> }[] {
  if (!f) return []
  const out: { key: string; label: string; clear: Partial<FineFilters> }[] = []
  const range = amountRange(f)
  if (range) {
    const [lo, hi] = [money(range.lo / 100), money(range.hi / 100)]
    const label =
      f.amountMode === 'exact'
        ? `Exactamente ${lo}`
        : f.amountMode === 'near'
          ? `Unos ${money(amountOf(f.min)! / 100)}`
          : range.hi === Infinity
            ? `Desde ${lo}`
            : range.lo === 0
              ? `Hasta ${hi}`
              : `${lo} – ${hi}`
    out.push({ key: 'amount', label, clear: { min: undefined, max: undefined } })
  }
  if (f.flow) out.push({ key: 'flow', label: f.flow === 'in' ? 'Dinero que entra' : 'Dinero que sale', clear: { flow: undefined } })
  if (f.round) out.push({ key: 'round', label: 'Sin céntimos', clear: { round: undefined } })
  const quote = (s: string) =>
    s
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => `«${t}»`)
      .join(' o ')
  if (terms(f.text).length)
    out.push({
      key: 'text',
      label: `${f.textMode === 'is' ? 'Es' : f.textMode === 'starts' ? 'Empieza por' : 'Contiene'} ${quote(f.text!)}`,
      clear: { text: undefined },
    })
  if (terms(f.without).length) out.push({ key: 'without', label: `Sin ${quote(f.without!)}`, clear: { without: undefined } })
  for (const id of f.notCategoryIds ?? [])
    out.push({ key: `not:${id}`, label: `Menos ${categoryName(id)}`, clear: { notCategoryIds: f.notCategoryIds!.filter((x) => x !== id) } })
  // De lunes a domingo, como en el calendario.
  if (f.weekdays?.length)
    out.push({
      key: 'weekdays',
      label: [1, 2, 3, 4, 5, 6, 0]
        .filter((d) => f.weekdays!.includes(d))
        .map((d) => WEEKDAY_SHORT[d])
        .join(', '),
      clear: { weekdays: undefined },
    })
  const [from, to] = [dayOf(f.dayFrom), dayOf(f.dayTo)]
  if (from !== null || to !== null)
    out.push({
      key: 'days',
      label: from !== null && from === to ? `Día ${from}` : `Del día ${from ?? 1} al ${to ?? 31}`,
      clear: { dayFrom: undefined, dayTo: undefined },
    })
  if (f.months?.length)
    out.push({
      key: 'months',
      label: [...f.months]
        .sort((a, b) => a - b)
        .map((m) => MONTH_SHORT[m - 1])
        .join(', '),
      clear: { months: undefined },
    })
  if (f.repeat) out.push({ key: 'repeat', label: REPEAT_LABEL[f.repeat], clear: { repeat: undefined } })
  if (f.note) out.push({ key: 'note', label: f.note === 'yes' ? 'Con nota' : 'Sin nota', clear: { note: undefined } })
  for (const way of f.ways ?? []) out.push({ key: `way:${way}`, label: PAY_WAYS[way], clear: { ways: f.ways!.filter((x) => x !== way) } })
  for (const card of f.cards ?? []) out.push({ key: `card:${card}`, label: `•••• ${card}`, clear: { cards: f.cards!.filter((x) => x !== card) } })
  return out
}

/** Cuántos filtros finos hay puestos. */
export const fineCount = (f: FineFilters | undefined) => fineChips(f, String, String).length

interface Hay {
  /** Lo que se lee: el concepto, la nota, el texto del banco, quién es, dónde… */
  text: string
  /** Cuentas, referencias y demás números: casi cualquier cifra está dentro de alguno. */
  codes: string
}
const hays = new WeakMap<Movement, Hay>()
/** Lo que se puede buscar de un movimiento. Se calcula una vez: al escribir se recorren todos en cada tecla. */
function hayOf(m: Movement): Hay {
  let hay = hays.get(m)
  if (!hay) {
    const d = m.details ?? {}
    const p = d.peer ?? {}
    const join = (...parts: (string | undefined)[]) => normalizeKey(parts.filter(Boolean).join('\n'))
    hay = {
      text: join(
        m.concept,
        m.notes,
        m.bankText,
        d.text,
        d.note,
        d.op?.text,
        p.name,
        p.place,
        p.country === 'ES' ? undefined : countryName(p.country),
        p.account && bankOf(p.account, p.bank),
        shopType(d.mcc),
        d.original?.currency,
      ),
      codes: join(p.account, d.reference, d.card, p.taxId, p.contact),
    }
    hays.set(m, hay)
  }
  return hay
}
/** Menos cifras que estas no son de un número de cuenta ni de una referencia: serían un importe. */
const CODE_LENGTH = 4

/**
 * La búsqueda de la barra: todo lo escrito, en cualquier orden, en el concepto, la categoría, la nota, el texto del banco o lo
 * demás de su ficha (quién, dónde, su IBAN, la tarjeta, la referencia). Un número vale también por importe («12,50» al
 * céntimo; «12», los doce y pico), solo o con lo demás: «amazon 12,50».
 */
export function searchMatcher(search: string, categoryName: (id: string) => string | undefined): ((m: Movement) => boolean) | null {
  const typed = search.trim()
  const parts = typed
    .replace(/(\d)\s*€/g, '$1')
    .split(/\s+/)
    .map((t) => ({
      words: normalizeKey(t).split(' ').filter(Boolean),
      amount: /^[\d.,]+$/.test(t) ? amountOf(t) : null,
      span: /[.,]\d{1,2}$/.test(t) ? 1 : 100,
    }))
    .filter((p) => p.words.length)
  if (!parts.length) return null
  const account = /^[a-z]{2}\s*\d{2}[\s\d]*\w/i.test(typed) ? normalizeKey(cleanAccount(typed)) : ''
  const costs = (m: Movement, { amount, span }: (typeof parts)[number]) => amount !== null && cents(m.amount) >= amount && cents(m.amount) < amount + span
  return (m) => {
    if (parts.every((p) => costs(m, p) || p.words.every((w) => m.conceptKey.includes(w)))) return true
    const { text, codes } = hayOf(m)
    if (account.length >= CODE_LENGTH && codes.includes(account)) return true
    const category = normalizeKey(categoryName(m.categoryId) ?? '')
    const has = (w: string) => text.includes(w) || category.includes(w) || (w.length >= CODE_LENGTH && codes.includes(w))
    return parts.every((p) => costs(m, p) || p.words.every(has))
  }
}
