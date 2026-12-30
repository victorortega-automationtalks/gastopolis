import { normalizeKey } from '../lib/text'
import type { ISODate, Movement } from './types'

/**
 * Nómina inteligente. Mucha gente cobra a finales de mes y ese dinero es para el mes siguiente: la nómina del 28 de
 * septiembre paga octubre. Aquí se detectan los ingresos que llegan una vez al mes (nómina, pensión, alquiler que
 * cobras…) y su día típico, y cada cobro se imputa al mes cuya fecha esperada tiene más cerca:
 *
 * - Si suele llegar los últimos días, el del 28 de septiembre cuenta para octubre; y si un mes se retrasa al 1 de
 *   octubre, también cuenta para octubre (no hay dos nóminas en un mes ni ninguna en otro).
 * - Si suele llegar a primeros, cuenta para su mes; y si un mes se adelanta al 29 del anterior, para el siguiente.
 *
 * La paga extra no es el sueldo del mes siguiente: se queda en el mes en que se cobra. Si llega aparte, a cada mes le
 * paga una sola nómina y lo demás no se mueve; si llega en el mismo ingreso, se parte: al mes siguiente pasa una nómina
 * normal y el resto se queda.
 *
 * La fecha real no se toca: solo los cálculos por mes ven la fecha contable (el día 1 del mes imputado).
 */

const DAY = 86_400_000
const toMs = (d: ISODate) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate()
const round2 = (n: number) => Math.round(n * 100) / 100
const pad = (n: number) => String(n).padStart(2, '0')
const firstOf = (y: number, m: number): ISODate => {
  const t = new Date(Date.UTC(y, m - 1, 1))
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-01`
}

/** Días respecto al día 1 del mes: el 28 de un mes de 30 días es −3 (tres días antes del 1 siguiente); el 2, +1. */
export function dayOffset(date: ISODate): number {
  const [y, m, d] = date.split('-').map(Number)
  return d >= 16 ? d - daysIn(y, m) - 1 : d - 1
}

export interface PaydaySeries {
  categoryId: string
  /** Desfase típico respecto al día 1 (negativo: llega antes de que empiece el mes). */
  offset: number
  /** Cobros que se han imputado a otro mes. */
  shifted: number
  count: number
  /** Pagas extra que se quedan en el mes en que se cobraron. */
  extras: number
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  const k = Math.floor(s.length / 2)
  return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2
}

/** Lo que tiene que pasar de una nómina normal para que el resto sea una paga extra. */
const EXTRA_OVER = 1.3
/** Con cobros que varían más que esto (comisiones, autónomos), un mes alto no es una paga extra. */
const STEADY = 0.15
/** Diferencia de días a partir de la que manda la fecha; con menos, manda parecerse a la nómina de siempre. */
const SAME_DAYS = 2

/** «Paga extra», «Nómina extraordinaria»…; no las horas extra ni la extra prorrateada, que va en todas las nóminas. */
export function namesExtra(concept: string): boolean {
  const c = normalizeKey(concept)
  if (/prorrat|horas? extra/.test(c)) return false
  return /\b(pagas?|nomina)\b.{0,20}\bextra\b|\bp\.? ?extra\b|\bextraordinaria|\bextra (de )?(navidad|verano|junio|julio|diciembre)/.test(c)
}

/** Cobro que puede pagar un mes: el mes, lo lejos que cayó de su fecha esperada y si su concepto dice que es la extra. */
interface Pay {
  m: Movement
  target: ISODate
  next: boolean
  distance: number
  extra: boolean
}

/** La nómina de un mes, entre los cobros que le tocan: la que no se llama «extra», la más puntual y la más normal. */
function pickSalary(pays: Pay[], typical: number): Pay {
  const plain = pays.filter((p) => !p.extra)
  const from = plain.length ? plain : pays
  const nearest = Math.min(...from.map((p) => p.distance))
  return from.filter((p) => p.distance <= nearest + SAME_DAYS).reduce((a, b) => (Math.abs(b.m.amount - typical) < Math.abs(a.m.amount - typical) ? b : a))
}

/** Lo que es una nómina normal alrededor de la `i` (tres antes y tres después, sin contarla), y si es estable. */
function usualAround(salaries: Pay[], i: number): { usual: number; steady: boolean } {
  const near = [...salaries.slice(Math.max(0, i - 3), i), ...salaries.slice(i + 1, i + 4)].map((p) => p.m.amount)
  const usual = median(near)
  return { usual, steady: median(near.map((a) => Math.abs(a - usual))) <= usual * STEADY }
}

export interface PaydayShifts {
  /** Movimiento → día 1 del mes en que cuenta. */
  shifts: Map<string, ISODate>
  /** De los anteriores, los que traen la paga extra dentro → la parte que es nómina. */
  salaries: Map<string, number>
  series: PaydaySeries[]
}

/**
 * Fecha contable de los cobros que deben contar en otro mes y las series detectadas. Una serie es una categoría de
 * ingresos con un cobro grande al mes durante al menos tres meses; los ingresos pequeños de la misma categoría (un
 * reembolso) no se mueven.
 */
export function paydayShifts(movements: Movement[]): PaydayShifts {
  const byCat = new Map<string, Movement[]>()
  for (const m of movements) {
    if (m.kind !== 'income' || m.amount <= 0) continue
    const list = byCat.get(m.categoryId)
    if (list) list.push(m)
    else byCat.set(m.categoryId, [m])
  }
  const shifts = new Map<string, ISODate>()
  const salaries = new Map<string, number>()
  const series: PaydaySeries[] = []
  for (const [categoryId, list] of byCat) {
    if (list.length < 3) continue
    const typical = median(list.map((m) => m.amount))
    const main = list.filter((m) => m.amount >= typical * 0.5)
    const months = new Set(main.map((m) => m.date.slice(0, 7)))
    // Una vez al mes (con margen para las pagas extra y para algún mes con dos, cuando una se adelanta), y al menos
    // tres meses.
    if (months.size < 3 || main.length > months.size * 1.35) continue
    // Y de verdad periódico: llega la mayoría de los meses y siempre por las mismas fechas (±4 días). Una venta de
    // segunda mano de vez en cuando no es una nómina.
    const keys = [...months].sort()
    const span = (+keys.at(-1)!.slice(0, 4) - +keys[0].slice(0, 4)) * 12 + (+keys.at(-1)!.slice(5, 7) - +keys[0].slice(5, 7)) + 1
    if (months.size < span * 0.6) continue
    const offsets = main.map((m) => dayOffset(m.date))
    const offset = Math.round(median(offsets))
    if (median(offsets.map((o) => Math.abs(o - offset))) > 4) continue

    // Si casi todos los conceptos dicen «extra», es que la nómina se llama así: el nombre no distingue nada.
    const named = new Set(main.filter((m) => namesExtra(m.concept)).map((m) => m.id))
    if (named.size > main.length / 3) named.clear()

    let extras = 0
    const byTarget = new Map<ISODate, Pay[]>()
    for (const m of main) {
      // Una paga extra suelta no paga ningún mes. Si trae más que una nómina, puede llevar la nómina dentro.
      if (named.has(m.id) && m.amount < typical * EXTRA_OVER) {
        extras++
        continue
      }
      const [y, mo] = m.date.split('-').map(Number)
      const t = toMs(m.date)
      // Candidatos: su propio mes y el siguiente. Gana el que espera el cobro más cerca de cuando llegó.
      const own = Math.abs(t - toMs(firstOf(y, mo)) - offset * DAY)
      const next = Math.abs(t - toMs(firstOf(y, mo + 1)) - offset * DAY)
      const pay: Pay = { m, target: firstOf(y, next < own ? mo + 1 : mo), next: next < own, distance: Math.min(own, next) / DAY, extra: named.has(m.id) }
      const same = byTarget.get(pay.target)
      if (same) same.push(pay)
      else byTarget.set(pay.target, [pay])
    }

    // Una nómina por mes: lo que sobra es la paga extra y se queda donde llegó.
    const picked = [...byTarget.values()].map((pays) => {
      extras += pays.length - 1
      return pickSalary(pays, typical)
    })
    picked.sort((a, b) => a.target.localeCompare(b.target))
    let shifted = 0
    picked.forEach((p, i) => {
      if (!p.next) return
      shifts.set(p.m.id, p.target)
      shifted++
      const { usual, steady } = usualAround(picked, i)
      if (usual > 0 && p.m.amount >= usual * EXTRA_OVER && (steady || p.extra)) {
        salaries.set(p.m.id, round2(usual))
        extras++
      }
    })
    series.push({ categoryId, offset, shifted, count: main.length, extras })
  }
  return { shifts, salaries, series }
}

/**
 * Movimientos para los cálculos: los cobros imputados a otro mes llevan esa fecha y la real en `realDate`; los que
 * traen la paga extra dentro van en dos partes, cada una en su mes. Si no hay nada que mover, devuelve el mismo array
 * (las memorias de React no se invalidan).
 */
export function bookMovements(movements: Movement[]): Movement[] {
  const { shifts, salaries } = paydayShifts(movements)
  if (!shifts.size) return movements
  return movements.flatMap((m) => {
    const to = shifts.get(m.id)
    if (!to) return m
    const salary = salaries.get(m.id)
    if (salary === undefined) return { ...m, date: to, realDate: m.date }
    const split = { whole: m, salary, month: to.slice(0, 7) }
    return [
      { ...m, date: to, realDate: m.date, amount: salary, split },
      { ...m, id: `${m.id}#extra`, concept: namesExtra(m.concept) ? m.concept : `${m.concept} · paga extra`, amount: round2(m.amount - salary), split },
    ]
  })
}

/** El movimiento tal como está guardado: con su fecha real y entero. */
export function storedMovement({ realDate, split, ...m }: Movement): Movement {
  if (split) return split.whole
  return realDate ? { ...m, date: realDate } : m
}

/**
 * Para las listas: un cobro partido en nómina y paga extra se ve una sola vez y entero, aunque el filtro solo deje
 * pasar una de sus partes. Conserva `split` para contar qué parte es de otro mes.
 */
export function joinSplit(movements: Movement[]): Movement[] {
  if (!movements.some((m) => m.split)) return movements
  const seen = new Set<string>()
  return movements.flatMap((m) => {
    if (!m.split) return m
    const { whole } = m.split
    if (seen.has(whole.id)) return []
    seen.add(whole.id)
    return { ...whole, split: m.split }
  })
}

/** Fecha que se enseña: la real. */
export const shownDate = (m: Pick<Movement, 'date' | 'realDate'>): ISODate => m.realDate ?? m.date
