import { weigh } from '../../model/aggregate'
import { movementsOf, type CityNode } from '../../model/hierarchy'
import type { ISODate } from '../../model/types'
import type { CityLayout } from './layout'

export interface Growth {
  /** 0…1 por edificio: cuánto de su altura final tiene en la fecha. */
  ratio: Float32Array
  /** Importe acumulado por edificio en la fecha. */
  value: Float64Array
  /** Suma de todo en la fecha, también de lo que no tiene edificio porque ha vuelto más de lo que salió. */
  total: number
  /** Suma de los edificios en la fecha: sobre ella se mide qué parte es cada uno. */
  gross: number
}

/**
 * Para reproducir la Ciudad en el tiempo: el plano no cambia (cada edificio en su solar) y cada uno crece según lo
 * gastado hasta la fecha. Con altura por nº de movimientos, crece por movimientos; si no, por importe.
 * Prepara una vez sumas acumuladas por edificio; cada fotograma es una búsqueda binaria por edificio. `view` es lo que se
 * está viendo, para que el total sea el de verdad.
 */
export function growthIndex(layout: CityLayout, by: 'value' | 'count', view?: CityNode): (to: ISODate) => Growth {
  const accumulate = (node: CityNode) => {
    const ms = movementsOf(node).sort((x, y) => x.date.localeCompare(y.date))
    const dates = ms.map((m) => m.date)
    const cum = new Float64Array(ms.length)
    let acc = 0
    ms.forEach((m, i) => (cum[i] = acc += weigh(m)))
    return { dates, cum, final: acc, count: ms.length }
  }
  /** Cuántos movimientos caen hasta `to` (incluido). */
  const upTo = (dates: ISODate[], to: ISODate) => {
    let lo = 0
    let hi = dates.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (dates[mid] <= to) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const series = layout.buildings.map((b) => accumulate(b.node))
  const whole = view && accumulate(view)
  return (to) => {
    const ratio = new Float32Array(series.length)
    const value = new Float64Array(series.length)
    let total = 0
    let gross = 0
    series.forEach((s, i) => {
      const lo = upTo(s.dates, to)
      value[i] = lo ? s.cum[lo - 1] : 0
      total += value[i]
      gross += Math.max(0, value[i])
      // Antes de que te devuelvan una parte llega a sumar más que al final: no pasa de su altura.
      ratio[i] = by === 'count' ? (s.count ? lo / s.count : 0) : s.final > 0 ? Math.min(1, Math.max(0, value[i] / s.final)) : 0
    })
    if (whole) total = whole.cum[upTo(whole.dates, to) - 1] ?? 0
    return { ratio, value, total, gross }
  }
}
