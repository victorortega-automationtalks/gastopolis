import { describe, expect, it } from 'vitest'
import { buildStress } from '../data/stress'
import { growthIndex } from '../scenes/city/growth'
import { layoutCity } from '../scenes/city/layout'
import { layoutRidge } from '../scenes/ridge/layout'
import { applyFilters } from './aggregate'
import { balanceBetween } from './balance'
import { DEFAULT_FILTERS } from './period'
import { moneyFlow } from './flow'
import { buildHierarchy } from './hierarchy'
import { cushionLayout, renderCushions } from '../scenes/dirstat/layout'
import { baselineFrom, project, DEFAULT_ASSUMPTIONS } from './lab'
import { detectLeaks } from './leaks'
import { detectRecurring } from './recurring'
import { seriesByBucket } from './ridgeSeries'
import { dailyAllowance } from './allowance'
import { suggestBudgets } from './budgets'
import { monthClose } from './monthClose'
import { budgetStatus, monthProjection, noSpendStreak, paceCause } from './insights'
import { buildFrames } from './timeline'
import { buildReports } from './reports/build'
import { REPORTS } from './reports/catalog'
import { reportsToPdf } from './reports/pdf'
import { reportsToXlsx } from './reports/sheet'
import { DEFAULT_SETTINGS } from './defaults'
import { autoContext } from './autocat'
import { classifyRows } from './classify'
import { reviewPlan, reviewStored } from './review'
import { suggestRules } from './ruleSuggest'
import { accountsOverview } from './accounts'
import { alikeOf } from './alike'
import { payOptions } from './fineFilter'
import { otherSide } from './transfers'
import { destinations, findLinks } from './virtual'
import { settle } from './yield'
import type { Account } from './types'

/**
 * Rendimiento con 12.000 movimientos en 8 años y 900 comercios. Los límites son holgados (la máquina de CI es lenta
 * y compartida): lo que vigilan es que nada se vuelva cuadrático. Los tiempos reales se imprimen con PERF=1.
 */
const { categories, movements } = buildStress(12000, 8)
const asOf = '2026-10-18'
const timings: [string, number][] = []
const time = <T>(name: string, fn: () => T): T => {
  const t0 = performance.now()
  const r = fn()
  timings.push([name, performance.now() - t0])
  return r
}

describe('rendimiento con 12.000 movimientos', () => {
  it('cada cálculo de pantalla tarda poco', () => {
    expect(movements.length).toBeGreaterThan(11000)
    const all = time('filtros', () => applyFilters(movements, { ...DEFAULT_FILTERS, period: { preset: 'all' } }, categories, asOf))
    time('filtros finos y búsqueda', () =>
      applyFilters(
        movements,
        { ...DEFAULT_FILTERS, period: { preset: 'all' }, search: 'zz qq', fine: { min: '1', without: 'zz', repeat: 'dup', weekdays: [1, 2, 3, 4, 5] } },
        categories,
        asOf,
      ),
    )
    const expenses = all.filter((m) => m.kind === 'expense')
    const root = time('jerarquía de la Ciudad', () => buildHierarchy(expenses, categories, ['category', 'concept'], 'Gastos'))
    time('WinDirStat: treemap con relieve (1600×500, ×2)', () => {
      const ds = cushionLayout(root, 1600, 500)
      return renderCushions(ds.leaves, 3200, 1000, 2)
    })
    const city = time('plano de la Ciudad', () => layoutCity(root, { depth: 2, heightBy: 'count', colorBy: 'category' }))
    const grow = time('índice de crecimiento', () => growthIndex(city, 'count'))
    const frames = buildFrames('2018-11-01', asOf, 'day')
    time(`${frames.length} fotogramas de crecimiento`, () => frames.forEach((f, i) => i % 7 === 0 && grow(f.to)))
    time('Cordillera (meses)', () => layoutRidge(seriesByBucket(movements, categories, 'expense', 'root', 'auto')))
    time('Cordillera (días)', () => layoutRidge(seriesByBucket(movements, categories, 'expense', 'root', 'day')))
    time('Balanza (un tramo)', () => balanceBetween(movements, categories, '2026-01-01', '2026-01-31'))
    time('Río', () => moneyFlow(movements, categories, { splitExpenses: true, expenseColor: '#f00', leftoverColor: '#0f0', deficitColor: '#ff0' }))
    time('recurrentes', () => detectRecurring(movements, asOf))
    time('fugas', () => detectLeaks(movements, categories, asOf, { antMax: 5, dupDays: 2 }))
    time('Inicio: presupuestos, proyección, racha', () => [
      budgetStatus(movements, categories, asOf),
      monthProjection(movements, asOf),
      noSpendStreak(movements, asOf),
    ])
    time('Inicio: lo que puedes gastar y el porqué', () => [
      dailyAllowance(movements, detectRecurring(movements, asOf), asOf),
      paceCause(movements, categories, asOf),
    ])
    time('cierre del mes', () => monthClose(movements, categories, [], '2026-09'))
    time('presupuestos sugeridos', () => suggestBudgets(movements, categories, asOf))
    time('sugerencias de reglas', () => suggestRules(movements, [], categories, []))
    time('Clasificar: propuestas con todo sin clasificar', () =>
      classifyRows(
        movements,
        [...categories, { id: 'sin', name: 'Sin clasificar', kind: 'expense' }],
        [...new Set(movements.map((m) => m.categoryId))].slice(0, 6),
      ),
    )
    // Conceptos todos distintos y con su nombre: el peor caso, porque no se repite ninguna lectura.
    const messy = movements.map((m, i) => ({ ...m, concept: `${m.concept} Luis Gil ${i}`, source: 'bank' as const }))
    const ctx = time('revisión: lo que se sabe de ti', () => autoContext(messy))
    const review = time('revisión de lo guardado', () => reviewStored(messy, categories, [], ctx, []))
    time('revisión: qué cambia', () => reviewPlan(review, {}))
    // Dos cuentas virtuales con sus intereses y todo lo demás en un banco.
    const base: Account = { id: 'otra', name: 'Otra', kind: 'other', color: '#000000', order: 1, opening: 1000, balanceAt: Date.parse('2018-11-01') }
    const accounts: Account[] = [
      { ...base, id: 'hucha', match: { words: ['ahorro'] }, interest: { rate: 2.5, tax: 19, every: 'month', next: '2018-12-01', day: 1 } },
      { ...base, match: { ibans: ['ES9020800000000000000100'] } },
    ]
    const links = time('cuentas virtuales: reconocer traspasos', () => findLinks(messy, accounts, ['sin']))
    expect(links.length).toBeGreaterThan(90)
    const at = new Map(links.map((l) => [l.id, l.accountId]))
    const linked = messy.map((m) => ({ ...m, accountId: 'banco', peerAccountId: at.get(m.id) }))
    expect(time('cuentas virtuales: intereses de 8 años', () => settle(accounts[0], linked, asOf))!.added.length).toBeGreaterThan(90)
    time('cuentas virtuales: destinos sin dueño', () => destinations(messy, accounts, categories))
    time('cuentas: resumen', () => accountsOverview(accounts, linked, '2026-10', 'EUR'))
    time('ficha: otros como este', () => alikeOf(messy[500], messy))
    time('ficha: el otro lado', () =>
      otherSide(
        messy.find((m) => m.kind === 'transfer')!,
        messy,
      ),
    )
    time('filtros: formas de pago', () => payOptions(messy))
    time('Laboratorio (10 años)', () => project(baselineFrom(movements, categories, asOf), [], { ...DEFAULT_ASSUMPTIONS, years: 10 }))
    if (import.meta.env.PERF) console.table(timings.map(([n, ms]) => ({ cálculo: n, ms: Math.round(ms * 10) / 10 })))
    for (const [name, ms] of timings) expect(ms, name).toBeLessThan(1500)
  })

  it('el informe completo (todo, en PDF y Excel) se genera en segundos', async () => {
    const t: [string, number][] = []
    let t0 = performance.now()
    const { docs, period } = buildReports(
      REPORTS.map((r) => r.id),
      {
        movements,
        categories,
        accounts: [],
        goals: [],
        decisions: [],
        scenarios: [],
        settings: DEFAULT_SETTINGS,
        period: { preset: 'all' },
        periodLabel: 'Todo',
        categoryIds: [],
        kinds: ['expense', 'income', 'transfer'],
        today: asOf,
      },
    )
    t.push(['informes (los 12)', performance.now() - t0])
    const bundle = { title: 'Informe completo', period, generatedAt: new Date(), currency: 'EUR', locale: 'es-ES', docs }
    t0 = performance.now()
    const pdf = await reportsToPdf(bundle)
    t.push([`PDF (${(pdf.length / 1e6).toFixed(1)} MB)`, performance.now() - t0])
    t0 = performance.now()
    reportsToXlsx(bundle)
    t.push(['Excel', performance.now() - t0])
    if (import.meta.env.PERF) console.table(t.map(([n, ms]) => ({ informe: n, ms: Math.round(ms) })))
    for (const [name, ms] of t) expect(ms, name).toBeLessThan(name === 'informes (los 12)' ? 1500 : 6000)
  }, 30000)
})
