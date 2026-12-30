import { autoContext, classify, findCategory, words, type AutoCategory, type AutoContext } from './autocat'
import { rulePattern } from './ruleSuggest'
import type { Category, Movement, Rule } from './types'

/**
 * Clasificar: lo que sigue en «Sin clasificar» agrupado por comercio, con su categoría ya propuesta cuando se sabe. Lo
 * seguro se acepta de golpe; lo demás se elige con un toque. Al clasificar se crea una regla para que los que lleguen
 * después ya vengan clasificados.
 */

type Mv = Pick<Movement, 'id' | 'concept' | 'amount' | 'date' | 'categoryId'>

/** Clave que agrupa conceptos parecidos: el texto de la regla si lo hay; si no, el concepto sin números ni símbolos. */
export function groupKey(concept: string): string {
  return (
    rulePattern(concept) ??
    words(concept)
      .replace(/\b\w*\d\w*\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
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
}

/** Lo que sigue en las categorías de reserva, agrupado y ordenado por cuántos movimientos arregla cada grupo. */
export function pendingGroups(movements: Mv[], reserveIds: string[]): ConceptGroup[] {
  const reserve = new Set(reserveIds)
  const groups = new Map<string, ConceptGroup & { counts: Map<string, number> }>()
  for (const m of movements) {
    if (!reserve.has(m.categoryId) || !m.amount) continue
    const kind = m.amount < 0 ? 'expense' : 'income'
    const key = groupKey(m.concept)
    if (!key) continue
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
    }
    g.ids.push(m.id)
    g.total += m.amount
    g.counts.set(m.concept, (g.counts.get(m.concept) ?? 0) + 1)
    if (m.date < g.from) g.from = m.date
    if (m.date > g.to) g.to = m.date
    groups.set(k, g)
  }
  return [...groups.values()]
    .map(({ counts, ...g }) => {
      const samples = [...counts].sort((a, b) => b[1] - a[1]).map(([c]) => c)
      const pattern = rulePattern(samples[0])
      const rule: ConceptGroup['rule'] = pattern
        ? { matchType: 'contains', pattern }
        : samples.length === 1
          ? { matchType: 'equals', pattern: samples[0] }
          : undefined
      return { ...g, total: Math.round(g.total * 100) / 100, samples, rule }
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
  /** La primera opción es segura: el mismo comercio ya la tiene o lo reconoce el catálogo. Se puede aceptar sin mirar. */
  sure: boolean
}

/** Parte de los movimientos ya clasificados del mismo comercio que deben coincidir para darlo por seguro. */
const AGREE = 0.6
const OPTIONS = 3

type Counts = Map<string, number>
const add = (index: Map<string, Counts>, key: string, categoryId: string) => {
  const c = index.get(key) ?? new Map<string, number>()
  c.set(categoryId, (c.get(categoryId) ?? 0) + 1)
  index.set(key, c)
}
const ranked = (c?: Counts) => [...(c ?? [])].sort((a, b) => b[1] - a[1])

/**
 * Las filas de Clasificar. Para cada grupo: lo que ya tiene ese comercio, lo que dice el catálogo, lo que tienen los que
 * empiezan igual y, para completar, tus categorías más usadas. Siempre del sentido del dinero (o traspasos), nunca las
 * de reserva.
 */
export function classifyRows(
  movements: Mv[],
  categories: Pick<Category, 'id' | 'name' | 'kind'>[],
  reserveIds: string[],
  ctx: AutoContext = autoContext([]),
): ClassifyRow[] {
  const groups = pendingGroups(movements, reserveIds)
  if (!groups.length) return []
  // Un traspaso que solo se deduce de tu nombre se propone, pero no se da por seguro.
  const unnamed = { ...ctx, selfTokens: [] }
  const reserve = new Set(reserveIds)
  const byId = new Map(categories.map((c) => [c.id, c]))
  const fits = (id: string, kind: ConceptGroup['kind']) => {
    const c = byId.get(id)
    return !!c && !reserve.has(id) && (c.kind === kind || c.kind === 'transfer')
  }

  // Un solo recorrido del historial para todos los grupos.
  const same = new Map<string, Counts>()
  const alike = new Map<string, Counts>()
  const used = new Map<string, Counts>()
  for (const m of movements) {
    const kind = m.amount < 0 ? 'expense' : 'income'
    if (!m.amount || !fits(m.categoryId, kind)) continue
    const key = groupKey(m.concept)
    add(same, `${kind}|${key}`, m.categoryId)
    const first = key.split(' ')[0]
    if (first.length >= 4) add(alike, `${kind}|${first}`, m.categoryId)
    add(used, kind, m.categoryId)
  }

  return groups.map((g) => {
    const options: CategoryOption[] = []
    const seen = new Set<string>()
    const push = (o: CategoryOption) => {
      const k = o.categoryId ?? `auto:${o.auto!.key}`
      if (seen.has(k) || options.length >= OPTIONS) return
      seen.add(k)
      options.push(o)
    }
    const known = ranked(same.get(`${g.kind}|${g.key}`))
    const total = known.reduce((n, [, c]) => n + c, 0)
    for (const [id] of known) push({ categoryId: id, name: byId.get(id)!.name })
    const sample = { concept: g.samples[0], amount: g.kind === 'expense' ? -1 : 1 }
    const auto = classify(sample, ctx)
    const autoId = auto && findCategory(auto, categories)
    const recognized = !!auto && (!autoId || fits(autoId, g.kind))
    if (recognized) push(autoId ? { categoryId: autoId, name: byId.get(autoId)!.name } : { auto, name: auto.name })
    for (const [id] of ranked(alike.get(`${g.kind}|${g.key.split(' ')[0]}`))) push({ categoryId: id, name: byId.get(id)!.name })
    for (const [id] of ranked(used.get(g.kind))) push({ categoryId: id, name: byId.get(id)!.name })
    return {
      ...g,
      id: `${g.kind}|${g.key}`,
      options,
      sure: known.length ? known[0][1] >= total * AGREE : recognized && classify(sample, unnamed)?.key === auto.key,
    }
  })
}
