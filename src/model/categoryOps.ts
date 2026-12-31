import { groupKey } from './classify'
import { displayName } from './concept'
import { ruleMatcher } from './rules'
import type { Category, Goal, Movement, Rule } from './types'

/** Fusionar varias categorías en una y dividir una en dos: qué cambia alrededor de los movimientos. */

/**
 * Padres que cambian al desaparecer `gone` dentro de `into`: sus subcategorías pasan a colgar de la que se queda. Si la
 * que se queda (o una de las que tiene encima) colgaba de una que desaparece, sube de nivel: nunca se crea un ciclo.
 */
export function parentsAfterMerge(categories: Pick<Category, 'id' | 'parentId'>[], gone: Set<string>, into: string): Map<string, string | null> {
  const parentOf = new Map(categories.map((c) => [c.id, c.parentId ?? null]))
  const alive = (id: string): string | null => {
    const seen = new Set<string>()
    let p = parentOf.get(id) ?? null
    while (p && gone.has(p) && !seen.has(p)) {
      seen.add(p)
      p = parentOf.get(p) ?? null
    }
    return p && !gone.has(p) ? p : null
  }
  const above = new Set<string>([into])
  for (let p = alive(into); p && !above.has(p); p = alive(p)) above.add(p)
  const out = new Map<string, string | null>()
  for (const c of categories) {
    if (gone.has(c.id) || !c.parentId || !gone.has(c.parentId)) continue
    out.set(c.id, above.has(c.id) ? alive(c.id) : into)
  }
  return out
}

/** Presupuesto de la fusionada: la suma si todas tenían uno; si no, el de la que se queda. */
export function mergedBudget(keep: Pick<Category, 'budgetMonthly'>, gone: Pick<Category, 'budgetMonthly'>[]): number | undefined {
  const all = [keep, ...gone].map((c) => c.budgetMonthly)
  return all.every((b): b is number => b != null) ? all.reduce((a, b) => a + b, 0) : keep.budgetMonthly
}

/** Objetivos que cambian: lo que alimentaba una categoría que desaparece lo alimenta la que se queda (y solo a uno). */
export function goalsAfterMerge(goals: Goal[], gone: Set<string>, into: string | null): Goal[] {
  const owner = into && (goals.find((g) => g.linkedCategoryIds.includes(into)) ?? goals.find((g) => g.linkedCategoryIds.some((id) => gone.has(id))))
  return goals
    .filter((g) => g.linkedCategoryIds.some((id) => gone.has(id)))
    .map((g) => {
      const rest = g.linkedCategoryIds.filter((id) => !gone.has(id) && id !== into)
      return { ...g, linkedCategoryIds: into && g === owner ? [...rest, into] : rest }
    })
}

export interface SplitGroup<M> {
  key: string
  name: string
  total: number
  movements: M[]
}

/** Los movimientos de una categoría por comercio, primero los que más se repiten; dentro, los más recientes. */
export function splitGroups<M extends Pick<Movement, 'concept' | 'amount' | 'date'>>(movements: M[]): SplitGroup<M>[] {
  const by = new Map<string, M[]>()
  for (const m of movements) {
    const key = groupKey(m.concept)
    const list = by.get(key)
    if (list) list.push(m)
    else by.set(key, [m])
  }
  return [...by]
    .map(([key, ms]) => {
      ms.sort((a, b) => b.date.localeCompare(a.date))
      return { key, name: displayName(ms[0].concept), total: ms.reduce((s, m) => s + m.amount, 0), movements: ms }
    })
    .sort((a, b) => b.movements.length - a.movements.length || Math.abs(b.total) - Math.abs(a.total) || a.name.localeCompare(b.name))
}

/** Reglas que se van con lo que se separa: las que solo cumplen los movimientos que pasan, y ninguno de los que se quedan. */
export function rulesAfterSplit(rules: Rule[], from: string, moved: Pick<Movement, 'concept'>[], stay: Pick<Movement, 'concept'>[]): Rule[] {
  const [out, left] = [moved, stay].map((ms) => [...new Set(ms.map((m) => m.concept))])
  return rules.filter((r) => {
    if (r.set.categoryId !== from) return false
    const test = ruleMatcher(r)
    return out.some(test) && !left.some(test)
  })
}
