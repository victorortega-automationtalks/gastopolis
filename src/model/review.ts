import { peerOf } from './accounts'
import {
  AUTO_CATEGORIES,
  canBeRefund,
  classify,
  findCategory,
  isBetweenMine,
  isOwnMoney,
  isPersonal,
  isSomeoneElse,
  isToMe,
  isVagueKey,
  returnCategoryIds,
  vagueCategoryIds,
  words,
  type AutoCategory,
  type AutoContext,
} from './autocat'
import { groupKey, type CategoryOption } from './classify'
import { isCardPurchase } from './concept'
import { isRefundCategory } from './refunds'
import { compileRules, ruleMatcher } from './rules'
import { brandOf, narrowRules } from './ruleSuggest'
import { unpaired } from './transfers'
import type { Category, ClassifiedEntry, ISODate, Kind, Movement, Rule } from './types'

/**
 * Lo que ya tiene categoría pero no cuenta como debería: dinero que te devolvieron y sale como ingreso, dinero tuyo que
 * cambió de sitio, compras escondidas en traspasos… Aquí solo se propone, con lo que cambiaría en las cifras: nunca se
 * toca nada sin que lo aceptes, y por lo que decides dejar como está no se vuelve a preguntar.
 */

export type ReviewReason = 'returned' | 'own' | 'hidden' | 'rule' | 'mixed' | 'said'

/** En el orden en que se enseñan: primero lo que cambia los totales; luego, lo que solo cambia de categoría. */
export const REVIEW_REASONS: ReviewReason[] = ['returned', 'own', 'hidden', 'rule', 'mixed', 'said']

export interface ReviewItem {
  id: string
  reason: ReviewReason
  ids: string[]
  total: number
  /** Concepto del más reciente. */
  concept: string
  /** La categoría en la que están y la que les toca. */
  from: string
  option: CategoryOption
  /** La categoría entera deja de ser de ingreso: sus movimientos se quedan en ella y restan de los gastos. */
  turn?: boolean
  /** La regla demasiado amplia que los trajo aquí. */
  ruleId?: string
}

export interface NarrowedRule {
  id: string
  /** El texto que tiene y el que debería tener. */
  was: string
  pattern: string
}

export interface Review {
  items: ReviewItem[]
  rules: NarrowedRule[]
}

type Mv = Pick<Movement, 'id' | 'concept' | 'amount' | 'date' | 'categoryId' | 'details'> & Partial<Pick<Movement, 'kind' | 'accountId' | 'peerAccountId'>>
type Cat = Pick<Category, 'id' | 'name' | 'kind'>

/** Lo que nadie sabe dónde va: vuelve a Clasificar, para que lo digas tú. */
const UNSORTED: AutoCategory = { key: 'unsorted', name: 'Sin clasificar', kind: 'expense' }
/** Quien te paga tres meses o más no te está devolviendo una compra (salvo una casa de apuestas: eso son premios). */
const REGULAR_MONTHS = 3

const push = <K, V>(into: Map<K, V[]>, key: K, v: V) => {
  const list = into.get(key)
  if (list) list.push(v)
  else into.set(key, [v])
}
/** Lo que ya has decidido: lo que dejaste donde estaba y lo que pusiste tú en «Bizum enviados». */
export function keptIn(history: ClassifiedEntry[], categories: Cat[]): Set<string> {
  const bizum = findCategory(AUTO_CATEGORIES.bizumOut, categories)
  return new Set(history.flatMap((e) => (e.turned ? [] : e.items.filter((x) => x.categoryId === e.categoryId || e.categoryId === bizum).map((x) => x.id))))
}

/**
 * Qué propone cambiar de lo ya guardado. `reserveIds`: las categorías de lo que falta por clasificar, que se ve en
 * Clasificar y no aquí. `kept`: los movimientos que ya has decidido dejar donde están.
 */
export function reviewStored(movements: Mv[], categories: Cat[], rules: Rule[], ctx: AutoContext, reserveIds: string[], kept: Set<string> = new Set()): Review {
  const byId = new Map(categories.map((c) => [c.id, c]))
  const reserve = new Set(reserveIds)
  const returns = returnCategoryIds(categories)
  const vague = vagueCategoryIds(categories)
  const moves = findCategory(AUTO_CATEGORIES.ownTransfer, categories)
  const refunded = categories.find(isRefundCategory)?.id

  const guesses = new Map<string, AutoCategory | undefined>()
  const guessOf = ({ concept, amount, details }: Mv) => {
    if (isBetweenMine({ details }, ctx) || isToMe({ concept, details }, ctx)) return AUTO_CATEGORIES.ownTransfer
    const k = `${amount < 0 ? '-' : canBeRefund({ concept, amount }) ? '+' : '++'}${concept}`
    // Solo por el concepto: el tipo de comercio sirve para proponer algo donde no hay nada, no para corregir lo que ya pusiste.
    if (!guesses.has(k)) guesses.set(k, classify({ concept, amount }, ctx))
    return guesses.get(k)
  }
  const found = new Map<string, string | undefined>()
  const idOf = (auto: AutoCategory) => {
    if (!found.has(auto.key)) found.set(auto.key, findCategory(auto, categories))
    return found.get(auto.key)
  }
  const optionFor = (auto: AutoCategory): CategoryOption => {
    const id = idOf(auto)
    return id ? { categoryId: id, name: byId.get(id)!.name } : { auto, name: auto.name }
  }

  // Reglas de una palabra que se llevan más de la cuenta: con el nombre de tu pueblo, o con el de una marca que vende de todo.
  const wide = narrowRules(rules, movements).flatMap(({ id, pattern, place }) => {
    const r = rules.find((x) => x.id === id)!
    return r.enabled
      ? [{ id, was: r.pattern, pattern, place, categoryId: r.set.categoryId!, broad: ruleMatcher(r), exact: ruleMatcher({ matchType: 'contains', pattern }) }]
      : []
  })
  const taken = new Map<string, { ruleId: string; place: boolean }>()
  if (wide.length)
    for (const m of movements) {
      const r = wide.find((x) => x.categoryId === m.categoryId && x.broad(m.concept) && !x.exact(m.concept))
      if (!r) continue
      const guess = guessOf(m)
      if (guess ? idOf(guess) !== m.categoryId && (r.place || guess.kind === 'expense') : r.place) taken.set(m.id, { ruleId: r.id, place: r.place })
    }
  // Las demás reglas las respetamos: si alguna lo mandó ahí, es que lo quieres ahí.
  const mine = compileRules(
    rules.filter((r) => !wide.some((x) => x.id === r.id)),
    categories,
  )
  const byRule = (m: Mv) => mine.categoryFor(m.concept, m.amount < 0 ? 'expense' : 'income', m.amount) === m.categoryId

  // De cada comercio, dónde van sus compras. De cada marca con cosas distintas, dónde están de verdad las suyas.
  const shops = new Map<string, Map<string, number>>()
  const brands = new Set<string>()
  const payers = new Map<string, Set<string>>()
  const payer = (m: Mv) => `${m.categoryId}|${groupKey(m.concept)}`
  for (const m of movements) {
    const c = byId.get(m.categoryId)
    if (!c || !m.amount) continue
    if (m.amount > 0 && c.kind === 'income') payers.set(payer(m), (payers.get(payer(m)) ?? new Set()).add(m.date.slice(0, 7)))
    if (m.amount > 0 || c.kind !== 'expense' || reserve.has(c.id) || vague.has(c.id) || taken.has(m.id)) continue
    const key = groupKey(m.concept)
    if (key && !isPersonal(m.concept)) {
      const n = shops.get(key) ?? new Map<string, number>()
      shops.set(key, n.set(c.id, (n.get(c.id) ?? 0) + 1))
    }
    const brand = brandOf(m.concept)
    const guess = brand && guessOf(m)
    if (guess && idOf(guess) === c.id) brands.add(`${brand}|${c.id}`)
  }
  const shopOf = (m: Mv): CategoryOption | undefined => {
    if (isPersonal(m.concept)) return undefined
    const best = [...(shops.get(groupKey(m.concept)) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0]
    return best ? { categoryId: best, name: byId.get(best)!.name } : undefined
  }
  /** Lo que dice el concepto o, si es de un comercio al que compras, donde van sus compras. */
  const spentIn = (m: Mv): CategoryOption | undefined => {
    const guess = guessOf(m)
    if (guess?.kind === 'expense' && !isVagueKey(guess.key)) return optionFor(guess)
    return m.amount < 0 || canBeRefund(m) ? shopOf(m) : undefined
  }

  // Comercios a los que has pagado con tarjeta: lo suyo no es un traspaso, se pague como se pague.
  const carded = new Set(movements.filter((m) => m.amount < 0 && isCardPurchase(m.concept) && !isPersonal(m.concept)).map((m) => groupKey(m.concept)))
  const isShop = (m: Mv) => isCardPurchase(m.concept) || (!isPersonal(m.concept) && carded.has(groupKey(m.concept)))
  const alone = new Set(refunded ? unpaired(movements.filter((m) => m.categoryId === refunded)).map((m) => m.id) : [])

  const place = (m: Mv, c: Cat): Pick<ReviewItem, 'reason' | 'option' | 'ruleId'> | undefined => {
    const guess = guessOf(m)
    const stray = taken.get(m.id)
    if (stray) return { reason: stray.place ? 'rule' : 'mixed', option: optionFor(guess ?? UNSORTED), ruleId: stray.ruleId }
    if (c.kind !== 'transfer' && guess?.kind === 'transfer' && (isBetweenMine(m, ctx) || (isToMe(m, ctx) && !byRule(m)) || isOwnMoney(m.concept, ctx)))
      return { reason: 'own', option: optionFor(guess) }

    if (c.kind === 'transfer') {
      const unknown = m.amount < 0 ? UNSORTED : AUTO_CATEGORIES.refunds
      // Una compra devuelta a la que le falta la otra mitad no se anula con nada.
      if (c.id === refunded) return alone.has(m.id) ? { reason: 'hidden', option: spentIn(m) ?? optionFor(unknown) } : undefined
      if (c.id !== moves || guess?.kind === 'transfer' || byRule(m)) return undefined
      if (guess || isShop(m)) return { reason: 'hidden', option: spentIn(m) ?? optionFor(guess ?? unknown) }
      return isSomeoneElse(m.concept, ctx)
        ? { reason: 'hidden', option: optionFor(m.amount < 0 ? AUTO_CATEGORIES.bizumOut : AUTO_CATEGORIES.bizumIn) }
        : undefined
    }

    if (returns.has(c.id)) {
      if (m.amount < 0 || byRule(m)) return undefined
      const option = spentIn(m)
      if (option) return { reason: c.kind === 'income' ? 'returned' : 'said', option }
      // Lo que has vendido, o unos intereses, sí es un ingreso: que no se quede con lo que resta.
      return guess?.kind === 'income' && guess.key !== AUTO_CATEGORIES.work.key ? { reason: 'mixed', option: optionFor(guess) } : undefined
    }

    if (c.kind === 'income') {
      const option = spentIn(m)
      if (m.amount < 0 || !option || guess?.kind !== 'expense' || !canBeRefund(m)) return undefined
      return guess.key === AUTO_CATEGORIES.betting.key || (payers.get(payer(m))?.size ?? 0) < REGULAR_MONTHS ? { reason: 'returned', option } : undefined
    }

    if (!guess || isVagueKey(guess.key) || idOf(guess) === c.id) return undefined
    // «Bizum enviados» dice cómo se pagó, no en qué: si el concepto lo dice, mejor ahí.
    if (vague.has(c.id)) return byRule(m) ? undefined : { reason: 'said', option: optionFor(guess) }
    const brand = m.amount < 0 && guess.kind === 'expense' ? brandOf(m.concept) : undefined
    return brand && brands.has(`${brand}|${c.id}`) && !byRule(m) ? { reason: 'mixed', option: optionFor(guess) } : undefined
  }

  const items = new Map<string, ReviewItem>()
  const latest = new Map<string, ISODate>()
  const add = (m: Mv, id: string, item: Pick<ReviewItem, 'reason' | 'option' | 'from' | 'turn' | 'ruleId'>) => {
    const it = items.get(id) ?? { id, ...item, ids: [], total: 0, concept: m.concept }
    it.ids.push(m.id)
    it.total += m.amount
    if (m.date > (latest.get(id) ?? '')) {
      it.concept = m.concept
      latest.set(id, m.date)
    }
    items.set(id, it)
  }
  const settled = new Set<string>()
  const rest = new Map<string, Mv[]>()
  for (const m of movements) {
    const c = byId.get(m.categoryId)
    // Lo que va a una cuenta virtual tuya es un traspaso y no hay nada que revisar.
    if (!c || !m.amount || reserve.has(c.id) || peerOf({ ...m, kind: c.kind })) continue
    if (kept.has(m.id)) {
      settled.add(c.id)
      continue
    }
    const p = place(m, c)
    const target = p?.option.categoryId ?? p?.option.auto?.key
    if (p && target !== c.id) add(m, [p.reason, c.id, target, groupKey(m.concept) || words(m.concept).trim() || m.concept].join('|'), { ...p, from: c.id })
    else if (c.kind === 'income' && returns.has(c.id)) push(rest, c.id, m)
  }
  // Lo que no dice de qué era se queda donde está, pero restando: esa categoría deja de ser de ingreso.
  for (const id of returns) {
    const c = byId.get(id)!
    if (c.kind !== 'income' || settled.has(id)) continue
    for (const m of rest.get(id) ?? []) add(m, `turn|${id}`, { reason: 'returned', from: id, option: { categoryId: id, name: c.name }, turn: true })
  }
  const list = [...items.values()].map((it) => ({ ...it, total: Math.round(it.total * 100) / 100 }))
  const used = new Set(list.map((it) => it.ruleId))
  return {
    items: list.sort((a, b) => b.ids.length - a.ids.length || Math.abs(b.total) - Math.abs(a.total)),
    rules: wide.filter((r) => used.has(r.id)).map(({ id, was, pattern }) => ({ id, was, pattern })),
  }
}

/** Las propuestas que van a la misma categoría por lo mismo: una línea. */
export interface ReviewLine extends Pick<ReviewItem, 'reason' | 'option' | 'turn'> {
  id: string
  /** De qué categorías salen, primero la que más pone. */
  from: string[]
  items: ReviewItem[]
  count: number
  total: number
}

export function reviewLines(items: ReviewItem[]): ReviewLine[] {
  const lines = new Map<string, ReviewLine>()
  const sources = new Map<string, Map<string, number>>()
  for (const it of items) {
    const id = [it.reason, it.turn ? `turn:${it.from}` : (it.option.categoryId ?? it.option.auto!.key)].join('|')
    const l = lines.get(id) ?? { id, reason: it.reason, from: [], option: it.option, turn: it.turn, items: [], count: 0, total: 0 }
    l.items.push(it)
    l.count += it.ids.length
    l.total += it.total
    lines.set(id, l)
    const from = sources.get(id) ?? new Map<string, number>()
    sources.set(id, from.set(it.from, (from.get(it.from) ?? 0) + it.ids.length))
  }
  for (const l of lines.values()) l.from = [...sources.get(l.id)!].sort((a, b) => b[1] - a[1]).map(([id]) => id)
  return [...lines.values()].sort((a, b) => b.count - a.count || Math.abs(b.total) - Math.abs(a.total))
}

/** Lo que se ha elegido para cada propuesta (por su id): nada, lo propuesto; vacío, dejarlo donde está; un id, otra categoría. */
export type ReviewChoices = Record<string, string>

export interface ReviewMove {
  ids: string[]
  from: string
  /** A dónde van. Si es `from`, se quedan donde están y no se vuelve a preguntar. */
  categoryId?: string
  /** O la que hay que crear. */
  auto?: AutoCategory
}

export interface ReviewPlan {
  moves: ReviewMove[]
  /** Categorías de ingreso que pasan a ser de gasto sin cambiar ningún importe: lo que hay en ellas resta. */
  turns: { id: string; ids: string[] }[]
  /** Reglas demasiado amplias, con su texto nuevo. */
  rules: Pick<NarrowedRule, 'id' | 'pattern'>[]
}

/** Lo que se va a hacer con lo elegido. */
export function reviewPlan({ items, rules }: Review, chosen: ReviewChoices = {}): ReviewPlan {
  const moves = new Map<string, ReviewMove>()
  const turns = new Map<string, string[]>()
  const narrow = new Set<string>()
  for (const it of items) {
    const pick = chosen[it.id]
    const stays = pick === '' || pick === it.from
    if (it.turn && !stays) {
      turns.set(it.from, it.ids)
      continue
    }
    if (it.ruleId && !stays) narrow.add(it.ruleId)
    const categoryId = stays ? it.from : pick || it.option.categoryId
    const k = `${it.from}|${categoryId ?? it.option.auto!.key}`
    const m = moves.get(k) ?? { ids: [], from: it.from, ...(categoryId ? { categoryId } : { auto: it.option.auto }) }
    m.ids.push(...it.ids)
    moves.set(k, m)
  }
  return {
    moves: [...moves.values()],
    turns: [...turns].map(([id, ids]) => ({ id, ids })),
    rules: rules.filter((r) => narrow.has(r.id)).map(({ id, pattern }) => ({ id, pattern })),
  }
}

/** Cuántos movimientos cambian con ese plan (los que se quedan como están no cuentan). */
export const reviewCount = (p: ReviewPlan) =>
  p.moves.reduce((n, m) => n + (m.categoryId === m.from ? 0 : m.ids.length), 0) + p.turns.reduce((n, t) => n + t.ids.length, 0)

export interface Effect {
  /** Gastos e ingresos del periodo, en positivo, como están y como quedarían. */
  before: { expense: number; income: number }
  after: { expense: number; income: number }
}

/** Qué cambiaría en las cifras desde `since` con ese plan. */
export function reviewEffect(
  movements: Pick<Movement, 'id' | 'date' | 'kind' | 'amount' | 'categoryId'>[],
  categories: Pick<Category, 'id' | 'kind'>[],
  since: ISODate,
  plan: ReviewPlan,
): Effect {
  const kindOf = new Map(categories.map((c) => [c.id, c.kind]))
  for (const t of plan.turns) kindOf.set(t.id, 'expense')
  const target = new Map<string, Kind | undefined>()
  for (const m of plan.moves) for (const id of m.ids) target.set(id, m.categoryId ? kindOf.get(m.categoryId) : m.auto!.kind)
  const before = { expense: 0, income: 0 }
  const after = { expense: 0, income: 0 }
  const add = (into: typeof before, kind: Kind | undefined, amount: number) => {
    if (kind === 'expense') into.expense -= amount
    else if (kind === 'income') into.income += amount
  }
  for (const m of movements) {
    if (m.date < since) continue
    add(before, m.kind, m.amount)
    add(after, target.get(m.id) ?? kindOf.get(m.categoryId) ?? m.kind, m.amount)
  }
  return { before, after }
}
