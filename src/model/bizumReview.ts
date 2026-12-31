import { AUTO_CATEGORIES, classify, findCategory, isBizumKey, type AutoContext } from './autocat'
import { groupKey } from './classify'
import type { CategoryOption } from './classify'
import type { Category, Movement } from './types'

/** Unos pagos que están en «Bizum enviados» pero dicen en qué fueron, con la categoría que les tocaría. */
export interface BizumGroup {
  id: string
  ids: string[]
  total: number
  /** Concepto del más reciente. */
  concept: string
  option: CategoryOption
}

/** «Bizum enviados», si existe: una categoría que dice cómo se pagó, no en qué. */
export const bizumCategoryId = (categories: Pick<Category, 'id' | 'name' | 'kind'>[]) => findCategory(AUTO_CATEGORIES.bizumOut, categories)

/**
 * Lo que podría salir de «Bizum enviados», para proponerlo (nunca se cambia solo). `kept` son los movimientos que ya se
 * han dejado ahí a propósito: por esos no se vuelve a preguntar.
 */
export function bizumGroups(
  movements: Pick<Movement, 'id' | 'concept' | 'amount' | 'date' | 'categoryId'>[],
  categories: Pick<Category, 'id' | 'name' | 'kind'>[],
  ctx: AutoContext,
  kept: Set<string>,
): BizumGroup[] {
  const bizum = bizumCategoryId(categories)
  if (!bizum) return []
  const names = new Map(categories.map((c) => [c.id, c.name]))
  const groups = new Map<string, BizumGroup>()
  const latest = new Map<string, string>()
  for (const m of movements) {
    if (m.categoryId !== bizum || m.amount >= 0 || kept.has(m.id)) continue
    const auto = classify(m, ctx)
    if (!auto || isBizumKey(auto.key)) continue
    const categoryId = findCategory(auto, categories)
    if (categoryId === bizum) continue
    const id = `${auto.key}|${groupKey(m.concept)}`
    const g = groups.get(id)
    if (!g) {
      const option: CategoryOption = categoryId ? { categoryId, name: names.get(categoryId)! } : { auto, name: auto.name }
      groups.set(id, { id, ids: [m.id], total: m.amount, concept: m.concept, option })
      latest.set(id, m.date)
      continue
    }
    g.ids.push(m.id)
    g.total += m.amount
    if (m.date > latest.get(id)!) {
      g.concept = m.concept
      latest.set(id, m.date)
    }
  }
  return [...groups.values()].sort((a, b) => a.total - b.total)
}
