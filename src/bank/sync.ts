import { normalizeKey } from '../lib/text'
import { cleanConcept, isCardPurchase, sameKey, sharedNotes } from '../model/concept'
import { groupKey } from '../model/classify'
import { realCurrency } from '../model/accounts'
import {
  canBeRefund,
  classify,
  isBlank,
  isPersonal,
  isSomeoneElse,
  isVagueKey,
  vagueCategoryIds,
  words,
  type AutoCategory,
  type AutoContext,
} from '../model/autocat'
import { REFUND_CATEGORY } from '../model/refunds'
import type { CompiledRules } from '../model/rules'
import type { Account, BankLink, Category, ISODate, Kind, Movement } from '../model/types'
import type { EbSession, EbTransaction } from './enablebanking'

/**
 * Sincronización con el banco, sin efectos: qué pedir, cómo convertir lo que llega en movimientos y cómo encajarlo con
 * lo que ya hay (sin duplicar lo apuntado a mano o importado, y sin contar dos veces un traspaso entre tus cuentas).
 */

const DAY = 86_400_000
const toMs = (d: ISODate) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))
const iso = (t: number): ISODate => new Date(t).toISOString().slice(0, 10)

/** Días que se vuelven a mirar antes de lo ya traído: los bancos a veces asientan con fecha de días atrás. */
export const OVERLAP_DAYS = 7
/** Primera vez: hasta dos años atrás (el banco recorta a lo que permita; muchos dan 90 días). */
export const FIRST_SYNC_DAYS = 730
/** Más a menudo que esto, solo si lo pides tú: PSD2 permite cuatro lecturas al día sin ti delante. */
export const MIN_AUTO_HOURS = 6

/**
 * Qué rango pedir. Si ya hay movimientos traídos hasta un día, solo desde unos días antes de ese día: con seis meses
 * ya en casa no se vuelve a pedir todo, solo lo último.
 */
export function fetchRange(link: Pick<BankLink, 'syncedThrough' | 'syncFrom'>, today: ISODate): { dateFrom: ISODate; dateTo: ISODate } {
  const from = link.syncedThrough ? toMs(link.syncedThrough) - OVERLAP_DAYS * DAY : toMs(today) - FIRST_SYNC_DAYS * DAY
  // Nunca antes de «traer desde» (lo anterior ya lo tienes, importado o apuntado).
  const floor = link.syncFrom ? toMs(link.syncFrom) : -Infinity
  return { dateFrom: iso(Math.min(Math.max(from, floor), toMs(today))), dateTo: today }
}

/**
 * Desde qué día conviene traer del banco: el siguiente al último movimiento que ya tienes importado o apuntado a mano
 * (si no hay ninguno, todo lo que dé el banco). Así el Excel y el banco no se pisan.
 */
export function suggestSyncFrom(movements: Pick<Movement, 'date' | 'source' | 'accountId'>[], accountIds: string[] = []): ISODate | undefined {
  const mine = new Set(accountIds)
  let last = ''
  for (const m of movements) {
    if (m.source === 'bank' || m.source === 'sample') continue
    // Lo apuntado en otra cuenta (efectivo, otra) no cuenta: solo lo que podría ser de este banco.
    if (m.accountId && !mine.has(m.accountId)) continue
    if (m.date > last) last = m.date
  }
  return last ? iso(toMs(last) + DAY) : undefined
}

/** Le toca sincronizarse sola: permiso vigente y han pasado las horas configuradas (6 como mínimo). */
export function isDue(link: Pick<BankLink, 'validUntil' | 'lastSyncAt'>, now: number, hours: number): boolean {
  if (Date.parse(link.validUntil) <= now) return false
  const every = Math.max(MIN_AUTO_HOURS, hours) * 3_600_000
  return !link.lastSyncAt || now - link.lastSyncAt >= every
}

/** Horas entre dos sincronizaciones forzadas a mano: cada lectura gasta del cupo diario del banco. */
export const MANUAL_EVERY_HOURS = 24

/** ¿Se puede forzar ya la sincronización de esta cuenta? Si no, desde cuándo. */
export function manualSync(link: Pick<BankLink, 'validUntil' | 'manualSyncAt'>, now: number): { ok: boolean; nextAt?: number } {
  if (Date.parse(link.validUntil) <= now) return { ok: false }
  const nextAt = (link.manualSyncAt ?? 0) + MANUAL_EVERY_HOURS * 3_600_000
  return nextAt <= now ? { ok: true } : { ok: false, nextAt }
}

export type ConsentState = 'ok' | 'expiring' | 'expired'

/** Estado del permiso del banco: avisa una semana antes de que caduque. */
export function consentState(link: Pick<BankLink, 'validUntil'>, now: number, warnDays = 7): { state: ConsentState; daysLeft: number } {
  const left = (Date.parse(link.validUntil) - now) / DAY
  return { state: left <= 0 ? 'expired' : left <= warnDays ? 'expiring' : 'ok', daysLeft: Math.max(0, Math.ceil(left)) }
}

/**
 * Hasta cuándo pedir el permiso: lo máximo que admite el banco (180 días de tope, 90 si no lo dice) menos un día. Pedir
 * justo el máximo falla («ASPSP does not support consent validity more than 15552000 seconds») con que el reloj del
 * equipo vaya un poco adelantado.
 */
export function consentUntil(now: number, maxSeconds?: number): string {
  const days = Math.min(180, maxSeconds ? Math.floor(maxSeconds / 86_400) : 90)
  return new Date(now + Math.max(1, days - 1) * DAY).toISOString()
}

/** Si el banco rechaza la duración del permiso, el máximo que dice admitir (en segundos). */
export function consentLimit(message: string): number | undefined {
  const m = /consent validity more than (\d+) seconds/i.exec(message)
  return m ? Number(m[1]) : undefined
}

/** «ES12 3456 7890 1234 5678 9012» → «ES12 •••• 9012». */
export function maskIban(iban?: string): string | undefined {
  if (!iban) return undefined
  const s = iban.replace(/\s+/g, '')
  return s.length > 8 ? `${s.slice(0, 4)} •••• ${s.slice(-4)}` : s
}

// ── Conceptos ────────────────────────────────────────────────────────────────

export { cleanConcept }

/** Texto del movimiento: la contraparte y la información del pago, sin repetir. */
function rawText(tx: EbTransaction): string {
  const debit = tx.credit_debit_indicator === 'DBIT'
  const party = (debit ? tx.creditor?.name : tx.debtor?.name) ?? ''
  const info = (tx.remittance_information ?? []).filter(Boolean).join(' ')
  const extra = tx.bank_transaction_code?.description ?? tx.note ?? ''
  if (party && info && !normalizeKey(info).includes(normalizeKey(party))) return `${party} ${info}`.trim()
  return (info || party || extra).trim()
}

// ── Conversión y conciliación ────────────────────────────────────────────────

export interface Draft {
  externalId: string
  date: ISODate
  /** Con signo del banco: negativo, sale; positivo, entra. */
  amount: number
  concept: string
  /** Texto original del banco, si se ha limpiado. */
  raw?: string
}

/** Movimientos asentados del banco (los pendientes se esperan a que se asienten: cambian de importe o desaparecen). */
export function toDrafts(txs: EbTransaction[]): Draft[] {
  const seen = new Map<string, number>()
  const out: Draft[] = []
  for (const tx of txs) {
    if (tx.status && tx.status !== 'BOOK') continue
    const date = (tx.booking_date ?? tx.value_date ?? tx.transaction_date ?? '').slice(0, 10)
    const value = Number(tx.transaction_amount?.amount)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(value)) continue
    const amount = (tx.credit_debit_indicator === 'DBIT' ? -1 : 1) * Math.abs(value)
    const raw = rawText(tx)
    const concept = cleanConcept(raw)
    let key = tx.entry_reference || tx.transaction_id
    if (!key) {
      // Sin identificador del banco: fecha, importe y texto, y un contador para dos compras iguales el mismo día.
      const base = `${date}|${amount.toFixed(2)}|${normalizeKey(raw)}`
      const n = (seen.get(base) ?? 0) + 1
      seen.set(base, n)
      key = `h:${base}#${n}`
    }
    out.push({ externalId: `eb:${key}`, date, amount, concept, raw: raw && raw !== concept ? raw : undefined })
  }
  return out
}

export interface Categorizer {
  rules: CompiledRules
  categories: Category[]
  /** Movimientos ya guardados, para repetir la categoría que tuvo el mismo concepto. */
  history: Movement[]
  fallback: { expense: string; income: string; transfer?: string }
  /** Clasificación automática (catálogo de comercios y pistas de tus datos) y el id de cada categoría propuesta. */
  auto?: { ctx: AutoContext; ids: Map<string, string> }
}

/** Lo que se consulta una y otra vez del historial, calculado una vez. */
interface Known {
  byId: Map<string, Category>
  /** Categorías que no enseñan nada: las de reserva y «Compras devueltas» (lo siguiente que compres ahí no está devuelto). */
  mute: Set<string>
  vague: Set<string>
  /** El último movimiento clasificado de cada comercio y sentido. */
  shops: Map<string, string>
}
const known = new WeakMap<Categorizer['categories'], WeakMap<Movement[], Known>>()
function knownOf(c: Categorizer): Known {
  let byHistory = known.get(c.categories)
  if (!byHistory) known.set(c.categories, (byHistory = new WeakMap()))
  let k = byHistory.get(c.history)
  if (!k) {
    const returned = c.categories.find((x) => x.kind === 'transfer' && normalizeKey(x.name) === normalizeKey(REFUND_CATEGORY))
    const mute = new Set([c.fallback.expense, c.fallback.income, ...(returned ? [returned.id] : [])])
    const shops = new Map<string, string>()
    for (const m of c.history) {
      if (!m.amount || mute.has(m.categoryId)) continue
      const shop = `${m.amount < 0 ? 'out' : 'in'}|${groupKey(m.concept)}`
      if (!shop.endsWith('|') && !shops.has(shop)) shops.set(shop, m.id)
    }
    k = { byId: new Map(c.categories.map((x) => [x.id, x])), mute, vague: vagueCategoryIds(c.categories), shops }
    byHistory.set(c.history, k)
  }
  return k
}

/** La categoría que tuvo ese concepto la última vez, en el sentido que se diga. */
function fromHistory(concept: string, way: 'in' | 'out', c: Categorizer, k: Known): Category | undefined {
  if (isBlank(concept)) return undefined
  const key = normalizeKey(concept)
  const fits = (m: Movement) => m.amount !== 0 && m.amount > 0 === (way === 'in') && !k.mute.has(m.categoryId)
  // Igual, o el mismo comercio escrito de otra forma («Mercadona S.A.» y «Mercadona»): uno empieza por el otro, o se
  // agrupan juntos en Clasificar. No basta con la primera palabra: «Madrid …» o «Paypal …» son muchos comercios. Lo que
  // se paga a una persona cada vez es por una cosa: solo vale igual.
  const m =
    c.history.find((x) => x.conceptKey === key && fits(x)) ??
    (isPersonal(concept)
      ? undefined
      : (c.history.find((x) => fits(x) && x.conceptKey.length >= 4 && (key.startsWith(x.conceptKey) || x.conceptKey.startsWith(key))) ??
        c.history.find((x) => x.id === k.shops.get(`${way}|${groupKey(concept)}`))))
  return m && k.byId.get(m.categoryId)
}

/**
 * De dónde sale la categoría de un movimiento nuevo, de más a menos fiable:
 * 1. Tus reglas.
 * 2. La que tuvo ese concepto en el mismo sentido, si concreta algo: «Bizum enviados» no dice en qué, y si el concepto sí
 *    lo dice, vale más. Un traspaso heredado no vale para una compra (alguno se emparejó mal por tener el mismo importe).
 * 3. Si entra dinero de un comercio, donde fueron sus compras: es una devolución y resta de ahí.
 * 4. La clasificación automática.
 */
function decide(d: Pick<Draft, 'concept' | 'amount'>, c: Categorizer): { category?: Category; auto?: AutoCategory } {
  const k = knownOf(c)
  const way = d.amount < 0 ? 'out' : 'in'
  const sign: Kind = way === 'out' ? 'expense' : 'income'
  const byRule = k.byId.get(c.rules.categoryFor(d.concept, sign, d.amount) ?? '')
  if (byRule) return { category: byRule }
  const guess = c.auto && classify(d, c.auto.ctx)
  const found = fromHistory(d.concept, way, c, k)
  // De una compra nunca sale un ingreso; lo que entra sí puede ir a un gasto (resta de él).
  const fits = !!found && (way === 'in' || found.kind !== 'income')
  const doubtful = found?.id === c.fallback.transfer && (guess ? guess.kind === 'expense' : isCardPurchase(d.concept))
  const past = fits && !doubtful ? found : undefined
  if (past && !k.vague.has(past.id)) return { category: past }
  if (canBeRefund(d) && !isPersonal(d.concept) && (!guess || guess.kind === 'expense')) {
    const shop = k.byId.get(c.rules.categoryFor(d.concept, 'expense', -d.amount) ?? '') ?? fromHistory(d.concept, 'out', c, k)
    if (shop?.kind === 'expense') return { category: shop }
  }
  return { category: past, auto: guess && !(past && isVagueKey(guess.key)) ? guess : undefined }
}

/** La categoría automática que hace falta para un movimiento, si es la que le va a tocar (para crear solo las que se usan). */
export const wantedAuto = (d: Draft, c: Categorizer): AutoCategory | undefined => decide(d, c).auto

/** Categoría para un movimiento nuevo; si nada la dice, «sin clasificar». */
export function categorize(d: Draft, c: Categorizer): Category {
  const { byId } = knownOf(c)
  const { category, auto } = decide(d, c)
  return byId.get((auto && c.auto?.ids.get(auto.key)) ?? '') ?? category ?? byId.get(d.amount < 0 ? c.fallback.expense : c.fallback.income)!
}

const withNote = (note: string | undefined, raw?: string) => (note ? { notes: note, bankText: raw } : { notes: raw })

export interface SyncPlan {
  /** Movimientos nuevos para guardar. */
  added: Movement[]
  /** Movimientos que ya estaban (apuntados a mano o importados) y son estos del banco: se les asocia la cuenta y el id. */
  linked: { id: string; externalId: string }[]
  /** Ya traídos antes. */
  skipped: number
  /** Último día traído. */
  through?: ISODate
}

/**
 * Encaja lo que llega del banco con lo que ya hay. Lo ya traído (mismo id) se salta. Lo que coincide en importe y en
 * fecha (±3 días) con un movimiento sin banco que no sea de efectivo se considera el mismo: se enlaza en vez de
 * duplicarlo. El resto entra nuevo, con la categoría de las reglas o de su historial.
 */
export function reconcile(
  drafts: Draft[],
  account: Pick<Account, 'id'>,
  existing: Movement[],
  accounts: Pick<Account, 'id' | 'kind'>[],
  cat: Categorizer,
  now = Date.now(),
): SyncPlan {
  const cash = new Set(accounts.filter((a) => a.kind === 'cash').map((a) => a.id))
  const known = new Set(existing.filter((m) => m.externalId).map((m) => m.externalId!))
  // Candidatos a ser «el mismo» que uno del banco: sin id de banco, de esta cuenta o sin cuenta, y nunca de efectivo.
  const candidates = existing.filter((m) => !m.externalId && (!m.accountId || m.accountId === account.id) && !(m.accountId && cash.has(m.accountId)))
  const byCents = new Map<number, Movement[]>()
  for (const m of candidates) {
    const k = Math.round(m.amount * 100)
    const list = byCents.get(k)
    if (list) list.push(m)
    else byCents.set(k, [m])
  }
  const notes = sharedNotes(existing)
  const used = new Set<string>()
  const plan: SyncPlan = { added: [], linked: [], skipped: 0 }
  for (const d of drafts) {
    if (!plan.through || d.date > plan.through) plan.through = d.date
    if (known.has(d.externalId)) {
      plan.skipped++
      continue
    }
    known.add(d.externalId)
    const same = (byCents.get(Math.round(d.amount * 100)) ?? [])
      .filter((m) => !used.has(m.id) && Math.abs(toMs(m.date) - toMs(d.date)) <= 3 * DAY)
      .sort((a, b) => Math.abs(toMs(a.date) - toMs(d.date)) - Math.abs(toMs(b.date) - toMs(d.date)))[0]
    if (same) {
      used.add(same.id)
      plan.linked.push({ id: same.id, externalId: d.externalId })
      continue
    }
    const c = categorize(d, cat)
    plan.added.push({
      id: '',
      date: d.date,
      // El signo es el del banco: lo que entra en una categoría de gasto es dinero devuelto, y resta.
      amount: d.amount,
      kind: c.kind,
      concept: d.concept,
      conceptKey: normalizeKey(d.concept),
      categoryId: c.id,
      tags: [],
      // Una nota que ya pusiste a todos los iguales vale también para este.
      ...withNote(notes.get(sameKey(d)), d.raw),
      source: 'bank',
      createdAt: now,
      accountId: account.id,
      externalId: d.externalId,
    })
  }
  return plan
}

type Mover = Pick<Movement, 'id' | 'date' | 'amount' | 'accountId' | 'kind' | 'concept' | 'notes' | 'bankText'>
/** Palabras de un movimiento entre cuentas, aunque no digan de quién. */
const MOVED = / (?:transferencias?|transf|transfer|trf|traspasos?|recarga|top up) /

/**
 * Traspasos entre tus propias cuentas (sale de una, entra en otra el mismo importe en ±3 días): si no, contarían como
 * gasto y como ingreso. Que coincida el importe no basta (pagas 50 € y ese día te mandan un Bizum de 50): tiene que
 * parecer un traspaso por alguno de los dos lados, y ninguno puede ser una compra, un Bizum o un pago a otra persona.
 * Devuelve las parejas de ids; el lado que ya era una transferencia se queda en su categoría.
 */
export function internalTransfers(movements: Mover[], bankAccounts: Set<string>, ctx: AutoContext): [string, string][] {
  const mine = movements.filter((m) => m.amount && m.accountId && bankAccounts.has(m.accountId))
  const ins = new Map<number, Mover[]>()
  for (const m of mine) {
    if (m.amount < 0) continue
    const k = Math.round(m.amount * 100)
    const list = ins.get(k)
    if (list) list.push(m)
    else ins.set(k, [m])
  }
  const looks = new Map<string, 'own' | 'other' | undefined>()
  /** ¿Parece un traspaso, parece otra cosa, o no se sabe? */
  const lookOf = (m: Mover) => {
    if (!looks.has(m.id)) {
      const guess = classify(m, ctx)
      const other = guess ? guess.kind !== 'transfer' : isPersonal(m.concept) || isCardPurchase(m.concept) || isSomeoneElse(m.concept, ctx)
      looks.set(m.id, other ? 'other' : guess || MOVED.test(words(`${m.concept} ${m.bankText ?? m.notes ?? ''}`)) ? 'own' : undefined)
    }
    return looks.get(m.id)
  }
  const gap = (a: Mover, b: Mover) => Math.abs(toMs(a.date) - toMs(b.date))
  const used = new Set<string>()
  const pairs: [string, string][] = []
  for (const o of mine) {
    if (o.amount >= 0) continue
    const near = (ins.get(Math.round(-o.amount * 100)) ?? []).filter((i) => !used.has(i.id) && i.accountId !== o.accountId && gap(i, o) <= 3 * DAY)
    if (!near.length || lookOf(o) === 'other') continue
    const match = near
      .filter((i) => lookOf(i) !== 'other' && (lookOf(o) || lookOf(i) || sameWords(o.concept, i.concept)))
      .sort((a, b) => gap(a, o) - gap(b, o))[0]
    if (!match) continue
    used.add(match.id)
    if (o.kind !== 'transfer' || match.kind !== 'transfer') pairs.push([o.id, match.id])
  }
  return pairs
}

/** El mismo concepto en los dos lados, o el mismo nombre escrito de dos formas. */
function sameWords(a: string, b: string): boolean {
  if (normalizeKey(a) === normalizeKey(b)) return true
  const long = (s: string) => new Set(words(s).match(/[a-zñ]{3,}/g))
  const other = long(b)
  return [...long(a)].filter((w) => other.has(w)).length >= 2
}

// ── Conectar ─────────────────────────────────────────────────────────────────

export interface OfferedAccount {
  uid: string
  name: string
  ibanMasked?: string
  currency: string
  identificationHash?: string
  /** Cuenta que ya existe en la app y es esta (al renovar o reconectar). */
  existingId?: string
}

/** Las cuentas de la sesión, reconociendo las que ya tienes (por su huella estable o su IBAN). */
export function offeredAccounts(session: EbSession, accounts: Account[]): OfferedAccount[] {
  // Hay bancos que llaman a todas las cuentas como a su titular: un nombre repetido no distingue nada.
  const unique = (key: 'name' | 'product', v?: string | null) => (v && session.accounts.filter((x) => x[key] === v).length === 1 ? v : undefined)
  return session.accounts.map((a) => {
    const iban = a.account_id?.iban ?? undefined
    const masked = maskIban(iban)
    const match = accounts.find(
      (x) =>
        x.bank &&
        x.bank.aspsp.name === session.aspsp.name &&
        ((a.identification_hash && x.bank.identificationHash === a.identification_hash) || (masked && x.bank.ibanMasked === masked)),
    )
    const fallbackName = `${session.aspsp.name}${masked ? ` ${masked.slice(-4)}` : ''}`
    return {
      uid: a.uid,
      name: unique('name', a.name) ?? unique('product', a.product) ?? fallbackName,
      ibanMasked: masked,
      currency: realCurrency(a.currency) ?? 'EUR',
      identificationHash: a.identification_hash,
      existingId: match?.id,
    }
  })
}
