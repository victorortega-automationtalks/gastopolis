import { descendantIds, totals } from './aggregate'
import { roundBudget } from './budgets'
import { goalProgress, type GoalStatus } from './goals'
import { budgetStatus, categoryPace, mainConcept, monthEndOf, usualPace } from './insights'
import { detectRecurring } from './recurring'
import { addMonths } from './series'
import type { Category, Goal, ISODate, Movement } from './types'

/** Lo mejor del mes. Siempre hay algo, y siempre es verdad. */
export type CloseBest =
  | { type: 'category'; categoryId: string; name: string; less: number }
  | { type: 'saved'; net: number }
  | { type: 'quiet'; days: number }
  | { type: 'tracked'; count: number }

/** Una sola cosa que mirar (o ninguna). Informa, no riñe: puede haber sido algo puntual. */
export interface CloseLook {
  type: 'budget' | 'category'
  categoryId: string
  name: string
  spent: number
  /** El presupuesto, o lo que sueles gastar. */
  reference: number
  /** En qué se fue, sobre todo. */
  concept: string | null
  /** Presupuesto que proponer; undefined si ya hay uno (suyo o de una subcategoría). */
  suggestBudget?: number
}

export interface CloseGoal {
  id: string
  name: string
  icon: string
  color: string
  target: number
  saved: number
  ratio: number
  /** Lo que se le sumó en el mes. */
  added: number
  status: GoalStatus
  eta: ISODate | null
  deadline?: ISODate
  monthlyNeeded: number | null
}

export interface MonthClose {
  month: string
  income: number
  expense: number
  net: number
  /** Gasto habitual en un mes (media de los tres anteriores); null si no hay con qué comparar. */
  usual: number | null
  best: CloseBest
  look: CloseLook | null
  goals: CloseGoal[]
}

/** Menos de esto (o de un 10 %) no es una diferencia que contar. */
const NOTABLE = 20
const notable = (diff: number, usual: number) => diff >= Math.max(NOTABLE, usual * 0.1)
const round2 = (n: number) => Math.round(n * 100) / 100

export function monthClose(movements: Movement[], categories: Category[], goals: Goal[], month: string): MonthClose {
  const end = monthEndOf(month)
  const upTo = movements.filter((m) => m.date <= end)
  const inMonth = upTo.filter((m) => m.date.slice(0, 7) === month)
  const t = totals(inMonth)
  const nameOf = (id: string) => categories.find((c) => c.id === id)?.name ?? 'Sin categoría'
  const pace = [...(categoryPace(upTo, categories, end) ?? [])].map(([id, p]) => ({ id, ...p, diff: p.spent - p.usual }))

  // Lo mejor: la categoría que más bajó; si ninguna, lo que quedó; si no, los días tranquilos.
  const down = [...pace].sort((a, b) => a.diff - b.diff)[0]
  const spendDays = new Set(inMonth.filter((m) => m.kind === 'expense' && m.amount < 0).map((m) => m.date)).size
  const quiet = +end.slice(8, 10) - spendDays
  let best: CloseBest
  if (down && notable(-down.diff, down.usual)) best = { type: 'category', categoryId: down.id, name: nameOf(down.id), less: round2(-down.diff) }
  else if (t.net > 0) best = { type: 'saved', net: round2(t.net) }
  else if (quiet >= 5 && spendDays > 0) best = { type: 'quiet', days: quiet }
  else best = { type: 'tracked', count: inMonth.length }

  // Una cosa que mirar: lo que más se salió, sea de su presupuesto o de lo habitual (sin contar lo que subió por cargos
  // fijos, que no se decide cada mes).
  let look: CloseLook | null = null
  const conceptOf = (id: string) => mainConcept(inMonth, descendantIds([id], categories), `${month}-01`, end)
  const over = budgetStatus(upTo, categories, end)
    .filter((b) => notable(b.spent - b.budget, b.budget))
    .sort((a, b) => b.spent - b.budget - (a.spent - a.budget))[0]
  const fixed = new Set(detectRecurring(upTo, end).map((r) => r.conceptKey))
  const variable = categoryPace(
    upTo.map((m) => (fixed.has(m.conceptKey) ? { ...m, amount: 0 } : m)),
    categories,
    end,
  )
  const up = pace
    .filter((p) => {
      const v = variable?.get(p.id)
      return notable(p.diff, p.usual) && !!v && v.spent - v.usual >= p.diff / 2
    })
    .sort((a, b) => b.diff - a.diff)[0]
  if (over && (!up || up.id === over.category.id || over.spent - over.budget >= up.diff)) {
    const id = over.category.id
    look = { type: 'budget', categoryId: id, name: over.category.name, spent: round2(over.spent), reference: over.budget, concept: conceptOf(id) }
  } else if (up) {
    const ids = descendantIds([up.id], categories)
    const free = up.usual > 0 && categories.some((c) => c.id === up.id) && !categories.some((c) => ids.has(c.id) && c.budgetMonthly)
    look = {
      type: 'category',
      categoryId: up.id,
      name: nameOf(up.id),
      spent: round2(up.spent),
      reference: round2(up.usual),
      concept: conceptOf(up.id),
      suggestBudget: free ? roundBudget(up.usual) : undefined,
    }
  }

  return {
    month,
    income: round2(t.income),
    expense: round2(t.expense),
    net: round2(t.net),
    usual: usualPace(upTo, end).usual,
    best,
    look,
    goals: goals
      .filter((g) => !g.archived && g.startDate <= end)
      .sort((a, b) => a.priority - b.priority)
      .slice(0, 3)
      .map((g) => {
        const p = goalProgress(g, upTo, end)
        const added = p.entries.filter((e) => e.source !== 'initial' && e.date.slice(0, 7) === month).reduce((a, e) => a + e.amount, 0)
        return {
          id: g.id,
          name: g.name,
          icon: g.icon,
          color: g.color,
          target: g.target,
          saved: round2(p.saved),
          ratio: p.ratio,
          added: round2(added),
          status: p.status,
          eta: p.eta,
          deadline: g.deadline,
          monthlyNeeded: p.monthlyNeeded,
        }
      }),
  }
}

/** Hasta qué día del mes siguiente se propone el cierre. Después ya es agua pasada. */
const INVITE_UNTIL = 15

/**
 * El mes que toca cerrar, si toca: el anterior, entre el día 2 (los cargos con tarjeta tardan en llegar) y el 15, con
 * los datos completos y sin haberlo visto ya.
 */
export function monthToClose(movements: Pick<Movement, 'date'>[], now: ISODate, lastClosed?: string): string | null {
  const day = +now.slice(8, 10)
  if (day < 2 || day > INVITE_UNTIL) return null
  const month = addMonths(now.slice(0, 7), -1)
  if (lastClosed && lastClosed >= month) return null
  let count = 0
  let last = ''
  for (const m of movements) {
    if (m.date.slice(0, 7) === month) count++
    if (m.date <= now && m.date > last) last = m.date
  }
  // Si los datos se quedaron a medias (falta importar el final del mes), un cierre engañaría.
  const complete = last >= `${month}-${String(+monthEndOf(month).slice(8, 10) - 3).padStart(2, '0')}`
  return count >= 5 && complete ? month : null
}
