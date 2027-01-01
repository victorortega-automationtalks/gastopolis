import { describe, expect, it } from 'vitest'
import { cushionLayout } from '../scenes/dirstat/layout'
import { growthIndex } from '../scenes/city/growth'
import { layoutCity } from '../scenes/city/layout'
import { layoutRidge } from '../scenes/ridge/layout'
import { amountAs, grossOf, shareOf, totals, turnPhrase } from './aggregate'
import { dailyAllowance } from './allowance'
import { balanceBetween } from './balance'
import { calendarMonth } from './calendar'
import { categoryStats } from './categoryStats'
import { DEFAULT_SETTINGS } from './defaults'
import { moneyFlow } from './flow'
import { goalEntries } from './goals'
import { buildHierarchy } from './hierarchy'
import { budgetStatus, monthProjection, noSpendStreak, usualPace } from './insights'
import { baselineFrom, leverMonthly } from './lab'
import { detectLeaks } from './leaks'
import { monthClose } from './monthClose'
import { detectRecurring } from './recurring'
import { buildReports } from './reports/build'
import { seriesByBucket } from './ridgeSeries'
import { monthlyByCategory, monthlyTotals } from './series'
import { fromPocket } from './transfers'
import type { Category, Goal, Kind, Movement } from './types'

/** Lo que te devuelven está en gastos con signo positivo y resta. Aquí se comprueba que resta igual en todas las pantallas. */
const cat = (id: string, kind: Kind, budgetMonthly?: number): Category => ({
  ...{ id, name: id, kind, parentId: null, color: '#3987e5', icon: 'Tag', order: 0 },
  budgetMonthly,
})
const cats = [cat('cenas', 'expense', 100), cat('ocio', 'expense'), cat('bizum', 'expense', 50), cat('nomina', 'income')]
let n = 0
const mv = (date: string, amount: number, categoryId: string, concept = `Zurbar ${categoryId}`): Movement => ({
  ...{ id: `m${n++}`, date, amount, categoryId, concept, conceptKey: concept.toLowerCase(), kind: cats.find((c) => c.id === categoryId)!.kind },
  ...{ tags: [], source: 'bank' as const, createdAt: n },
})
const ms = [
  mv('2026-05-02', 1500, 'nomina'),
  mv('2026-05-04', -80, 'cenas', 'Zurbabar'),
  mv('2026-05-05', 20, 'cenas', 'Bizum de Luis'),
  mv('2026-05-05', 20, 'cenas', 'Bizum de Eva'),
  mv('2026-05-09', -60, 'ocio', 'Zurbaconcierto'),
  // Han vuelto 45 € que no se sabe de qué eran.
  mv('2026-05-10', 45, 'bizum', 'Bizum de Ana'),
]
const MONTH = { from: '2026-05-01', to: '2026-05-31' }
const SPENT = 80 - 40 + 60 - 45

describe('lo devuelto resta', () => {
  it('la misma cifra de gastos en todas las pantallas, y ni un euro más de ingresos', () => {
    const t = totals(ms)
    const flow = moneyFlow(ms, cats, { expenseColor: '#e00', leftoverColor: '#0e0', deficitColor: '#f80' })
    const reports = buildReports(['summary', 'monthly', 'categories', 'matrix', 'budgets'], {
      ...{ movements: ms, categories: cats, accounts: [], goals: [], decisions: [], scenarios: [], settings: DEFAULT_SETTINGS },
      ...{ period: { preset: 'all' }, periodLabel: 'Todo', categoryIds: [], kinds: ['expense', 'income', 'transfer'], today: MONTH.to },
    }).docs
    const total = (id: string, title: string) => {
      const s = reports.find((d) => d.id === id)!.sections.find((x) => x.kind === 'table' && x.title.startsWith(title))!
      return s.kind === 'table' ? s.total! : []
    }
    const spent: Record<string, number> = {
      Movimientos: t.expense,
      Ciudad: buildHierarchy(
        ms.filter((m) => m.kind === 'expense'),
        cats,
        ['category', 'concept'],
        'Gastos',
      ).value,
      Balanza: balanceBetween(ms, cats, MONTH.from, MONTH.to).expenseTotal,
      Río: flow.nodes.find((x) => x.id === '1:gastos')!.value,
      Calendario: calendarMonth(ms, '2026-05', MONTH.to).expense,
      'Inicio, este mes': usualPace(ms, MONTH.to).spent,
      'Inicio, últimos meses': monthlyTotals(ms)[0].expense,
      'Inicio, previsión': monthProjection(ms, MONTH.to).spent,
      Cordillera: seriesByBucket(ms, cats, 'expense', 'root', 'month').rows.reduce((a, r) => a + r.total, 0),
      'Por mes y categoría': monthlyByCategory(ms, cats, 'expense').rows.reduce((a, r) => a + r.total, 0),
      Categorías: -[...categoryStats(ms, cats).all].reduce((a, [id, s]) => a + (id === 'nomina' ? 0 : s.total), 0),
      Laboratorio: baselineFrom(ms, cats, MONTH.to).expenses,
      'Cierre del mes': monthClose(ms, cats, [], '2026-05').expense,
      'Informe mes a mes': total('monthly', 'Mes a mes')[2] as number,
      'Informe por categoría': total('categories', 'Gastos')[1] as number,
      'Informe por meses': total('matrix', 'Gastos').at(-1) as number,
    }
    for (const [where, v] of Object.entries(spent)) expect(v, where).toBeCloseTo(SPENT)
    expect(t.income).toBe(1500)
    expect(flow.total).toBe(1500)
  })

  it('el mismo porcentaje en todas las pantallas: las partes suman el 100 % aunque haya vuelto dinero', () => {
    // Cenas 40 y ocio 60, con 45 devueltos aparte: sobre los 55 netos serían un 73 % y un 109 %.
    const share = shareOf(monthlyByCategory(ms, cats, 'expense').rows.map((r) => r.total))
    expect([share(60), share(40), share(-45)]).toEqual([0.6, 0.4, null])
    expect(shareOf([-5, -1])(-1)).toBeNull()
    expect(shareOf([])(0)).toBeNull()

    const root = buildHierarchy(
      ms.filter((m) => m.kind === 'expense'),
      cats,
      ['category', 'concept'],
      'Gastos',
    )
    expect(grossOf(root.children!.map((c) => c.value))).toBe(100)
    const at = growthIndex(layoutCity(root, { depth: 1, heightBy: 'value', colorBy: 'category' }), 'value', root)
    expect([at('2026-05-04').gross, at('2026-05-31').gross]).toEqual([80, 100])

    const b = balanceBetween(ms, cats, MONTH.from, MONTH.to)
    expect(b.expense.map((s) => +(s.weight / b.expenseTotal).toFixed(6))).toEqual([0.6, 0.4])

    const [doc] = buildReports(['categories'], {
      ...{ movements: ms, categories: cats, accounts: [], goals: [], decisions: [], scenarios: [], settings: DEFAULT_SETTINGS },
      ...{ period: { preset: 'all' }, periodLabel: 'Todo', categoryIds: [], kinds: ['expense'], today: MONTH.to },
    }).docs
    const table = doc.sections.find((s) => s.kind === 'table')!
    expect(table.kind === 'table' && [...table.rows, table.total!].map((r) => r[2])).toEqual([0.6, 0.4, null, 1])
  })

  it('Balanza: las franjas suman el platillo, y lo que sobra de los Bizum se dice aparte', () => {
    const b = balanceBetween(ms, cats, MONTH.from, MONTH.to)
    expect(b.expense.map((s) => [s.categoryId, s.value])).toEqual([
      ['ocio', 60],
      ['cenas', 40],
    ])
    expect(b.expense.reduce((a, s) => a + s.weight, 0)).toBeCloseTo(b.expenseTotal)
    expect(b.returned).toBe(45)
  })

  it('Cordillera: un tramo en el que vuelve más de lo que sale queda a ras de suelo, sin NaN', () => {
    for (const bucket of ['day', 'week', 'month'] as const) {
      const l = layoutRidge(seriesByBucket(ms, cats, 'expense', 'root', bucket))
      expect(l.rows.map((r) => r.categoryId).sort()).toEqual(['cenas', 'ocio'])
      for (const r of l.rows) for (const v of [...r.heights, ...r.profile]) expect(v >= 0 && Number.isFinite(v)).toBe(true)
    }
  })

  it('Ciudad y WinDirStat: donde sobra no se construye, y al reproducir ningún edificio pasa de su altura', () => {
    const root = buildHierarchy(
      ms.filter((m) => m.kind === 'expense'),
      cats,
      ['category', 'concept'],
      'Gastos',
    )
    const city = layoutCity(root, { depth: 2, heightBy: 'value', colorBy: 'heat' })
    expect(city.districts.map((d) => d.node.categoryId).sort()).toEqual(['cenas', 'ocio'])
    for (const b of city.buildings) expect([b.x, b.z, b.w, b.d, b.h].every(Number.isFinite)).toBe(true)
    // Cenas tiene un comercio y dos Bizum que lo rebajan: un edificio, no tres.
    expect(city.buildings.map((b) => b.node.label).sort()).toEqual(['Zurbabar', 'Zurbaconcierto'])
    const at = growthIndex(layoutCity(root, { depth: 1, heightBy: 'value', colorBy: 'category' }), 'value', root)
    expect(Math.max(...at('2026-05-04').ratio)).toBeLessThanOrEqual(1)
    expect(at('2026-05-04').total).toBe(80)
    expect(at('2026-05-31').total).toBeCloseTo(SPENT)
    const ds = cushionLayout(root, 300, 200)
    expect(ds.leaves.reduce((a, l) => a + l.rect.w * l.rect.h, 0)).toBeCloseTo(300 * 200, 3)
    // Si solo ha vuelto dinero, no hay ciudad que dibujar.
    const none = buildHierarchy([mv('2026-05-10', 45, 'bizum')], cats, ['category', 'concept'], 'Gastos')
    expect(layoutCity(none, { depth: 2, heightBy: 'value', colorBy: 'category' }).buildings).toEqual([])
  })

  it('que te devuelvan dinero no es gastar: ni rompe una racha ni es un cargo, y un presupuesto lo descuenta', () => {
    const cal = calendarMonth(ms, '2026-05', '2026-05-10')
    expect(cal.noSpendDays).toBe(8)
    expect(noSpendStreak(ms, '2026-05-10')).toBe(1)
    expect(budgetStatus(ms, cats, MONTH.to).map((b) => [b.category.id, b.spent])).toEqual([
      ['cenas', 40],
      ['bizum', -45],
    ])
    const back = [1, 2, 3, 4, 5].map((m) => mv(`2026-0${m}-03`, 9.99, 'bizum', 'Zurbaflix a medias'))
    expect(detectRecurring(back, MONTH.to).filter((r) => r.categoryId === 'bizum')).toEqual([])
    expect(detectLeaks([...back, ...back.map((m) => ({ ...m, id: `${m.id}b` }))], cats, MONTH.to, { antMax: 5, dupDays: 2 })).toEqual([])
    // Recortar una categoría donde sobra no ahorra nada.
    expect(leverMonthly(baselineFrom(ms, cats, MONTH.to), { type: 'cut', categoryId: 'bizum', pct: 0.5 } as never)).toBe(0)
  })

  it('al cambiar de tipo, lo del banco conserva su sentido y lo apuntado a mano se corrige', () => {
    const bank = { amount: 20, kind: 'income' as const, source: 'bank' as const }
    expect(amountAs('expense', bank)).toBe(20)
    expect(amountAs('expense', { ...bank, source: 'manual' })).toBe(-20)
    // Apuntado a mano, pero el banco lo ha confirmado.
    expect(amountAs('expense', { ...bank, source: 'manual', externalId: 'x' })).toBe(20)
    expect(amountAs('transfer', { ...bank, amount: -20, source: 'manual' })).toBe(-20)
  })

  it('al pasar movimientos a otro tipo se dice lo que ocurre de verdad, no lo que se supone por el tipo', () => {
    const [entra, sale, amano] = [
      { amount: 20, kind: 'expense' as const, source: 'bank' as const },
      { amount: -5, kind: 'expense' as const, source: 'bank' as const },
      { amount: -8, kind: 'expense' as const, source: 'manual' as const },
    ]
    const money = (v: number) => `${v} €`
    // Un gasto donde lo que hay es dinero que volvió: al pasarlo a ingreso, suma.
    expect(turnPhrase('income', [entra], money)).toBe('Suman 20 € a lo ingresado.')
    expect(turnPhrase('income', [sale], money)).toBe('Restan 5 € de lo ingresado.')
    expect(turnPhrase('income', [entra, sale, amano], money)).toBe('Suman 28 € a lo ingresado y restan 5 €.')
    expect(turnPhrase('expense', [{ ...entra, kind: 'income' }], money)).toBe('Restan 20 € de lo gastado.')
    expect(turnPhrase('transfer', [sale], money)).toBe('Dejan de contar como gasto o ingreso.')
    expect(turnPhrase('expense', [entra, sale], money)).toBeUndefined()
    expect(turnPhrase('income', [], money)).toBeUndefined()
  })
})

describe('lo que se aparta', () => {
  it('es lo mismo en todas las pantallas: un traspaso que solo cambia de sitio no suma en ninguna', () => {
    const tcats = [...cats, cat('aho', 'transfer'), cat('tras', 'transfer')]
    const t = (date: string, amount: number, categoryId: string, p: Partial<Movement> = {}): Movement => ({
      ...mv(date, 1, 'nomina', 'Zurba traspaso'),
      ...{ amount, categoryId, kind: 'transfer' as const },
      ...p,
    })
    const [banco, hucha] = [{ accountId: 'banco' }, { accountId: 'hucha' }]
    const all = fromPocket(
      [
        mv('2026-05-02', 1500, 'nomina'),
        t('2026-05-03', -300, 'aho', { ...banco, peerAccountId: 'hucha' }),
        t('2026-05-20', 50, 'aho', { ...banco, peerAccountId: 'hucha' }),
        t('2026-05-04', -200, 'tras', { ...banco, peerAccountId: 'monzo' }),
        // Apuntado en la hucha: de una cuenta que no está aquí, a Monzo, y lo que ya trajo el banco.
        t('2026-05-21', 40, 'aho', hucha),
        t('2026-05-22', -15, 'aho', { ...hucha, peerAccountId: 'monzo' }),
        t('2026-05-23', -25, 'aho', banco),
        t('2026-05-24', 25, 'aho', hucha),
        // Y lo que trae cada banco de un traspaso entre los dos.
        t('2026-05-25', -70, 'tras', banco),
        t('2026-05-26', 70, 'tras', { accountId: 'otro' }),
      ],
      { own: 'tras', refunds: [], saving: ['hucha'] },
    )
    const SAVED = 300 - 50 + 40 - 15 + 25
    const { docs } = buildReports(['summary', 'monthly', 'categories'], {
      ...{ movements: all, categories: tcats, accounts: [], goals: [], decisions: [], scenarios: [], settings: DEFAULT_SETTINGS },
      ...{ period: { preset: 'all' }, periodLabel: 'Todo', categoryIds: [], kinds: ['expense', 'income', 'transfer'], today: MONTH.to },
    })
    const table = (id: string, title: string) => {
      const s = docs.find((d) => d.id === id)!.sections.find((x) => x.kind === 'table' && x.title.startsWith(title))!
      return s.kind === 'table' ? s.total! : []
    }
    const goal = { id: 'g', name: 'Viaje', target: 1000, startDate: '2026-01-01', linkedCategoryIds: ['aho', 'tras'], contributions: [] }
    const flow = moneyFlow(all, tcats, { expenseColor: '#e00', leftoverColor: '#0e0', deficitColor: '#f80' })
    const saved: Record<string, number> = {
      Movimientos: -totals(all).transfer,
      Balanza: balanceBetween(all, tcats, MONTH.from, MONTH.to).saved,
      Río: flow.nodes.filter((x) => x.kind === 'transfer').reduce((a, x) => a + x.value, 0),
      'Inicio, últimos meses': -monthlyTotals(all)[0].transfer,
      Laboratorio: baselineFrom(all, tcats, MONTH.to).setAside,
      Objetivos: goalEntries(goal as unknown as Goal, all, MONTH.to).reduce((a, e) => a + e.amount, 0),
      'Cuánto puedes gastar': dailyAllowance(all, [], MONTH.to)!.setAside,
      'Informe mes a mes': table('monthly', 'Mes a mes')[4] as number,
      'Informe por categoría': table('categories', 'Transferencias')[1] as number,
    }
    for (const [where, v] of Object.entries(saved)) expect(v, where).toBeCloseTo(SAVED)
  })
})
