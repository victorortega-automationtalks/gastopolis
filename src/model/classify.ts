import { AUTO_CATEGORIES, autoContext, canBeRefund, classify, findCategory, isPersonal, words, type AutoCategory, type AutoContext } from './autocat'
import { isCardPurchase } from './concept'
import { rulePattern, sharedWords } from './ruleSuggest'
import type { Category, Kind, Movement, Rule } from './types'

/**
 * Clasificar: lo que sigue en «Sin clasificar» agrupado por comercio, con su categoría ya propuesta cuando se sabe. Lo
 * seguro se acepta de golpe; lo demás se elige con un toque. Al clasificar se crea una regla para que los que lleguen
 * después ya vengan clasificados.
 */

type Mv = Pick<Movement, 'id' | 'concept' | 'amount' | 'date' | 'categoryId'> & Partial<Pick<Movement, 'details'>>

/** Clave que agrupa conceptos parecidos: el texto de la regla si lo hay; si no, el concepto entero. Sin símbolos. */
export function groupKey(concept: string): string {
  const pattern = rulePattern(concept)
  if (pattern) return words(pattern).trim()
  return words(concept)
    .replace(/\b\w*\d\w*\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export interface ConceptGroup {
  key: string
  kind: 'expense' | 'income'
  ids: string[]
  total: number
  /** Conceptos tal cual, los más repetidos primero. */
  samples: string[]
  from: string
  to: string
  /** La regla que se crea al clasificar, para los que lleguen después (si hay un texto fiable). */
  rule?: Pick<Rule, 'matchType' | 'pattern'>
  /** Lo que dice de ellos el banco, si en todos es lo mismo: qué vende el comercio, qué operación es o a qué cuenta va. */
  codes: { mcc?: string; op?: string; account?: string }
}

/** ¿Falta por clasificar? Lo de 0 € (comprobaciones de tarjeta) no cuenta: no hay gasto ni ingreso que clasificar. */
export const isPending = (m: Pick<Movement, 'categoryId' | 'amount'>, reserve: Set<string>) => reserve.has(m.categoryId) && m.amount !== 0

/** Lo que sigue en las categorías de reserva, agrupado y ordenado por cuántos movimientos arregla cada grupo. */
export function pendingGroups(movements: Mv[], reserveIds: string[]): ConceptGroup[] {
  const reserve = new Set(reserveIds)
  const shared = sharedWords(movements.map((m) => m.concept))
  type Seen = Record<keyof ConceptGroup['codes'], Set<string>>
  const groups = new Map<string, Omit<ConceptGroup, 'codes'> & { counts: Map<string, number>; seen: Seen }>()
  for (const m of movements) {
    if (!isPending(m, reserve)) continue
    const kind = m.amount < 0 ? 'expense' : 'income'
    // Un concepto sin letras («?», solo números) no identifica a un comercio, pero también hay que poder clasificarlo.
    const key = groupKey(m.concept) || m.concept.trim() || '?'
    const k = `${kind}|${key}`
    const g = groups.get(k) ?? {
      key,
      kind,
      ids: [] as string[],
      total: 0,
      samples: [] as string[],
      from: m.date,
      to: m.date,
      counts: new Map<string, number>(),
      seen: { mcc: new Set<string>(), op: new Set<string>(), account: new Set<string>() },
    }
    g.ids.push(m.id)
    g.total += m.amount
    g.counts.set(m.concept, (g.counts.get(m.concept) ?? 0) + 1)
    if (m.date < g.from) g.from = m.date
    if (m.date > g.to) g.to = m.date
    const d = m.details
    if (d?.mcc) g.seen.mcc.add(d.mcc)
    if (d?.op?.sub) g.seen.op.add(d.op.sub)
    if (d?.peer?.account) g.seen.account.add(d.peer.account)
    groups.set(k, g)
  }
  const only = (s: Set<string>) => (s.size === 1 ? [...s][0] : undefined)
  return [...groups.values()]
    .map(({ counts, seen, ...g }) => {
      const samples = [...counts].sort((a, b) => b[1] - a[1]).map(([c]) => c)
      const pattern = rulePattern(samples[0], shared)
      const rule: ConceptGroup['rule'] = pattern
        ? { matchType: 'contains', pattern }
        : samples.length === 1
          ? { matchType: 'equals', pattern: samples[0] }
          : undefined
      const codes = { mcc: only(seen.mcc), op: only(seen.op), account: only(seen.account) }
      return { ...g, total: Math.round(g.total * 100) / 100, samples, rule, codes }
    })
    .sort((a, b) => b.ids.length - a.ids.length || Math.abs(b.total) - Math.abs(a.total))
}

export interface CategoryOption {
  /** Categoría que ya existe, o nada si hay que crearla (`auto`). */
  categoryId?: string
  auto?: AutoCategory
  name: string
}

export interface ClassifyRow extends ConceptGroup {
  id: string
  /** De la más probable a la menos. */
  options: CategoryOption[]
  /** Cuántas de ellas (las primeras) salen de este comercio; el resto son las que más usas, para completar. */
  hints: number
  /** La primera opción es segura: el mismo comercio ya la tiene o lo reconoce el catálogo. Se puede aceptar sin mirar. */
  sure: boolean
}

/**
 * A qué puede ir una fila. Lo que sale, a un gasto o a un traspaso; lo que entra, a cualquiera: si te lo devuelven, resta
 * del gasto que fue.
 */
export const kindsFor = (kind: ConceptGroup['kind']): Kind[] => (kind === 'income' ? ['income', 'expense', 'transfer'] : ['expense', 'transfer'])

/** Parte de los movimientos ya clasificados del mismo comercio que deben coincidir para darlo por seguro. */
const AGREE = 0.6
const OPTIONS = 3

/** Categorías que sirven para un gasto y para un ingreso, de más a menos usadas (las que nunca has usado, al final). */
export type Popular = Record<ConceptGroup['kind'], string[]>

/**
 * Tus categorías, de más a menos populares. Cuenta comercios distintos, no movimientos: cada fila de Clasificar es un
 * comercio nuevo, y así un traspaso que se repite cada semana no va por delante de los restaurantes. Bizum queda fuera:
 * lo que se paga a una persona no dice nada de una tienda. Los traspasos, detrás de todo lo que usas: cada persona a la
 * que mandas dinero parecería un comercio distinto y ganarían siempre. Para lo que entra van también las de gasto, detrás
 * y por lo que gastas en ellas: es donde resta lo que te devuelven.
 */
export function popularCategories(movements: Mv[], categories: Pick<Category, 'id' | 'kind'>[], reserveIds: string[]): Popular {
  const reserve = new Set(reserveIds)
  const score = { expense: new Map<string, { shops: Set<string>; n: number }>(), income: new Map<string, { shops: Set<string>; n: number }>() }
  for (const m of movements) {
    if (!m.amount || reserve.has(m.categoryId)) continue
    const key = groupKey(m.concept)
    if (/\bbizum\b/.test(key)) continue
    const side = score[m.amount < 0 ? 'expense' : 'income']
    const s = side.get(m.categoryId) ?? { shops: new Set<string>(), n: 0 }
    s.shops.add(key)
    s.n++
    side.set(m.categoryId, s)
  }
  const rank = (kind: ConceptGroup['kind']) =>
    categories
      .filter((c) => !reserve.has(c.id) && kindsFor(kind).includes(c.kind))
      .map((c) => {
        const used = score[kind].get(c.id)
        const s = used ?? score.expense.get(c.id)
        const move = c.kind === 'transfer'
        // Primero las usadas y, dentro de ellas, los traspasos al final; luego las demás, con las de su tipo delante.
        return { id: c.id, tier: used ? (move ? 1 : 0) : move ? 3 : c.kind === kind ? 2 : 4, shops: s?.shops.size ?? 0, n: s?.n ?? 0 }
      })
      .sort((a, b) => a.tier - b.tier || b.shops - a.shops || b.n - a.n)
      .map((c) => c.id)
  return { expense: rank('expense'), income: rank('income') }
}

const optionKey = (o: CategoryOption) => o.categoryId ?? `auto:${o.auto!.key}`

/**
 * Las opciones que caben en una fila ampliada. Las populares van siempre en el mismo hueco en todas las filas, para
 * acertar sin leer; lo propio de la fila (`own`) que no haya entrado ocupa los últimos.
 */
export function fitOptions(popular: CategoryOption[], own: CategoryOption[], slots: number): CategoryOption[] {
  const mine = new Set(own.map(optionKey))
  const shown = popular.slice(0, slots)
  const has = new Set(shown.map(optionKey))
  const missing = own.filter((o) => !has.has(optionKey(o))).slice(0, slots)
  for (let i = shown.length - 1; i >= 0 && shown.length + missing.length > slots; i--) if (!mine.has(optionKey(shown[i]))) shown.splice(i, 1)
  return [...shown, ...missing].slice(0, slots)
}

type Counts = Map<string, number>
const add = (index: Map<string, Counts>, key: string, categoryId: string) => {
  const c = index.get(key) ?? new Map<string, number>()
  c.set(categoryId, (c.get(categoryId) ?? 0) + 1)
  index.set(key, c)
}
const ranked = (c?: Counts) => [...(c ?? [])].sort((a, b) => b[1] - a[1])

/**
 * Las filas de Clasificar. Para cada grupo: lo que ya tiene ese comercio, lo que dicen el catálogo o los códigos del banco,
 * dónde van sus compras (si es dinero que entra), lo que tienen los de esa misma cuenta y los que empiezan igual y, para
 * completar, tus categorías más usadas. Nunca un ingreso para lo que sale, ni las de reserva.
 */
export function classifyRows(
  movements: Mv[],
  categories: Pick<Category, 'id' | 'name' | 'kind'>[],
  reserveIds: string[],
  ctx: AutoContext = autoContext([]),
  popular: Popular = popularCategories(movements, categories, reserveIds),
): ClassifyRow[] {
  const groups = pendingGroups(movements, reserveIds)
  if (!groups.length) return []
  const moves = findCategory(AUTO_CATEGORIES.ownTransfer, categories)
  // Un traspaso que solo se deduce de tu nombre se propone, pero no se da por seguro.
  const unnamed = { ...ctx, selfTokens: [] }
  const reserve = new Set(reserveIds)
  const byId = new Map(categories.map((c) => [c.id, c]))
  const fits = (id: string, kind: ConceptGroup['kind']) => {
    const c = byId.get(id)
    return !!c && !reserve.has(id) && kindsFor(kind).includes(c.kind)
  }

  // Un solo recorrido del historial para todos los grupos.
  const same = new Map<string, Counts>()
  const alike = new Map<string, Counts>()
  for (const m of movements) {
    const kind = m.amount < 0 ? 'expense' : 'income'
    if (!m.amount || !fits(m.categoryId, kind)) continue
    const key = groupKey(m.concept)
    add(same, `${kind}|${key}`, m.categoryId)
    const first = key.split(' ')[0]
    if (first.length >= 4) add(alike, `${kind}|${first}`, m.categoryId)
    if (m.details?.peer?.account) add(alike, `${kind}|@${m.details.peer.account}`, m.categoryId)
  }

  return groups.map((g) => {
    const options: CategoryOption[] = []
    const seen = new Set<string>()
    const push = (o: CategoryOption) => {
      const k = optionKey(o)
      if (seen.has(k) || options.length >= OPTIONS) return
      seen.add(k)
      options.push(o)
    }
    // Una compra con tarjeta no es un traspaso, aunque antes acabara ahí.
    const known = ranked(same.get(`${g.kind}|${g.key}`)).filter(([id]) => id !== moves || !isCardPurchase(g.samples[0]))
    const total = known.reduce((n, [, c]) => n + c, 0)
    for (const [id] of known) push({ categoryId: id, name: byId.get(id)!.name })
    const sample = { concept: g.samples[0], amount: g.total / g.ids.length }
    const { mcc, op, account } = g.codes
    const auto = classify({ ...sample, details: { mcc, op: { sub: op }, peer: { account } } }, ctx)
    const autoId = auto && findCategory(auto, categories)
    const recognized = !!auto && (!autoId || fits(autoId, g.kind))
    if (recognized) push(autoId ? { categoryId: autoId, name: byId.get(autoId)!.name } : { auto, name: auto.name })
    if (g.kind === 'income' && canBeRefund(sample) && !isPersonal(sample.concept))
      for (const [id] of ranked(same.get(`expense|${g.key}`))) if (byId.get(id)!.kind === 'expense') push({ categoryId: id, name: byId.get(id)!.name })
    for (const like of [`@${account}`, g.key.split(' ')[0]])
      for (const [id] of ranked(alike.get(`${g.kind}|${like}`))) push({ categoryId: id, name: byId.get(id)!.name })
    const hints = options.length
    for (const id of popular[g.kind]) push({ categoryId: id, name: byId.get(id)!.name })
    return {
      ...g,
      id: `${g.kind}|${g.key}`,
      options,
      hints,
      // Lo que solo dicen los códigos se propone, pero se mira: un restaurante puede ser una comida de trabajo.
      sure: known.length ? known[0][1] >= total * AGREE : recognized && classify(sample, unnamed)?.key === auto.key,
    }
  })
}
