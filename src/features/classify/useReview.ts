import { useEffect, useMemo } from 'react'
import { create } from 'zustand'
import { useCategories, useLoadedAccounts, useMovements, useRawMovements, useReviewKept, useRules } from '../../data/hooks'
import { reserveCategoryIds } from '../../data/repo'
import { ibansOf } from '../../model/accounts'
import { autoContext } from '../../model/autocat'
import { resolvePeriod, today } from '../../model/period'
import { reviewEffect, reviewPlan, reviewStored, type Effect, type Review, type ReviewChoices, type ReviewPlan } from '../../model/review'
import type { Movement } from '../../model/types'

/** Se espera a que dejes de tocar cosas: repasar miles de movimientos se nota. */
const WAIT = 300

/** La última revisión, con los datos de los que salió: Inicio y Clasificar comparten la cuenta. */
const useStore = create<{ movements?: Movement[]; sign?: string; review?: Review }>(() => ({}))

/** Al aceptarla deja de valer: hasta que se rehaga, no hay nada que proponer. */
export const forgetReview = () => useStore.setState({ movements: undefined, review: undefined })

/** Lo que ya tiene categoría y no cuenta como debería (undefined mientras se calcula la primera vez). */
export function useReview(): Review | undefined {
  const { movements } = useRawMovements()
  const categories = useCategories()
  const rules = useRules()
  const kept = useReviewKept(categories)
  const accounts = useLoadedAccounts()
  const sign = useMemo(
    () =>
      kept &&
      accounts &&
      JSON.stringify([
        kept.size,
        categories.map((c) => [c.id, c.name, c.kind]),
        rules.map((r) => [r.id, r.matchType, r.pattern, r.enabled, r.priority, r.set.categoryId]),
        // Cada sincronización toca las cuentas: aquí solo cuenta de quién son.
        accounts.map((a) => [ibansOf(a), a.bank?.info?.holder]),
      ]),
    [kept, accounts, categories, rules],
  )
  const last = useStore()
  const stale = last.movements !== movements || last.sign !== sign
  useEffect(() => {
    if (!stale || !kept || !accounts || !movements.length || !categories.length) return
    const t = setTimeout(
      () =>
        useStore.setState({
          movements,
          sign,
          review: reviewStored(movements, categories, rules, autoContext(movements, accounts), reserveCategoryIds(categories), kept),
        }),
      WAIT,
    )
    return () => clearTimeout(t)
  }, [stale, sign, kept, accounts, movements, categories, rules])
  return movements.length ? last.review : undefined
}

/** Lo que se haría con lo elegido y cómo quedarían los gastos y los ingresos de los últimos 12 meses. */
export function useReviewEffect(review: Review | undefined, chosen?: ReviewChoices): { plan: ReviewPlan; effect: Effect } | undefined {
  const { movements } = useMovements()
  const categories = useCategories()
  return useMemo(() => {
    if (!review?.items.length) return undefined
    const plan = reviewPlan(review, chosen)
    return { plan, effect: reviewEffect(movements, categories, resolvePeriod({ preset: 'last12' }, today())!.from, plan) }
  }, [review, chosen, movements, categories])
}
