import { isPersonal } from './autocat'
import { displayName } from './concept'
import { fineMatcher, searchMatcher } from './fineFilter'
import { shownDate } from './payday'
import type { Filters } from './period'
import { rulePattern, sharedWords } from './ruleSuggest'
import type { ISODate, Movement } from './types'

/** Los movimientos con el mismo comercio o con la misma cuenta que uno, para saber de un vistazo cuánto pesa. */
export interface Alike {
  /** Por la cuenta del otro lado o por el nombre del comercio. */
  by: 'account' | 'shop'
  ids: string[]
  /** Lo que ha salido y lo que ha entrado, los dos en positivo. */
  out: number
  in: number
  first: ISODate
  last: ISODate
  /** Con qué filtros se ven todos en Movimientos: salen exactamente estos. */
  filters: Pick<Filters, 'search' | 'fine'>
}

/** Nada si es el único, o si es un pago entre personas: cada vez es por una cosa (salvo que se sepa a qué cuenta va). */
export function alikeOf(m: Movement, movements: Movement[]): Alike | undefined {
  const account = m.details?.peer?.account
  const text = account || isPersonal(m.concept) ? undefined : (rulePattern(m.concept, sharedWords(movements.map((x) => x.concept))) ?? displayName(m.concept))
  // Una coma en el filtro separa varios textos.
  if (!account && (!text || text.includes(','))) return undefined
  const filters: Alike['filters'] = account ? { search: account, fine: undefined } : { search: '', fine: { text } }
  const matches = account ? searchMatcher(account, () => undefined) : fineMatcher(filters.fine, movements)
  const same = matches ? movements.filter(matches) : []
  if (same.length < 2) return undefined
  const dates = same.map(shownDate).sort()
  const sum = (way: 1 | -1) => Math.round(same.reduce((a, x) => a + Math.max(0, x.amount * way), 0) * 100) / 100
  return {
    by: account ? 'account' : 'shop',
    ids: same.map((x) => x.id),
    out: sum(-1),
    in: sum(1),
    first: dates[0],
    last: dates[dates.length - 1],
    filters,
  }
}
