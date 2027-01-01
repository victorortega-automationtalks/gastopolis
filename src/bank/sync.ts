import { normalizeKey } from '../lib/text'
import { bankTextOf, cleanConcept, isCardPurchase, sameKey, sharedNotes } from '../model/concept'
import { groupKey } from '../model/classify'
import { ibansOf, peerOf, realCurrency } from '../model/accounts'
import {
  canBeRefund,
  classify,
  isBetweenMine,
  isBlank,
  isPersonal,
  isPersonName,
  isSomeoneElse,
  isVagueKey,
  vagueCategoryIds,
  words,
  type AutoCategory,
  type AutoContext,
} from '../model/autocat'
import { REFUND_CATEGORY } from '../model/refunds'
import { maskIban, sameAccount } from '../model/iban'
import type { CompiledRules } from '../model/rules'
import type { Account, AccountInfo, BankDetails, BankLink, Category, ISODate, Kind, Movement } from '../model/types'
import { accountInfo, detailsOf } from './details'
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
/** Lo más atrás que deja mirar un banco sin volver a pedir permiso. */
export const DETAIL_DAYS = 89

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
 * En las cuentas de antes de la 0.29 solo se guardó el concepto: una vez, se vuelve a leer lo más reciente para completar
 * sus datos (quién, su cuenta, la tarjeta…). Desde qué día, o nada si ya está hecho o no hace falta ir más atrás.
 */
export function detailsFrom(link: Pick<BankLink, 'syncedThrough' | 'syncFrom' | 'detailed'>, today: ISODate): ISODate | undefined {
  if (link.detailed || !link.syncedThrough) return undefined
  const from = iso(Math.max(toMs(today) - DETAIL_DAYS * DAY, link.syncFrom ? toMs(link.syncFrom) : -Infinity))
  return from < fetchRange(link, today).dateFrom ? from : undefined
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

/** «12 movimientos nuevos · 1 traspaso con tus cuentas virtuales». */
export function syncPhrase(out: { added: number; virtual?: number }[]): string {
  const added = out.reduce((n, o) => n + o.added, 0)
  const virtual = out.reduce((n, o) => n + (o.virtual ?? 0), 0)
  const news = added === 1 ? '1 movimiento nuevo' : `${added} movimientos nuevos`
  return virtual ? `${news} · ${virtual === 1 ? '1 traspaso' : `${virtual} traspasos`} con tus cuentas virtuales` : news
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

// ── Conceptos ────────────────────────────────────────────────────────────────

export { cleanConcept, maskIban }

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
  /** El que llevaba hasta la 0.28 si el banco no da una referencia: no siempre era el mismo de una lectura a otra. */
  oldId?: string
  date: ISODate
  /** Con signo del banco: negativo, sale; positivo, entra. */
  amount: number
  concept: string
  /** Texto original del banco, si se ha limpiado. */
  raw?: string
  /** Lo demás que dice el banco. */
  details?: BankDetails
}

/** Fecha, importe con signo y texto de un movimiento del banco; nada si no se entiende. */
function basics(tx: EbTransaction) {
  const date = (tx.booking_date ?? tx.value_date ?? tx.transaction_date ?? '').slice(0, 10)
  const value = Number(tx.transaction_amount?.amount)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(value)) return undefined
  const raw = rawText(tx)
  return { date, amount: (tx.credit_debit_indicator === 'DBIT' ? -1 : 1) * Math.abs(value), raw, concept: cleanConcept(raw) }
}

/**
 * Movimientos asentados del banco (los pendientes se esperan a que se asienten: cambian de importe o desaparecen).
 * `mine`: los IBAN de tus cuentas conectadas, para no tomar la tuya por la del otro lado.
 */
export function toDrafts(txs: EbTransaction[], mine: string[] = []): Draft[] {
  const seen = new Map<string, number>()
  const out: Draft[] = []
  for (const tx of txs) {
    const b = tx.status && tx.status !== 'BOOK' ? undefined : basics(tx)
    if (!b) continue
    const { date, amount, raw, concept } = b
    let key = tx.entry_reference
    if (!key) {
      // Sin referencia del banco: fecha, importe y texto, y un contador para dos compras iguales el mismo día. El
      // `transaction_id` no sirve: es para pedir el detalle y puede cambiar cada vez que se lee.
      const base = `${date}|${amount.toFixed(2)}|${normalizeKey(raw)}`
      const n = (seen.get(base) ?? 0) + 1
      seen.set(base, n)
      key = `h:${base}#${n}`
    }
    out.push({
      externalId: `eb:${key}`,
      oldId: !tx.entry_reference && tx.transaction_id ? `eb:${tx.transaction_id}` : undefined,
      date,
      amount,
      concept,
      raw: raw && raw !== concept ? raw : undefined,
      details: detailsOf(tx, b, mine),
    })
  }
  return out
}

/** Lo que el banco aún no ha asentado (una compra de hoy, una retención): se enseña, pero no cuenta. Lo último, primero. */
export function pendingOf(txs: EbTransaction[]): NonNullable<BankLink['pending']> {
  return txs
    .filter((tx) => tx.status === 'PDNG' || tx.status === 'HOLD')
    .flatMap((tx) => basics(tx) ?? [])
    .map(({ date, amount, concept }) => ({ date, amount, concept }))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 50)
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
  /** Cada cuenta de destino y cada mandato de un recibo, con la categoría que han tenido siempre (nada si han tenido varias). */
  peers: Map<string, { categoryId: string; n: number } | undefined>
}

/** Con qué se reconoce a quien está al otro lado: el mandato de un recibo es un contrato; su cuenta, casi. */
function peerKeys({ amount, details }: Pick<Movement, 'amount' | 'details'>): { key: string; enough: number }[] {
  const account = details?.peer?.account
  return [
    ...(details?.mandate && details.reference ? [{ key: `mandato|${details.reference}`, enough: 1 }] : []),
    ...(account ? [{ key: `${amount < 0 ? 'out' : 'in'}|${account}`, enough: 2 }] : []),
  ]
}
const known = new WeakMap<Categorizer['categories'], WeakMap<Movement[], Known>>()
function knownOf(c: Categorizer): Known {
  let byHistory = known.get(c.categories)
  if (!byHistory) known.set(c.categories, (byHistory = new WeakMap()))
  let k = byHistory.get(c.history)
  if (!k) {
    const returned = c.categories.find((x) => x.kind === 'transfer' && normalizeKey(x.name) === normalizeKey(REFUND_CATEGORY))
    const mute = new Set([c.fallback.expense, c.fallback.income, ...(returned ? [returned.id] : [])])
    const vague = vagueCategoryIds(c.categories)
    const shops = new Map<string, string>()
    const peers: Known['peers'] = new Map()
    for (const m of c.history) {
      if (!m.amount || mute.has(m.categoryId)) continue
      const shop = `${m.amount < 0 ? 'out' : 'in'}|${groupKey(m.concept)}`
      if (!shop.endsWith('|') && !shops.has(shop)) shops.set(shop, m.id)
      if (vague.has(m.categoryId)) continue
      for (const { key } of peerKeys(m)) {
        const prev = peers.get(key)
        const same = !peers.has(key) || prev?.categoryId === m.categoryId
        peers.set(key, same ? { categoryId: m.categoryId, n: (prev?.n ?? 0) + 1 } : undefined)
      }
    }
    k = { byId: new Map(c.categories.map((x) => [x.id, x])), mute, vague, shops, peers }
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

/** La que ha tenido siempre lo de esa misma cuenta o ese mismo recibo, si se repite lo bastante. */
function fromPeer(d: Pick<Draft, 'amount' | 'details'>, k: Known): Category | undefined {
  for (const { key, enough } of peerKeys(d)) {
    const p = k.peers.get(key)
    if (p && p.n >= enough) return k.byId.get(p.categoryId)
  }
  return undefined
}

/**
 * De dónde sale la categoría de un movimiento nuevo, de más a menos fiable:
 * 1. Si el IBAN del otro lado es de una cuenta tuya, es un traspaso, ponga lo que ponga.
 * 2. Tus reglas.
 * 3. La que tuvo ese concepto en el mismo sentido, si concreta algo: «Bizum enviados» no dice en qué, y si el concepto sí
 *    lo dice, vale más. Un traspaso heredado no vale para una compra (alguno se emparejó mal por tener el mismo importe).
 * 4. La que ha tenido siempre lo de ese mismo recibo o esa misma cuenta (el casero, aunque cada mes ponga otra cosa).
 * 5. Si entra dinero de un comercio, donde fueron sus compras: es una devolución y resta de ahí.
 * 6. La clasificación automática.
 */
function decide(d: Pick<Draft, 'concept' | 'amount' | 'details'>, c: Categorizer): { category?: Category; auto?: AutoCategory } {
  const k = knownOf(c)
  const way = d.amount < 0 ? 'out' : 'in'
  const sign: Kind = way === 'out' ? 'expense' : 'income'
  const byRule = k.byId.get(c.rules.categoryFor(d.concept, sign, d.amount) ?? '')
  const peer = fromPeer(d, k)
  const own = c.auto && c.fallback.transfer && isBetweenMine(d, c.auto.ctx) ? k.byId.get(c.fallback.transfer) : undefined
  if (own) return { category: [byRule, peer].find((x) => x?.kind === 'transfer') ?? own }
  if (byRule) return { category: byRule }
  const guess = c.auto && classify(d, c.auto.ctx)
  const found = fromHistory(d.concept, way, c, k)
  // De una compra nunca sale un ingreso; lo que entra sí puede ir a un gasto (resta de él).
  const fits = !!found && (way === 'in' || found.kind !== 'income')
  const doubtful = found?.id === c.fallback.transfer && (guess ? guess.kind === 'expense' : isCardPurchase(d.concept))
  const past = fits && !doubtful ? found : undefined
  if (past && !k.vague.has(past.id)) return { category: past }
  // Entre personas cada pago es por una cosa: si dice por cuál, vale más eso.
  if (peer && (way === 'in' || peer.kind !== 'income') && !(guess && !isVagueKey(guess.key) && isPersonal(d.concept))) return { category: peer }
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
  linked: { id: string; externalId: string; details?: BankDetails }[]
  /** Ya traídos de los que ahora se sabe algo más, o a los que el banco ha cambiado el identificador. */
  updated: { id: string; patch: Partial<Pick<Movement, 'externalId' | 'accountId' | 'details'>> }[]
  /** Ya traídos antes. */
  skipped: number
  /** Último día traído. */
  through?: ISODate
}

/** Lo que se sabía y lo que llega: lo nuevo manda y lo que ya no viene se queda. */
function mergeDetails(a: BankDetails | undefined, b: BankDetails | undefined): BankDetails | undefined {
  if (!a || !b) return b ?? a
  return { ...a, ...b, ...(a.peer && b.peer ? { peer: { ...a.peer, ...b.peer } } : {}) }
}

/** Lo que dice el banco de un movimiento cuyo concepto es tuyo: también lo que ponía él. */
const withText = (d: Draft, concept: string): BankDetails | undefined =>
  normalizeKey(d.raw ?? d.concept) === normalizeKey(concept) ? d.details : { ...d.details, text: d.raw ?? d.concept }

/** Lo que cambia en un movimiento ya guardado al volver a verlo en el banco. */
function refresh(m: Movement, d: Draft, accountId: string): SyncPlan['updated'][number] | undefined {
  const details = mergeDetails(m.details, m.source === 'bank' ? d.details : withText(d, m.concept))
  const patch: SyncPlan['updated'][number]['patch'] = {
    ...(m.externalId === d.externalId ? {} : { externalId: d.externalId }),
    // Se quedó sin cuenta al quitarla, y la has vuelto a conectar.
    ...(m.accountId ? {} : { accountId }),
    ...(JSON.stringify(details) === JSON.stringify(m.details) ? {} : { details }),
  }
  return Object.keys(patch).length ? { id: m.id, patch } : undefined
}

const cents = (n: number) => Math.round(n * 100)
const push = <K, V>(into: Map<K, V[]>, key: K, v: V) => {
  const list = into.get(key)
  if (list) list.push(v)
  else into.set(key, [v])
}

/** Lo que llega, repartido: lo que ya estaba (enlazado o completado) y lo que falta por guardar. */
export interface Fit extends Omit<SyncPlan, 'added'> {
  fresh: Draft[]
}

/**
 * Encaja lo que llega del banco con lo que ya hay. Lo ya traído no se repite: tiene el mismo identificador o, si el banco
 * se lo ha cambiado, el mismo día, importe y texto; solo se completan sus datos. Lo que coincide en importe y en fecha
 * (±3 días) con un movimiento sin banco que no sea de efectivo se considera el mismo: se enlaza en vez de duplicarlo. El
 * resto es nuevo; con `newFrom`, solo desde ese día.
 */
export function fit(drafts: Draft[], account: Pick<Account, 'id'>, existing: Movement[], accounts: Pick<Account, 'id' | 'kind'>[], newFrom: ISODate = ''): Fit {
  const cash = new Set(accounts.filter((a) => a.kind === 'cash').map((a) => a.id))
  const near = (m: Movement) => !m.accountId || m.accountId === account.id
  const inBatch = new Set(drafts.flatMap((d) => [d.externalId, d.oldId]))
  const byExternal = new Map<string, Movement[]>()
  /** Ya traídos cuyo identificador el banco no ha mandado esta vez. */
  const orphans = new Map<string, Movement[]>()
  // Candidatos a ser «el mismo» que uno del banco: sin id de banco, de esta cuenta o sin cuenta, y nunca de efectivo.
  const byCents = new Map<number, Movement[]>()
  for (const m of existing) {
    if (m.externalId) {
      push(byExternal, m.externalId, m)
      if (near(m) && !inBatch.has(m.externalId)) push(orphans, `${m.date}|${cents(m.amount)}`, m)
    } else if (near(m) && !(m.accountId && cash.has(m.accountId))) push(byCents, cents(m.amount), m)
  }
  const used = new Set<string>()
  // La referencia solo es única dentro de su cuenta: en otra, tiene que coincidir también lo demás.
  const brought = (d: Draft) =>
    [d.externalId, d.oldId]
      .flatMap((id) => (id && byExternal.get(id)) || [])
      .find((m) => m.accountId === account.id || (m.date === d.date && cents(m.amount) === cents(d.amount)))
  const sameText = (m: Movement, d: Draft) =>
    m.conceptKey === normalizeKey(d.concept) || normalizeKey(bankTextOf(m) ?? m.details?.text ?? '') === normalizeKey(d.raw ?? d.concept)
  const twin = (d: Draft) => orphans.get(`${d.date}|${cents(d.amount)}`)?.find((m) => !used.has(m.id) && sameText(m, d))
  const gap = (m: Movement, d: Draft) => Math.abs(toMs(m.date) - toMs(d.date))
  const done = new Set<string>()
  const out: Fit = { fresh: [], linked: [], updated: [], skipped: 0 }
  for (const d of drafts) {
    if (!out.through || d.date > out.through) out.through = d.date
    const repeated = done.has(d.externalId)
    done.add(d.externalId)
    const had = repeated ? undefined : (brought(d) ?? twin(d))
    if (had && !used.has(had.id)) {
      used.add(had.id)
      const change = refresh(had, d, account.id)
      if (change) out.updated.push(change)
    }
    if (repeated || had) {
      out.skipped++
      continue
    }
    if (d.date < newFrom) continue
    const same = (byCents.get(cents(d.amount)) ?? []).filter((m) => !used.has(m.id) && gap(m, d) <= 3 * DAY).sort((a, b) => gap(a, d) - gap(b, d))[0]
    if (same) {
      used.add(same.id)
      out.linked.push({ id: same.id, externalId: d.externalId, details: withText(d, same.concept) })
    } else out.fresh.push(d)
  }
  return out
}

/** Los movimientos nuevos, con la categoría de las reglas o de su historial. */
export function toMovements(fresh: Draft[], account: Pick<Account, 'id'>, existing: Movement[], cat: Categorizer, now = Date.now()): Movement[] {
  const notes = sharedNotes(existing)
  return fresh.map((d) => {
    const c = categorize(d, cat)
    return {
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
      ...(d.details ? { details: d.details } : {}),
    }
  })
}

/** Las dos cosas de una vez. */
export function reconcile(
  drafts: Draft[],
  account: Pick<Account, 'id'>,
  existing: Movement[],
  accounts: Pick<Account, 'id' | 'kind'>[],
  cat: Categorizer,
  now = Date.now(),
): SyncPlan {
  const { fresh, ...rest } = fit(drafts, account, existing, accounts)
  return { added: toMovements(fresh, account, existing, cat, now), ...rest }
}

type Mover = Pick<Movement, 'id' | 'date' | 'amount' | 'accountId' | 'kind' | 'concept' | 'notes' | 'bankText' | 'details' | 'peerAccountId' | 'peerGuess'>
/** Palabras de un movimiento entre cuentas, aunque no digan de quién. */
const MOVED = / (?:transferencias?|transf|transfer|trf|traspasos?|recarga|top up) /

/**
 * Traspasos entre tus propias cuentas (sale de una, entra en otra el mismo importe en ±3 días): si no, contarían como
 * gasto y como ingreso. Que coincida el importe no basta (pagas 50 € y ese día te mandan un Bizum de 50): tiene que
 * parecer un traspaso por alguno de los dos lados, y ninguno puede ser una compra, un Bizum o un pago a otra persona.
 * Lo que va a una cuenta virtual por su IBAN ya tiene su otro lado; si solo lo decía el texto, manda el de verdad.
 * Devuelve las parejas de ids; el lado que ya era una transferencia se queda en su categoría.
 */
export function internalTransfers(movements: Mover[], bankAccounts: Set<string>, ctx: AutoContext): [string, string][] {
  const mine = movements.filter((m) => m.amount && m.accountId && bankAccounts.has(m.accountId) && !(peerOf(m) && !m.peerGuess))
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
    if (o.kind !== 'transfer' || match.kind !== 'transfer' || peerOf(o) || peerOf(match)) pairs.push([o.id, match.id])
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
  iban?: string
  ibanMasked?: string
  /** Lo demás que dice el banco de ella: titular, tipo, límite… */
  info: AccountInfo
  currency: string
  identificationHash?: string
  /** Cuenta que ya existe en la app y es esta (al renovar o reconectar). */
  existingId?: string
}

/** Las cuentas de la sesión que se pueden leer, reconociendo las que ya tienes (por su huella estable o su IBAN). */
export function offeredAccounts(session: EbSession, accounts: Account[]): OfferedAccount[] {
  // Hay bancos que llaman a cada cuenta como a su titular: ni eso ni un nombre repetido distinguen nada.
  const unique = (key: 'name' | 'product', v?: string | null) =>
    v && !isPersonName(v) && session.accounts.filter((x) => x[key] === v).length === 1 ? v : undefined
  return session.accounts.flatMap((a) => {
    // Sin identificador no hay nada que pedir: está cerrada o bloqueada.
    if (!a.uid) return []
    const { iban, ...info } = accountInfo(a)
    const masked = maskIban(iban)
    const match = accounts.find(
      (x) =>
        x.bank &&
        x.bank.aspsp.name === session.aspsp.name &&
        ((a.identification_hash && x.bank.identificationHash === a.identification_hash) || (iban && ibansOf(x).some((i) => sameAccount(i, iban)))),
    )
    const fallbackName = `${session.aspsp.name}${masked ? ` ${masked.slice(-4)}` : ''}`
    return {
      uid: a.uid,
      name: unique('name', a.name) ?? unique('product', a.product) ?? fallbackName,
      iban,
      ibanMasked: masked,
      info,
      currency: realCurrency(a.currency) ?? 'EUR',
      identificationHash: a.identification_hash,
      existingId: match?.id,
    }
  })
}
