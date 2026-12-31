import { applyFilters } from './aggregate'
import { fineCount } from './fineFilter'
import { shownDate } from './payday'
import { DEFAULT_FILTERS, NEW_DAYS, shiftDays, type Filters } from './period'
import { KINDS, type Category, type ISODate, type Movement } from './types'

/** Fila de la lista del móvil: la cabecera de un día o un movimiento. */
export type ListItem = { type: 'day'; date: ISODate; spent: number } | { type: 'movement'; movement: Movement }

/** Mete una cabecera por día (con lo gastado ese día). Los movimientos deben venir ya ordenados por fecha. */
export function groupByDay(rows: Movement[]): ListItem[] {
  const out: ListItem[] = []
  let day: Extract<ListItem, { type: 'day' }> | undefined
  for (const m of rows) {
    const date = shownDate(m)
    if (!day || day.date !== date) {
      day = { type: 'day', date, spent: 0 }
      out.push(day)
    }
    if (m.kind === 'expense') day.spent -= m.amount
    out.push({ type: 'movement', movement: m })
  }
  return out
}

const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** «Hoy», «Ayer», «Lunes 28 dic» o, si es de otro año, «Lunes 28 dic 2025». */
export function dayLabel(date: ISODate, now: ISODate): string {
  if (date === now) return 'Hoy'
  if (date === shiftDays(now, 1)) return 'Ayer'
  const [y, m, d] = date.split('-').map(Number)
  const w = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]
  return `${w[0].toUpperCase()}${w.slice(1)} ${d} ${MONTHS[m - 1]}${date.slice(0, 4) === now.slice(0, 4) ? '' : ` ${y}`}`
}

/** La misma búsqueda en todo el historial. Con filtros finos solo se quita el periodo: lo demás se ha elegido a propósito. */
export function searchEverywhere(filters: Filters): Filters {
  if (fineCount(filters.fine)) return { ...filters, period: { preset: 'all' } }
  return { ...DEFAULT_FILTERS, accountIds: [], origin: 'all', kinds: KINDS, period: { preset: 'all' }, search: filters.search }
}

/** Cuántos movimientos más encontraría `searchEverywhere`. */
export function foundElsewhere(movements: Movement[], filters: Filters, categories: Category[], shown: number, now: ISODate): number {
  if (!filters.search.trim() && !fineCount(filters.fine)) return 0
  return applyFilters(movements, searchEverywhere(filters), categories, now).length - shown
}

/** Cuántos filtros hay puestos además del periodo y la búsqueda, que ya se ven en la barra. */
export function activeFilterCount(f: Filters, kinds = true): number {
  return (
    fineCount(f.fine) +
    (kinds && f.kinds.length < KINDS.length ? 1 : 0) +
    f.categoryIds.length +
    (f.accountIds?.length ?? 0) +
    (f.origin && f.origin !== 'all' ? 1 : 0)
  )
}

const FIRST_LOAD = 3_600_000

/**
 * Los que llevan la etiqueta «nuevo»: lo traído por el banco esta semana, menos la primera carga de cada cuenta. Al
 * conectar un banco llega todo a la vez, y si todo es nuevo la etiqueta no dice nada.
 */
export function freshIds(movements: Movement[], now: number): Set<string> {
  const first = new Map<string, number>()
  for (const m of movements) {
    if (m.source !== 'bank') continue
    const k = m.accountId ?? ''
    const t = first.get(k)
    if (t === undefined || m.createdAt < t) first.set(k, m.createdAt)
  }
  const since = now - NEW_DAYS * 86_400_000
  const out = new Set<string>()
  for (const m of movements) if (m.source === 'bank' && m.createdAt >= since && m.createdAt > (first.get(m.accountId ?? '') ?? 0) + FIRST_LOAD) out.add(m.id)
  return out
}
