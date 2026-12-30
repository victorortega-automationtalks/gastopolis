import type { Category, Movement } from './types'

export interface CatStats {
  count: number
  total: number
  /** Meses distintos con movimientos: para la media al mes. */
  months: number
}

/**
 * Movimientos, total y meses de cada categoría. `own` cuenta solo lo suyo (lo que hay que recolocar al borrarla);
 * `all` suma también sus subcategorías, que es lo que se enseña: «Hogar» no puede decir 0 si «Alquiler» tiene 42.
 */
export function categoryStats(movements: Movement[], categories: Category[]): { own: Map<string, CatStats>; all: Map<string, CatStats> } {
  const parent = new Map(categories.map((c) => [c.id, c.parentId ?? null]))
  type Acc = { count: number; total: number; months: Set<string> }
  const own = new Map<string, Acc>()
  const all = new Map<string, Acc>()
  const add = (into: Map<string, Acc>, id: string, m: Movement) => {
    let a = into.get(id)
    if (!a) into.set(id, (a = { count: 0, total: 0, months: new Set() }))
    a.count++
    a.total += m.amount
    a.months.add(m.date.slice(0, 7))
  }
  for (const m of movements) {
    add(own, m.categoryId, m)
    // `seen` corta un posible ciclo de padres en datos dañados.
    const seen = new Set<string>()
    for (let id: string | null = m.categoryId; id && !seen.has(id); id = parent.get(id) ?? null) {
      seen.add(id)
      add(all, id, m)
    }
  }
  const close = (from: Map<string, Acc>) => new Map([...from].map(([id, a]) => [id, { count: a.count, total: a.total, months: a.months.size }]))
  return { own: close(own), all: close(all) }
}
