import { normalizeKey } from '../lib/text'
import { ibansOf, peerOf } from './accounts'
import { isFromBank } from './aggregate'
import { isPersonName } from './autocat'
import { displayName } from './concept'
import { bankOf, ibanIn, maskIban, sameAccount } from './iban'
import { isRefundCategory } from './refunds'
import { ruleMatcher } from './rules'
import { rulePattern } from './ruleSuggest'
import { oneSided, otherSide, TRANSFER_DAYS } from './transfers'
import type { Account, Category, ISODate, Kind, Movement } from './types'

/**
 * Cuentas virtuales: las que no se pueden conectar (Monzo, B100 sin Abanca, una hucha). Cuentan como las demás: un traspaso
 * que sale de tu banco hacia una de ellas es un solo movimiento que se ve en las dos, así que su saldo sube sin apuntar
 * nada. Se reconocen por el IBAN del otro lado, que no engaña, o por lo que pone el concepto.
 */

type Seen = Pick<Movement, 'concept' | 'notes' | 'bankText' | 'details' | 'accountId'>

const textOf = (m: Seen) => [m.concept, m.bankText ?? m.notes, m.details?.text, m.details?.peer?.name].filter(Boolean).join(' · ')

/** La cuenta del otro lado: la que dice el banco o, si no, la que venga escrita en el texto. `mine`: las tuyas conectadas. */
export const accountOfPeer = (m: Seen, mine: string[] = []): string | undefined => m.details?.peer?.account ?? ibanIn(textOf(m), mine)

/** IBAN de tus cuentas conectadas, enteros o tapados. */
export const bankIbans = (accounts: Pick<Account, 'bank' | 'match'>[]) => accounts.filter((a) => a.bank).flatMap(ibansOf)

export interface Recognised {
  account: Account
  /** Lo dice el IBAN. Si no, solo lo sugiere el texto. */
  sure: boolean
}

const wordsIn = (s: string): string[] => normalizeKey(s).match(/[a-z0-9ñ]+/g) ?? []

/**
 * A qué IBAN va siempre lo que pone un traspaso. Lo dicen los que lo traen y vale para los que no: los de antes de la 0.29, que
 * solo guardaban el concepto, o si un banco no siempre lo manda. Fuera lo que va a varios sitios y el nombre de quien lo
 * recibe, sin más: el tuyo lo ponen los de todas tus cuentas.
 */
function ibanByWords(movements: Mv[], mine: string[]): Map<string, string> {
  const seen = new Map<string, string | null>()
  for (const m of movements) {
    const iban = m.kind === 'transfer' ? accountOfPeer(m, mine) : undefined
    const words = iban && ownWords(m.concept)
    if (!words) continue
    const name = m.details?.peer?.name ?? words
    const isName = isPersonName(name) && wordsIn(words).every((w) => /\d/.test(w) || wordsIn(name).includes(w))
    const was = seen.get(words)
    seen.set(words, !isName && (was === undefined || (was && sameAccount(was, iban))) ? iban : null)
  }
  return new Map([...seen].filter((x): x is [string, string] => !!x[1]))
}

/**
 * De qué cuenta tuya es el otro lado de un movimiento: por su IBAN (también las conectadas) o, en las demás, por el texto.
 * `movements`: todos, para reconocer un traspaso sin IBAN por lo que ponen los que sí lo llevan.
 */
export function recogniser(accounts: Account[], movements: Mv[] = []): (m: Seen & { kind?: Kind }) => Recognised | undefined {
  const mine = bankIbans(accounts)
  const open = accounts.filter((a) => a.bank || !a.archived).map((account) => ({ account, ibans: ibansOf(account) }))
  const byIban = open.filter((x) => x.ibans.length)
  const byWords = open
    .filter((x) => !x.account.bank && x.account.match?.words?.length)
    .map((x) => ({ ...x, tests: x.account.match!.words!.map((pattern) => ruleMatcher({ matchType: 'contains', pattern })) }))
  if (!byIban.length && !byWords.length) return () => undefined
  let told: Map<string, string> | undefined
  return (m) => {
    const other = (x: { account: Account }) => x.account.id !== m.accountId
    const at = (iban?: string) => (iban ? byIban.find((x) => other(x) && x.ibans.some((i) => sameAccount(i, iban))) : undefined)
    const iban = accountOfPeer(m, mine)
    const exact = at(iban)
    if (exact) return { account: exact.account, sure: true }
    // Si se sabe el IBAN de los dos y no es el mismo, va a otro sitio aunque el texto se parezca.
    const text = byWords.length ? textOf(m) : ''
    const hit = byWords.find((x) => other(x) && !(iban && x.ibans.length) && x.tests.some((t) => t(text)))
    if (hit) return { account: hit.account, sure: false }
    const words = !iban && m.kind === 'transfer' && byIban.length ? ownWords(m.concept) : undefined
    const alike = words ? at((told ??= ibanByWords(movements, mine)).get(words)) : undefined
    return alike && { account: alike.account, sure: false }
  }
}

/** La categoría de un traspaso: ahorro o solo mover dinero (`isSaving`). Si ya tiene otra de traspaso, la que le pusiste, se queda. */
export function transferCategory(current: Pick<Category, 'id' | 'kind'> | undefined, saving: boolean, ids: { own: string; savings: string }): string {
  if (current?.kind === 'transfer' && current.id !== ids.own && current.id !== ids.savings) return current.id
  return saving ? ids.savings : ids.own
}

export interface Link {
  id: string
  accountId: string
  /** Solo lo sugiere el texto. */
  guess: boolean
  /** Su otro lado ya está apuntado en esa cuenta y es este: cada uno cuenta en la suya. */
  twin?: string
}

type Mv = Seen & Pick<Movement, 'id' | 'date' | 'amount' | 'kind' | 'categoryId' | 'source' | 'peerAccountId' | 'peerGuess' | 'twinId'>

const cents = (n: number) => Math.round(n * 100)
const daysApart = (a: ISODate, b: ISODate) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000

/**
 * Dice de cada uno si su otro lado ya está apuntado en la cuenta a la que va (a mano, importado de ella): el mismo importe al
 * revés y en días cercanos, uno a uno y primero los más próximos. Lo importado vale aunque aún no diga que es un traspaso.
 */
export function withTwins(links: Link[], movements: Mv[]): Link[] {
  const targets = new Set(links.map((l) => l.accountId))
  const asked = new Set(links.map((l) => l.id))
  // El que ya es el otro lado de alguno no lo es de otro.
  const taken = new Set(movements.filter((m) => m.twinId && !asked.has(m.id) && m.kind === 'transfer' && !peerOf(m)).map((m) => m.twinId))
  const written = new Map<string, Mv[]>()
  for (const w of movements) {
    if (taken.has(w.id)) continue
    if (!w.accountId || !targets.has(w.accountId) || peerOf(w) || (w.kind !== 'transfer' && w.source !== 'import')) continue
    const key = `${w.accountId}|${cents(w.amount)}`
    written.set(key, [...(written.get(key) ?? []), w])
  }
  if (!written.size) return links
  const byId = new Map(movements.map((m) => [m.id, m]))
  const pairs = links.flatMap(({ id, accountId, guess }) => {
    const m = byId.get(id)
    const same = (m && written.get(`${accountId}|${cents(-m.amount)}`)) ?? []
    return same
      .map((w) => ({ id, twin: w.id, gap: m!.twinId === w.id ? -1 : daysApart(w.date, m!.date), ok: !guess || w.kind === 'transfer' }))
      .filter((p) => p.ok && p.gap <= TRANSFER_DAYS)
  })
  const twins = new Map<string, string>()
  const used = new Set<string>()
  for (const { id, twin } of pairs.sort((a, b) => a.gap - b.gap)) {
    if (twins.has(id) || used.has(twin)) continue
    twins.set(id, twin)
    used.add(twin)
  }
  return links.map((l) => (twins.has(l.id) ? { ...l, twin: twins.get(l.id) } : l))
}

/** Las cuentas sin banco que se saben reconocer: con algún IBAN o texto puesto. */
const findable = (accounts: Account[]) => accounts.some((a) => !a.bank && !a.archived && (a.match?.ibans?.length || a.match?.words?.length))

/**
 * Qué movimientos son traspasos con una de tus cuentas sin banco y aún no lo dicen. Por IBAN, cualquiera; por el texto,
 * solo los que ya son traspasos sin otro lado a la vista o siguen sin clasificar (`reserve`). Los que ya lo tienen apuntado
 * allí llevan `twin`. `only`: mirar solo esos (los demás siguen valiendo como el otro lado).
 */
export function findLinks(movements: Mv[], accounts: Account[], reserve: string[] = [], only?: Set<string>): Link[] {
  if (!findable(accounts) || only?.size === 0) return []
  const find = recogniser(accounts, movements)
  const manual = new Set(accounts.filter((a) => !a.bank).map((a) => a.id))
  const isMine = (m: Mv) => !!m.accountId && manual.has(m.accountId)
  const alone = new Set(oneSided(movements.filter((m) => m.kind === 'transfer' && !peerOf(m))).map((m) => m.id))
  // De los que no se miran, solo los que pueden ser ya el otro lado de algo apuntado: ese ya no le toca a uno nuevo.
  const written = only && new Set(movements.filter(isMine).map((m) => cents(-m.amount)))
  const out: Link[] = []
  for (const m of movements) {
    if (!m.amount || isMine(m) || (only && !only.has(m.id) && !written!.has(cents(m.amount)))) continue
    // Lo que has dicho tú no se toca: la cuenta que le pusiste, que no fuera ninguna o que no es un traspaso.
    if (m.peerAccountId === undefined ? m.twinId && m.kind !== 'transfer' : !(peerOf(m) && m.peerGuess)) continue
    const hit = find(m)
    if (!hit || hit.account.bank || peerOf(m) === hit.account.id) continue
    if (hit.sure || (m.kind === 'transfer' ? alone.has(m.id) : reserve.includes(m.categoryId)))
      out.push({ id: m.id, accountId: hit.account.id, guess: !hit.sure })
  }
  const twinOf = new Map(movements.map((m) => [m.id, m.twinId]))
  return withTwins(out, movements).filter((l) => (!only || only.has(l.id)) && (!l.twin || l.twin !== twinOf.get(l.id)))
}

/**
 * Lo que apuntas a mano, cuando tu banco ya lo había traído: es el mismo traspaso y no se repite. Si aún no se sabía a qué
 * cuenta iba, en días cercanos; si ya se sabía, ese mismo día (otro igual es otro).
 */
export function alreadyBrought(
  typed: Pick<Movement, 'amount' | 'date' | 'accountId' | 'peerAccountId'>,
  movements: Movement[],
  reserve: string[],
): Movement | undefined {
  const { accountId, peerAccountId: peer } = typed
  const fits = (x: Movement): boolean => {
    if (!isFromBank(x) || x.peerAccountId === '') return false
    const to = peerOf(x)
    // «De otra cuenta a esta»: lo mismo, dicho desde ella.
    if (to && !peer && to === accountId) return cents(x.amount) === cents(-typed.amount) && x.date === typed.date
    if (x.accountId !== accountId || cents(x.amount) !== cents(typed.amount)) return false
    if (to) return to === peer && x.date === typed.date
    if (daysApart(x.date, typed.date) > TRANSFER_DAYS || (x.kind !== 'transfer' && !reserve.includes(x.categoryId))) return false
    const other = peer && otherSide(x, movements)
    return !other || other.accountId === peer
  }
  return movements.filter(fits).sort((a, b) => daysApart(a.date, typed.date) - daysApart(b.date, typed.date))[0]
}

/** Los que solo estaban asociados a una cuenta por algo que le has quitado (un IBAN, un texto). Los que asociaste a mano se quedan. */
export function lostLinks(movements: Mv[], accounts: Account[], before: Account): string[] {
  const had = recogniser(
    accounts.map((a) => (a.id === before.id ? before : a)),
    movements,
  )
  const has = recogniser(accounts, movements)
  return movements.filter((m) => peerOf(m) === before.id && had(m)?.account.id === before.id && has(m)?.account.id !== before.id).map((m) => m.id)
}

/** Qué hay al otro lado de un traspaso, para decirlo y para reconocerlo. */
export interface Place {
  label: string
  /** De qué banco es, si se sabe: es como se llamará esa cuenta aquí. */
  bank?: string
  /** A nombre de quién, si lo dice el banco y no está ya en `label`. */
  holder?: string
  /** Cómo reconocerlo: por su IBAN o por lo que pone el concepto. Sin ninguno, solo se puede decir uno a uno. */
  iban?: string
  words?: string
}

/** `mine`: los IBAN de las tuyas conectadas. */
export function placeOf(m: Seen, mine: string[] = []): Place {
  const { iban, words } = signOf(m, mine)
  const name = m.details?.peer?.name ?? displayName(m.concept)
  if (!iban) return { label: name, words }
  const bank = bankOf(iban, m.details?.peer?.bank)
  return { label: `${bank ?? name} · ${maskIban(iban)}`, bank, holder: bank ? name : undefined, iban }
}

/** Cómo llamar a una cuenta a la que ya mandas dinero: como su banco o, si no se sabe, por lo que pone. */
export const placeName = ({ bank, iban, label }: Place): string => bank ?? (iban ? '' : label)

/** Un sitio al que mandas dinero (o del que te vuelve) y que la app no ve: puede ser una cuenta tuya sin conectar. */
export interface Destination extends Place {
  key: string
  ids: string[]
  /** Lo que ha salido hacia allí (negativo) menos lo que ha vuelto. */
  net: number
  last: ISODate
}

/** Lo que pone cualquier traspaso: no dice a qué cuenta va. */
const GENERIC = new Set(
  (
    'transferencia transferencias transf trf transfer transfers traspaso traspasos pago pagos payment orden ordenes envio envios enviada enviado emitida emitido recibida recibido inmediata inmediato ' +
    'instantanea instantaneo periodica periodico programada programado permanente automatica automatico interna interno internas internos nacional internacional sepa online movil web app bizum ' +
    'cuenta cuentas cta propia propias propio propios otra otro otras otros entidad entidades banco favor concepto ordenante beneficiario mensual mes dinero importe saldo ingreso ingresos abono cargo movimiento ' +
    'mi mis tu tus su entre desde hacia para por con sin en a al de del la el los las y e o un una to from by for the my own between account top up eur euro euros ' +
    'enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre ene feb mar abr may jun jul ago sep sept oct nov dic'
  ).split(' '),
)

/**
 * Lo que un concepto dice de suyo, para reconocer a los que lleguen: «Transferencia a Hucha Norte» → «hucha norte». Siempre
 * un trozo literal. Nada si solo dice que es un traspaso: con «transferencia» la cuenta se llevaría todas.
 */
export function ownWords(concept: string): string | undefined {
  const key = normalizeKey(concept)
  // Un cajero se reconoce por serlo, no por su calle.
  const cash = /(?:^|[^a-z])(cajero|reintegro|atm)(?![a-z])/.exec(key)?.[1]
  if (cash) return cash
  const name = normalizeKey(displayName(concept))
  // Si en medio hay códigos que cambian cada vez, basta con cómo empieza.
  const text = key.includes(name) ? name : (rulePattern(concept) ?? key)
  const own = [...text.matchAll(/[a-z0-9ñ]+/g)].filter((t) => /[a-zñ]/.test(t[0]) && !GENERIC.has(t[0]))
  if (!own.length) return undefined
  const last = own[own.length - 1]
  const words = text.slice(own[0].index, last.index + last[0].length)
  return words.length >= 3 ? words : undefined
}

/** Con qué reconocer a dónde va un movimiento: su IBAN o, si no se sabe, lo que pone. `mine`: las tuyas conectadas. */
export function signOf(m: Seen, mine: string[] = []): { iban?: string; words?: string } {
  const iban = accountOfPeer(m, mine)
  return iban ? { iban } : { words: ownWords(m.concept) }
}

/** Traspasos sin el otro lado, juntos por cuenta de destino. Primero los que más se repiten. */
export function destinations(movements: Mv[], accounts: Account[], categories: Pick<Category, 'id' | 'name' | 'kind'>[]): Destination[] {
  const manual = new Set(accounts.filter((a) => !a.bank).map((a) => a.id))
  const mine = bankIbans(accounts)
  const away = new Set(categories.filter((c) => c.kind === 'transfer' && !isRefundCategory(c)).map((c) => c.id))
  const told = ibanByWords(movements, mine)
  const groups = new Map<string, Destination>()
  for (const m of oneSided(movements.filter((m) => m.kind === 'transfer' && away.has(m.categoryId) && !peerOf(m)))) {
    if (m.accountId && manual.has(m.accountId)) continue
    const place = placeOf(m, mine)
    const iban = place.iban ?? told.get(place.words ?? '')
    if (iban && mine.some((i) => sameAccount(i, iban))) continue
    const key = iban ?? place.words ?? normalizeKey(displayName(m.concept))
    const g = groups.get(key) ?? { ...place, key, ids: [], net: 0, last: '' }
    g.ids.push(m.id)
    g.net = Math.round((g.net + m.amount) * 100) / 100
    // Se le llama como la última vez que se supo su IBAN o, si no se sabe, como la última.
    const better = !place.iban === !g.iban ? m.date > g.last : !!place.iban
    if (better) Object.assign(g, { words: undefined }, place)
    if (m.date > g.last) g.last = m.date
    groups.set(key, g)
  }
  return [...groups.values()].sort((a, b) => b.ids.length - a.ids.length || Math.abs(b.net) - Math.abs(a.net))
}
