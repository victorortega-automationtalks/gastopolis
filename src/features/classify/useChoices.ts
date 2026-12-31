import { useMemo } from 'react'
import { reserveCategoryIds } from '../../data/repo'
import { findCategory } from '../../model/autocat'
import { fitOptions, type CategoryOption, type ClassifyRow, type Popular } from '../../model/classify'
import type { Category } from '../../model/types'
import { optionGrid } from './grid'
import type { Choices } from './Row'

/** Las categorías que enseña cada fila abierta (o todas, con `wide`). */
export function useChoices({
  rows,
  popular,
  categories,
  width,
  wide,
  openId,
}: {
  rows: ClassifyRow[]
  popular: Popular
  categories: Category[]
  /** Ancho útil de una fila. */
  width: number
  wide: boolean
  openId?: string | null
}): Map<string, Choices> {
  // Las categorías de cada fila: las mismas y en el mismo sitio en todas. Las creadas desde que entraste, al final.
  const pool = useMemo(() => {
    const live = new Map(categories.map((c) => [c.id, c]))
    const known = new Set([...popular.expense, ...popular.income, ...reserveCategoryIds(categories)])
    const option = (c: Category): CategoryOption => ({ categoryId: c.id, name: c.name })
    const side = (kind: ClassifyRow['kind']) => ({
      popular: popular[kind].flatMap((id) => live.get(id) ?? []).map(option),
      fresh: categories.filter((c) => !known.has(c.id) && (c.kind === kind || c.kind === 'transfer')).map(option),
    })
    return { expense: side('expense'), income: side('income') }
  }, [categories, popular])
  return useMemo(() => {
    const out = new Map<string, Choices>()
    if (width <= 0) return out
    const grid = (kind: ClassifyRow['kind']) => optionGrid(width, pool[kind].popular.length + pool[kind].fresh.length, !wide)
    const grids = { expense: grid('expense'), income: grid('income') }
    for (const r of rows) {
      if (!wide && r.id !== openId) continue
      const own = r.options.slice(0, r.hints).map((o) => {
        const id = o.auto && findCategory(o.auto, categories)
        return id ? { categoryId: id, name: categories.find((c) => c.id === id)!.name } : o
      })
      const { popular, fresh } = pool[r.kind]
      out.set(r.id, { grid: grids[r.kind], options: fitOptions(popular, [...own, ...fresh], grids[r.kind].slots), hints: own.map((o) => o.name) })
    }
    return out
  }, [wide, width, rows, openId, pool, categories])
}
