import { outflow } from './accounts'
import { nextOccurrence, type Recurring } from './recurring'
import type { ISODate, Movement } from './types'

export interface Allowance {
  /** Lo que ya ha entrado este mes. */
  income: number
  /** Lo que sueles cobrar de aquí a fin de mes (la nómina que aún no ha llegado). */
  expected: number
  spent: number
  /** Cargos fijos que faltan por pasar este mes. */
  pending: { label: string; date: ISODate; amount: number }[]
  pendingTotal: number
  /** Apartado: lo que ya has movido a ahorro este mes o, si es más, lo que sueles mover. */
  setAside: number
  /** Lo que queda libre después de todo lo anterior (puede ser negativo). */
  free: number
  /** Días que quedan, contando hoy. */
  days: number
  /** Lo libre repartido entre los días que quedan (0 si no queda nada). */
  perDay: number
}

/** Meses anteriores que se miran para saber qué es lo habitual. */
const MONTHS = 3
const round2 = (n: number) => Math.round(n * 100) / 100

function median(xs: number[]): number {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  const i = Math.floor(s.length / 2)
  return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2
}

/**
 * Cuánto puedes gastar al día hasta fin de mes: lo que ha entrado (y lo que sueles cobrar todavía), menos lo gastado,
 * los cargos fijos que faltan y lo que apartas a ahorro. Prudente a propósito: ante la duda, resta. Null si no se sabe
 * de ningún ingreso, porque entonces no hay de qué restar.
 */
export function dailyAllowance(
  movements: Pick<Movement, 'date' | 'amount' | 'kind' | 'auto' | 'still'>[],
  recurring: Recurring[],
  today: ISODate,
): Allowance | null {
  const [y, m, day] = today.split('-').map(Number)
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const cur = today.slice(0, 7)
  const monthEnd: ISODate = `${cur}-${String(lastDay).padStart(2, '0')}`
  const past = new Map(
    Array.from({ length: MONTHS }, (_, i) => [new Date(Date.UTC(y, m - 2 - i, 1)).toISOString().slice(0, 7), { income: 0, later: 0, moved: 0, active: false }]),
  )

  let income = 0
  let spent = 0
  let moved = 0
  for (const mv of movements) {
    // Los intereses que calcula la app se quedan donde están: no son dinero para gastar.
    if (mv.auto?.type === 'interest') continue
    const k = mv.date.slice(0, 7)
    if (k === cur) {
      if (mv.date > today) continue
      if (mv.kind === 'income') income += mv.amount
      else if (mv.kind === 'expense') spent -= mv.amount
      else moved += outflow(mv)
      continue
    }
    const p = past.get(k)
    if (!p) continue
    p.active = true
    if (mv.kind === 'income') {
      p.income += mv.amount
      if (+mv.date.slice(8, 10) > day) p.later += mv.amount
    } else if (mv.kind === 'transfer') p.moved += outflow(mv)
  }

  const months = [...past.values()].filter((p) => p.active)
  // Si la nómina se ha adelantado, no se espera otra: entre lo cobrado y lo que falta no se pasa de un mes normal.
  const room = Math.max(0, median(months.map((p) => p.income)) - income)
  const expected = Math.min(median(months.map((p) => p.later)), room)
  if (income + expected <= 0) return null

  const pending: Allowance['pending'] = []
  for (const r of recurring) {
    if (!r.active) continue
    for (let d = r.nextDate; d <= monthEnd; d = nextOccurrence(d, r.cadence)) pending.push({ label: r.label, date: d, amount: r.amount })
  }
  pending.sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount)
  const pendingTotal = pending.reduce((a, p) => a + p.amount, 0)

  // Lo neto: traspasar entre dos cuentas propias (sale de una y entra en otra) no es apartar.
  const setAside = Math.max(0, moved, median(months.map((p) => Math.max(0, p.moved))))
  const free = income + expected - spent - pendingTotal - setAside
  const days = lastDay - day + 1
  return {
    income: round2(income),
    expected: round2(expected),
    spent: round2(spent),
    pending,
    pendingTotal: round2(pendingTotal),
    setAside: round2(setAside),
    free: round2(free),
    days,
    perDay: free > 0 ? Math.floor(free / days) : 0,
  }
}
