import { liveQuery } from 'dexie'
import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo, useSyncExternalStore } from 'react'
import { applyFilters } from '../model/aggregate'
import { DEFAULT_SETTINGS } from '../model/defaults'
import { bookMovements } from '../model/payday'
import { today } from '../model/period'
import { keptIn } from '../model/review'
import { isPending } from '../model/classify'
import { fromPocket, type Pocket } from '../model/transfers'
import type { Account, Category, ClassifiedEntry, Goal, LeakDecision, Movement, Rule, Scenario, Settings } from '../model/types'
import { useUI } from '../store/ui'
import { queries } from './queries'
import { reserveCategoryIds } from './repo'

const EMPTY_M: Movement[] = []
const EMPTY_C: Category[] = []
const EMPTY_R: Rule[] = []
const EMPTY_G: Goal[] = []
const EMPTY_D: LeakDecision[] = []

/**
 * Una consulta con una sola suscripción para toda la app, que se abre con el primer uso y se queda. `same`: cuándo lo que llega
 * es lo mismo que había (no se vuelve a calcular nada).
 */
function shared<T>(query: () => Promise<T>, same: (a: T, b: T) => boolean = () => false) {
  let value: T | undefined
  let started = false
  const listeners = new Set<() => void>()
  const start = () => {
    if (started) return
    started = true
    liveQuery(query).subscribe({
      next: (v) => {
        if (value !== undefined && same(value, v)) return
        value = v
        listeners.forEach((l) => l())
      },
      error: (e) => console.error(e),
    })
  }
  return {
    subscribe: (l: () => void) => {
      start()
      listeners.add(l)
      return () => listeners.delete(l)
    },
    get: () => value,
  }
}

/** Antes cada componente abría su suscripción y cada cambio de pantalla volvía a leer toda la tabla. */
const movementsStore = shared(queries.movementsByDateDesc)
const pocketStore = shared(queries.pocket, (a, b) => JSON.stringify(a) === JSON.stringify(b))

/** Movimientos contables, calculados una vez por cambio de datos para toda la app (no uno por componente). */
let booked: { raw: Movement[]; on: boolean; pocket: Pocket; out: Movement[] } | null = null
function bookedOf(raw: Movement[], on: boolean, pocket: Pocket): Movement[] {
  if (!booked || booked.raw !== raw || booked.on !== on || booked.pocket !== pocket)
    booked = { raw, on, pocket, out: fromPocket(on ? bookMovements(raw) : raw, pocket) }
  return booked.out
}

/**
 * Movimientos para analizar: con la nómina inteligente activada, los cobros que pagan el mes siguiente llevan ya la
 * fecha de ese mes (y la real en `realDate`), y los traspasos se ven desde tu dinero disponible (`fromPocket`). Para
 * enseñar fechas, `shownDate(m)`; para editar, `natural(m)` o `useRawMovements`.
 */
export function useMovements(): { movements: Movement[]; loading: boolean } {
  const ms = useSyncExternalStore(movementsStore.subscribe, movementsStore.get)
  const pocket = useSyncExternalStore(pocketStore.subscribe, pocketStore.get)
  const { paydayShift } = useSettings()
  const ready = ms !== undefined && pocket !== undefined
  return { movements: ready ? bookedOf(ms, paydayShift !== false, pocket) : EMPTY_M, loading: !ready }
}

/** Movimientos tal cual están guardados (fechas reales). */
export function useRawMovements(): { movements: Movement[]; loading: boolean } {
  const ms = useSyncExternalStore(movementsStore.subscribe, movementsStore.get)
  return { movements: ms ?? EMPTY_M, loading: ms === undefined }
}

export function useCategories(): Category[] {
  return useLiveQuery(queries.categoriesInOrder, []) ?? EMPTY_C
}

export function useCategoryMap(): Map<string, Category> {
  const cats = useCategories()
  return useMemo(() => new Map(cats.map((c) => [c.id, c])), [cats])
}

export function useSettings(): Settings {
  return useLiveQuery(queries.settings, []) ?? DEFAULT_SETTINGS
}

export function useRules() {
  return useLiveQuery(queries.rulesByPriority, []) ?? EMPTY_R
}

export function useGoals() {
  return useLiveQuery(queries.goals, []) ?? EMPTY_G
}

export function useDecisions() {
  return useLiveQuery(queries.decisions, []) ?? EMPTY_D
}

const EMPTY_S: Scenario[] = []
export function useScenarios() {
  return useLiveQuery(queries.scenarios, []) ?? EMPTY_S
}

const EMPTY_A: Account[] = []
/** Las cuentas, o nada mientras cargan: para lo que se calcula una sola vez al entrar. */
export const useLoadedAccounts = (): Account[] | undefined => useLiveQuery(queries.accountsInOrder, [])
export const useAccounts = (): Account[] => useLoadedAccounts() ?? EMPTY_A

const EMPTY_H: ClassifiedEntry[] = []
/** Lo decidido en Clasificar, lo último primero. */
export function useClassified(): ClassifiedEntry[] {
  return useLiveQuery(queries.classifiedNewestFirst, []) ?? EMPTY_H
}

/** Movimientos que se han dejado donde están a propósito (undefined mientras carga: aún no se sabe qué está decidido). */
export function useReviewKept(categories: Category[]): Set<string> | undefined {
  const history = useLiveQuery(queries.classifiedNewestFirst, [])
  return useMemo(() => history && keptIn(history, categories), [history, categories])
}

/** La credencial de Enable Banking (undefined si no hay; null mientras carga). */
export function useBankSecret() {
  return useLiveQuery(async () => (await queries.bankSecret()) ?? undefined, [], null)
}

export function useBatches() {
  return useLiveQuery(queries.batchesNewestFirst, []) ?? []
}

/** Movimientos tras aplicar los filtros globales de la barra superior. */
export function useFilteredMovements(): { all: Movement[]; filtered: Movement[]; loading: boolean } {
  const { movements, loading } = useMovements()
  const categories = useCategories()
  const settings = useSettings()
  const filters = useUI((s) => s.filters)
  const filtered = useMemo(
    () => applyFilters(movements, filters, categories, today(), settings.fiscalYearStart),
    [movements, filters, categories, settings.fiscalYearStart],
  )
  return { all: movements, filtered, loading }
}

/** Cuántos movimientos siguen sin clasificar (en «Sin clasificar» u «Otros ingresos»): lo mismo que enseña Clasificar. */
export function useUnclassifiedCount(): number {
  const { movements } = useRawMovements()
  const categories = useCategories()
  return useMemo(() => {
    const reserve = new Set(reserveCategoryIds(categories))
    if (!reserve.size) return 0
    let n = 0
    for (const m of movements) if (isPending(m, reserve)) n++
    return n
  }, [movements, categories])
}
