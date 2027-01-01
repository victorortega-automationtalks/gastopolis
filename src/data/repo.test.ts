import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { detectTables } from '../import/detect'
import { buildPlan, defaultTableConfig } from '../import/plan'
import { readBuffer, type SheetGrid } from '../import/read'
import { accountsOverview, mirror } from '../model/accounts'
import { totals } from '../model/aggregate'
import { asideOf, fromPocket, pocketOf } from '../model/transfers'
import { db, GastopolisDB } from './db'
import { queries } from './queries'
import Dexie from 'dexie'
import {
  addContribution,
  addMovement,
  applyBankSync,
  applyImport,
  applyReview,
  applyRulesToExisting,
  assignAccount,
  bankFallbacks,
  changeClassified,
  clearPeer,
  classifyMany,
  classifyRefunds,
  createAccount,
  createCategory,
  createGoal,
  createRule,
  createStarterCategories,
  decideLeak,
  deleteAccount,
  deleteCategory,
  deleteMovements,
  deleteScenario,
  ensureAutoCategory,
  exportBackup,
  getSettings,
  loadSample,
  mergeCategories,
  moveToCategory,
  moveAccount,
  moveRule,
  recategorize,
  removeSample,
  resetAll,
  refreshCategoryColors,
  restoreBackup,
  restoreMovements,
  saveAccount,
  saveBankSecret,
  saveScenario,
  saveSettings,
  setAccountBalance,
  setBudgets,
  setCategoryKind,
  setNote,
  setPeer,
  settleAccounts,
  splitCategory,
  toCSV,
  toStored,
  undoAssign,
  undoCategoryChange,
  undoClassified,
  undoImport,
  undoLinks,
  undoPeer,
  undoReview,
  updateCategory,
  updateMovement,
  validateBackup,
} from './repo'
import { buildSample } from './sample'
import { AUTO_CATEGORIES } from '../model/autocat'
import { DEFAULT_ASSUMPTIONS } from '../model/lab'
import type { Movement } from '../model/types'

const sheet: SheetGrid = {
  name: 'Hoja',
  rowOffset: 0,
  colOffset: 0,
  date1904: false,
  rows: [
    ['GASTOS', null, null, null, null, 'INGRESOS'],
    ['Fecha', 'Concepto', 'Categoría', 'Importe', null, 'Fecha', 'Concepto', 'Categoría', 'Importe'],
    ['01/01/2025', 'Repsol', 'Gasolina', '-50', null, '01/01/2025', 'Nómina', 'Trabajo', '1500'],
    ['02/01/2025', 'Revolut', 'Cryptos', '-200', null, '05/01/2025', 'Ahorro 2024', 'Ahorro', '400'],
    ['03/01/2025', 'Repsol', 'Gasolina', '-40', null, null, null, null, null],
  ],
}
const source = { fileName: 'test.xlsx', sheets: [sheet] }

async function importOnce() {
  const existing = { movements: await db.movements.toArray(), categories: await db.categories.toArray() }
  const plan = buildPlan(source, detectTables(sheet).map(defaultTableConfig), existing)
  return applyImport(plan)
}

beforeEach(async () => {
  await resetAll()
})

describe('importación', () => {
  it('crea categorías y movimientos con el tipo correcto', async () => {
    const r = await importOnce()
    expect(r).toMatchObject({ movements: 5, categories: 4 })
    const cats = await db.categories.toArray()
    expect(cats.find((c) => c.name === 'Cryptos')?.kind).toBe('transfer')
    expect(cats.find((c) => c.name === 'Ahorro')?.kind).toBe('transfer')
    const t = totals(await db.movements.toArray())
    expect(t).toMatchObject({ income: 1500, expense: 90, transfer: 200, net: 1410 })
  })

  it('no duplica al importar dos veces el mismo archivo', async () => {
    await importOnce()
    const second = await importOnce()
    expect(second.movements).toBe(0)
    expect(await db.movements.count()).toBe(5)
  })

  it('deshace una importación', async () => {
    const r = await importOnce()
    await undoImport(r.batchId)
    expect(await db.movements.count()).toBe(0)
    expect(await db.batches.count()).toBe(0)
  })
})

/** Todo lo que puede cambiar al fusionar o dividir. */
const everything = async () => {
  const by = <T extends { id: string }>(xs: T[]) => xs.sort((a, b) => a.id.localeCompare(b.id))
  return [
    by(await db.categories.toArray()),
    by(await db.movements.toArray()),
    by(await db.rules.toArray()),
    by(await db.goals.toArray()),
    by(await db.scenarios.toArray()),
    by(await db.classified.toArray()),
  ]
}

describe('categorías', () => {
  it('al cambiar el tipo, los movimientos cambian de signo', async () => {
    await importOnce()
    const gasolina = (await db.categories.toArray()).find((c) => c.name === 'Gasolina')!
    await setCategoryKind(gasolina.id, 'income')
    const ms = await db.movements.where('categoryId').equals(gasolina.id).toArray()
    expect(ms.every((m) => m.kind === 'income' && m.amount > 0)).toBe(true)
  })

  it('fusiona al borrar y exige destino si hay movimientos', async () => {
    await importOnce()
    const cats = await db.categories.toArray()
    const gasolina = cats.find((c) => c.name === 'Gasolina')!
    const trabajo = cats.find((c) => c.name === 'Trabajo')!
    await expect(deleteCategory(gasolina.id, null)).rejects.toThrow()
    await deleteCategory(gasolina.id, trabajo.id)
    const moved = await db.movements.where('categoryId').equals(trabajo.id).toArray()
    expect(moved).toHaveLength(3)
    expect(moved.every((m) => m.amount > 0)).toBe(true)
  })

  it('fusionar junta los movimientos sin tocar importes, y se lleva reglas, subcategorías, escenarios e historial', async () => {
    const [a, b] = await Promise.all(['Bares F', 'Cafés F'].map((name) => createCategory({ name, kind: 'expense' })))
    const sub = await createCategory({ name: 'Té F', kind: 'expense', parentId: b })
    await setBudgets([
      { id: a, budget: 100 },
      { id: b, budget: 20 },
    ])
    const m1 = await addMovement({ date: '2026-10-01', amount: 5, concept: 'Zurba', categoryId: a })
    const m2 = await addMovement({ date: '2026-10-02', amount: 2, concept: 'Quelo', categoryId: a })
    const [entry] = await classifyMany([{ name: 'Quelo', ids: [m2], categoryId: b, rule: { matchType: 'contains', pattern: 'quelo' } }])
    await saveScenario({ name: 'Menos', levers: [{ id: 'l', type: 'cut', categoryId: b, pct: 0.3 }], assumptions: DEFAULT_ASSUMPTIONS })
    const before = await everything()

    const change = await mergeCategories([a, b], a, { name: 'Bares y cafés F' })
    expect(await db.categories.get(b)).toBeUndefined()
    expect(await db.categories.get(a)).toMatchObject({ name: 'Bares y cafés F', budgetMonthly: 120 })
    expect((await db.categories.get(sub))!.parentId).toBe(a)
    expect((await db.movements.bulkGet([m1, m2])).map((m) => [m!.categoryId, m!.amount])).toEqual([
      [a, -5],
      [a, -2],
    ])
    expect((await db.rules.toArray()).find((r) => r.pattern === 'quelo')!.set.categoryId).toBe(a)
    expect((await db.scenarios.toArray()).at(-1)!.levers[0]).toMatchObject({ categoryId: a })
    expect(await db.classified.get(entry)).toMatchObject({ categoryId: a, categoryName: 'Bares y cafés F' })

    await undoCategoryChange(change)
    expect(await everything()).toEqual(before)
  })

  it('fusionar no mezcla tipos y pide al menos dos', async () => {
    const e = await createCategory({ name: 'Gasto F', kind: 'expense' })
    const i = await createCategory({ name: 'Ingreso F', kind: 'income' })
    await expect(mergeCategories([e, i], e)).rejects.toThrow(/mismo tipo/)
    await expect(mergeCategories([e], e)).rejects.toThrow(/al menos dos/)
  })

  it('dividir saca a una nueva solo lo elegido, con sus reglas y su objetivo, y se puede deshacer', async () => {
    const foreign = await createCategory({ name: 'Ajena D', kind: 'transfer' })
    const a = await createCategory({ name: 'Ahorro D', kind: 'transfer' })
    await createCategory({ name: 'Detrás D', kind: 'transfer' })
    const ids = []
    for (const [concept, amount] of [
      ['Zurba', -10],
      ['Zurba', -20],
      ['Quelo', -30],
    ] as const)
      ids.push(await addMovement({ date: '2026-10-01', amount, concept, categoryId: a }))
    await createRule({ matchType: 'contains', pattern: 'zurba', categoryId: a })
    await createRule({ matchType: 'contains', pattern: 'quelo', categoryId: a })
    const goal = await createGoal({ name: 'Casa D', icon: 'House', color: '#fff', target: 1000, initial: 0, startDate: '2026-01-01', linkedCategoryIds: [a] })
    const other = await addMovement({ date: '2026-10-01', amount: -1, concept: 'Ajeno', categoryId: foreign })
    const before = await everything()

    await expect(splitCategory(a, [ids[0]], ' ahorro d ')).rejects.toThrow(/Ya tienes/)
    await expect(splitCategory(a, [other], 'Nueva D')).rejects.toThrow(/Elige/)
    const change = await splitCategory(a, [ids[0], ids[1], other], 'Nueva D')
    const id = change.created!
    expect((await db.movements.bulkGet([...ids, other])).map((m) => m!.categoryId === id)).toEqual([true, true, false, false])
    expect((await db.movements.bulkGet(ids)).map((m) => m!.amount)).toEqual([-10, -20, -30])
    const rules = await db.rules.toArray()
    expect(['zurba', 'quelo'].map((p) => rules.find((r) => r.pattern === p)!.set.categoryId)).toEqual([id, a])
    expect((await db.goals.get(goal))!.linkedCategoryIds).toEqual([a, id])
    const names = (await queries.categoriesInOrder()).map((c) => c.name)
    expect(names.slice(names.indexOf('Ahorro D'))).toEqual(['Ahorro D', 'Nueva D', 'Detrás D'])

    await undoCategoryChange(change)
    expect(await everything()).toEqual(before)
  })

  it('mover a otra que ya existe se lleva solo lo elegido y sus reglas, sin tocar importes, y se deshace', async () => {
    const a = await createCategory({ name: 'Gasto M', kind: 'expense' })
    const t = await createCategory({ name: 'Traspasos M', kind: 'transfer' })
    const i = await createCategory({ name: 'Ingreso M', kind: 'income' })
    const m1 = await addMovement({ date: '2026-10-01', amount: 10, concept: 'Zurba', categoryId: a })
    const m2 = await addMovement({ date: '2026-10-01', amount: 20, concept: 'Quelo', categoryId: a })
    await createRule({ matchType: 'contains', pattern: 'zurba', categoryId: a })
    const before = await everything()
    await expect(moveToCategory(a, [m1], i)).rejects.toThrow(/tipo/)
    await expect(moveToCategory(a, [m1], a)).rejects.toThrow(/Elige/)
    const change = await moveToCategory(a, [m1], t)
    expect((await db.movements.bulkGet([m1, m2])).map((m) => [m!.categoryId, m!.kind, m!.amount])).toEqual([
      [t, 'transfer', -10],
      [a, 'expense', -20],
    ])
    expect((await db.rules.toArray())[0].set.categoryId).toBe(t)
    // De traspasos a ingreso, solo lo que entra.
    await expect(moveToCategory(t, [m1], i)).rejects.toThrow(/tipo/)
    await undoCategoryChange(change)
    expect(await everything()).toEqual(before)
  })

  it('deshacer respeta lo que se haya cambiado después', async () => {
    const a = await createCategory({ name: 'Origen R', kind: 'expense' })
    const z = await createCategory({ name: 'Otra R', kind: 'expense' })
    const [m1, m2] = [
      await addMovement({ date: '2026-10-01', amount: 5, concept: 'Uno', categoryId: a }),
      await addMovement({ date: '2026-10-01', amount: 6, concept: 'Dos', categoryId: a }),
    ]
    const change = await splitCategory(a, [m1], 'Nueva R')
    await recategorize([m1], z)
    await recategorize([m2], change.created!)
    await undoCategoryChange(change)
    expect((await db.movements.bulkGet([m1, m2])).map((m) => m!.categoryId)).toEqual([z, change.created])
    expect(await db.categories.get(change.created!)).toBeDefined()
  })

  it('al borrar pasando los movimientos a otra, las reglas no se quedan huérfanas', async () => {
    const [a, b] = await Promise.all(['Vieja B', 'Destino B'].map((name) => createCategory({ name, kind: 'expense' })))
    await addMovement({ date: '2026-10-01', amount: 5, concept: 'Zurba', categoryId: a })
    const rule = await createRule({ matchType: 'contains', pattern: 'zurba', categoryId: a })
    await deleteCategory(a, b)
    expect((await db.rules.get(rule))!.set.categoryId).toBe(b)
  })

  it('impide ciclos y padres de otro tipo', async () => {
    const a = await db.categories.add({ id: 'a', name: 'A', kind: 'expense', parentId: null, color: '#fff', icon: 'X', order: 0 })
    await db.categories.add({ id: 'b', name: 'B', kind: 'expense', parentId: 'a', color: '#fff', icon: 'X', order: 1 })
    await db.categories.add({ id: 'c', name: 'C', kind: 'income', parentId: null, color: '#fff', icon: 'X', order: 2 })
    await expect(updateCategory(a, { parentId: 'b' })).rejects.toThrow(/ciclo/)
    await expect(updateCategory('b', { parentId: 'c' })).rejects.toThrow(/tipo/)
  })
})

describe('colores de las categorías', () => {
  it('separa los repetidos una sola vez, también al restaurar una copia antigua, y las nuevas no repiten', async () => {
    const ids = await Promise.all(['Uno C', 'Dos C'].map((name) => createCategory({ name, kind: 'expense', color: '#3987e5' })))
    const colors = async () => (await db.categories.bulkGet(ids)).map((c) => c!.color)
    await db.settings.clear()
    const old = await exportBackup()
    await refreshCategoryColors()
    const fixed = await colors()
    expect(new Set(fixed).size).toBe(2)
    // Lo que elijas después se respeta aunque repita.
    await Promise.all(ids.map((id) => db.categories.update(id, { color: '#3987e5' })))
    await refreshCategoryColors()
    expect(new Set(await colors()).size).toBe(1)
    await restoreBackup(validateBackup(JSON.parse(JSON.stringify(old))))
    expect(await colors()).toEqual(fixed)
    const used = (await db.categories.where('kind').equals('expense').toArray()).map((c) => c.color)
    expect(used).not.toContain((await db.categories.get(await createCategory({ name: 'Tres C', kind: 'expense' })))!.color)
  })
})

describe('exportar e importar', () => {
  /** El CSV de la app, leído como lo leería cualquiera que lo abra. */
  async function reimport(csv: string) {
    const file = readBuffer('gastopolis.csv', new TextEncoder().encode(csv).buffer as ArrayBuffer)
    const existing = { movements: await db.movements.toArray(), categories: await db.categories.toArray() }
    const plan = buildPlan(file, file.sheets.flatMap(detectTables).map(defaultTableConfig), existing)
    return { plan, result: await applyImport(plan) }
  }

  it('lo exportado vuelve a entrar con las mismas cifras, también lo que te devolvieron', async () => {
    const cena = await createCategory({ name: 'Cenas X', kind: 'expense' })
    const sueldo = await createCategory({ name: 'Sueldo X', kind: 'income' })
    const tras = await createCategory({ name: 'Traspasos entre mis cuentas', kind: 'transfer' })
    const cuenta = await createAccount({ name: 'Cuenta; de diario', kind: 'other', color: '#2563eb', icon: 'Wallet' })
    for (const [date, amount, concept, categoryId, back] of [
      ['2026-10-01', 40, 'Zurba', cena, false],
      ['2026-10-02', 25, 'Zurba', cena, false],
      ['2026-10-03', 18, 'Zurba', cena, false],
      ['2026-10-04', 30, 'Zurba', cena, true],
      ['2026-10-05', 1500, 'Quelo', sueldo, false],
      ['2026-10-06', 60, 'Quelo', sueldo, true],
      ['2026-10-07', -200, 'Orla', tras, false],
    ] as const)
      await addMovement({ date, amount, concept, categoryId, back, accountId: cuenta })
    const before = await db.movements.toArray()
    const csv = toCSV(before, await db.categories.toArray(), await db.accounts.toArray())
    expect(csv.split('\n')[0]).toBe('\uFEFFFecha;Concepto;Categoría;Importe;Tipo;Cuenta;Notas')
    expect(csv).toContain('2026-10-04;Zurba;Cenas X;30,00;gasto;"Cuenta; de diario";')
    // Sin la lista de cuentas, la columna queda vacía en vez de enseñar un identificador.
    expect(toCSV(before, await db.categories.toArray())).toContain('2026-10-04;Zurba;Cenas X;30,00;gasto;;')

    // Sobre los mismos datos no entra nada dos veces.
    expect((await reimport(csv)).result.movements).toBe(0)

    await resetAll()
    expect((await reimport(csv)).result).toMatchObject({ movements: 7, categories: 3 })
    const after = await db.movements.toArray()
    const lines = (ms: typeof after) => ms.map((m) => `${m.date} ${m.concept} ${m.amount} ${m.kind}`).sort()
    expect(lines(after)).toEqual(lines(before))
    expect(totals(after)).toMatchObject({ expense: 53, income: 1440, net: 1387 })
  })

  it('lo que entra en una categoría que resta del gasto se queda en ella, sin darle la vuelta ni crear otra igual', async () => {
    const back = await createCategory({ name: 'Bizum recibidos', kind: 'expense' })
    const { plan, result } = await reimport(
      'Fecha;Concepto;Categoría;Importe;Tipo\n2026-10-04;Zurba;Bizum recibidos;30,00;ingreso\n2026-10-05;Quelo;Orla;12,00;ingreso',
    )
    expect(plan.categories.find((c) => c.name === 'Bizum recibidos')).toMatchObject({ kind: 'expense', existingId: back })
    expect(result).toMatchObject({ movements: 2, categories: 1 })
    expect((await db.categories.toArray()).filter((c) => c.name === 'Bizum recibidos')).toHaveLength(1)
    expect((await db.movements.toArray()).find((m) => m.concept === 'Zurba')).toMatchObject({ amount: 30, kind: 'expense', categoryId: back })
  })
})

describe('movimientos', () => {
  it('aplica el signo según la categoría', async () => {
    await importOnce()
    const cats = await db.categories.toArray()
    const gasolina = cats.find((c) => c.name === 'Gasolina')!
    const id = await addMovement({ date: '2025-02-01', amount: 30, concept: '  Cepsa ', categoryId: gasolina.id })
    const m = await db.movements.get(id)
    expect(m).toMatchObject({ amount: -30, kind: 'expense', concept: 'Cepsa', conceptKey: 'cepsa', source: 'manual' })
    const trabajo = cats.find((c) => c.name === 'Trabajo')!
    await recategorize([id], trabajo.id)
    expect((await db.movements.get(id))?.amount).toBe(30)
  })

  it('lo que te devuelven resta en su categoría; lo que dice el banco nunca cambia de sentido', async () => {
    const [cena, sueldo, tras] = await Promise.all([
      createCategory({ name: 'Cenas D', kind: 'expense' }),
      createCategory({ name: 'Sueldo D', kind: 'income' }),
      createCategory({ name: 'Traspasos D', kind: 'transfer' }),
    ])
    const typed = { date: '2026-10-01', concept: 'Zurba', back: true }
    const [a, b, c] = [
      await addMovement({ ...typed, amount: 12, categoryId: cena }),
      await addMovement({ ...typed, amount: 50, categoryId: sueldo }),
      await addMovement({ ...typed, amount: -30, categoryId: tras }),
    ]
    const amounts = async (...ids: string[]) => (await db.movements.bulkGet(ids)).map((m) => m!.amount)
    expect(await amounts(a, b, c)).toEqual([12, -50, -30])
    expect(totals(await db.movements.bulkGet([a, b]).then((ms) => ms.map((m) => m!)))).toMatchObject({ expense: -12, income: -50 })

    // Lo trajo el banco: al pasarlo a un gasto sigue entrando, aunque se edite el importe o el concepto.
    const bank = await addMovement({ date: '2026-10-02', amount: 20, concept: 'Quelo', categoryId: sueldo })
    await db.movements.update(bank, { source: 'bank' })
    await recategorize([bank], cena)
    expect(await amounts(bank)).toEqual([20])
    await updateMovement(bank, { date: '2026-10-02', amount: 25, concept: 'Quelo', categoryId: cena })
    expect(await amounts(bank)).toEqual([25])

    // Desde Clasificar se dice qué era, no si entró o salió: ni lo apuntado a mano se da la vuelta.
    const hand = await addMovement({ date: '2026-10-02', amount: 9, concept: 'Quelo', categoryId: sueldo })
    const [entry] = await classifyMany([{ name: 'Quelo', ids: [hand], categoryId: cena }])
    expect(await db.movements.get(hand)).toMatchObject({ amount: 9, kind: 'expense' })
    await undoClassified([entry])
    expect(await db.movements.get(hand)).toMatchObject({ amount: 9, kind: 'income' })
  })
})

describe('revisión de lo guardado', () => {
  it('se aplica entera sin cambiar un importe, y se deshace dejando todo como estaba', async () => {
    const bizum = await createCategory({ name: 'Bizum recibidos', kind: 'income' })
    const child = await createCategory({ name: 'De casa', kind: 'income', parentId: bizum })
    const cenas = await createCategory({ name: 'Cenas V', kind: 'expense' })
    const gas = await createCategory({ name: 'Gasolina V', kind: 'expense' })
    const add = (concept: string, amount: number, categoryId: string) => addMovement({ date: '2026-10-01', amount, concept, categoryId })
    const [cena, otra, jeje, bar, taller, zurba, deja] = [
      await add('Bizum cena', 20, bizum),
      await add('Bizum cena', 10, bizum),
      await add('Bizum jeje', 5, bizum),
      await add('Bar Zurbalejos', 8, gas),
      await add('Quelo Zurbalejos', 9, gas),
      await add('Zurbalejos Centro', 40, gas),
      await add('Yota Zurbalejos', 3, gas),
    ]
    const wide = await createRule({ matchType: 'contains', pattern: 'zurbalejos', categoryId: gas })
    const ofCena = await createRule({ matchType: 'contains', pattern: 'bizum cena', categoryId: bizum })
    const before = await everything()
    const all = [cena, otra, jeje, bar, taller, zurba, deja]
    const amounts = async () => (await db.movements.bulkGet(all)).map((m) => m!.amount)
    const sums = await amounts()

    const receipt = await applyReview({
      turns: [{ id: bizum, ids: [jeje] }],
      moves: [
        { from: bizum, categoryId: cenas, ids: [cena, otra] },
        { from: gas, auto: { key: 'x', name: 'Taller V', kind: 'expense' }, ids: [bar, taller] },
        { from: gas, categoryId: gas, ids: [deja] },
      ],
      rules: [{ id: wide, pattern: 'zurbalejos centro' }],
    })
    const taller2 = (await db.categories.toArray()).find((c) => c.name === 'Taller V')!
    expect((await db.movements.bulkGet(all)).map((m) => [m!.categoryId, m!.kind])).toEqual([
      [cenas, 'expense'],
      [cenas, 'expense'],
      [bizum, 'expense'],
      [taller2.id, 'expense'],
      [taller2.id, 'expense'],
      [gas, 'expense'],
      [gas, 'expense'],
    ])
    expect(await amounts()).toEqual(sums)
    expect(await db.categories.get(bizum)).toMatchObject({ kind: 'expense' })
    // La regla de lo que se va se va con ello; la demasiado amplia se queda con el comercio.
    expect([(await db.rules.get(ofCena))!.set.categoryId, (await db.rules.get(wide))!.pattern]).toEqual([cenas, 'zurbalejos centro'])
    const log = await queries.classifiedNewestFirst()
    expect(log.map((e) => [e.name, e.items.length, !!e.turned])).toEqual([
      ['Lo que hay en «Bizum recibidos» resta', 1, true],
      ['Bizum cena', 2, false],
      ['Estaban en «Gasolina V»', 2, false],
      ['Yota Zurbalejos', 1, false],
    ])
    await expect(changeClassified(log[0].id, cenas)).rejects.toThrow()

    expect(await undoReview(receipt)).toBeGreaterThan(0)
    await db.categories.delete(taller2.id)
    expect(await everything()).toEqual(before)
    expect((await db.categories.get(child))!.parentId).toBe(bizum)
  })

  it('no toca lo que se haya movido entretanto, y deshacer respeta lo que cambies después', async () => {
    const [a, b, c] = await Promise.all(['A V', 'B V', 'C V'].map((name) => createCategory({ name, kind: 'expense' })))
    const ids = [
      await addMovement({ date: '2026-10-01', amount: 1, concept: 'Uno', categoryId: a }),
      await addMovement({ date: '2026-10-01', amount: 2, concept: 'Dos', categoryId: a }),
      await addMovement({ date: '2026-10-01', amount: 3, concept: 'Tres', categoryId: a }),
    ]
    await recategorize([ids[0]], c)
    const receipt = await applyReview({ turns: [], moves: [{ from: a, categoryId: b, ids }], rules: [] })
    const where = async () => (await db.movements.bulkGet(ids)).map((m) => m!.categoryId)
    expect(await where()).toEqual([c, b, b])
    await recategorize([ids[1]], c)
    expect(await undoReview(receipt)).toBe(1)
    expect(await where()).toEqual([c, c, a])
  })

  it('si la categoría que dejó de ser de ingreso desaparece, ya no se puede volver atrás (y no se intenta)', async () => {
    const [bizum, otra] = [await createCategory({ name: 'Bizum recibidos', kind: 'income' }), await createCategory({ name: 'Otra V', kind: 'expense' })]
    const id = await addMovement({ date: '2026-10-01', amount: 5, concept: 'Bizum', categoryId: bizum })
    const receipt = await applyReview({ turns: [{ id: bizum, ids: [id] }], moves: [], rules: [] })
    const change = await mergeCategories([bizum, otra], otra)
    expect(await db.classified.count()).toBe(0)
    expect(await undoReview(receipt)).toBe(0)
    expect(await db.movements.get(id)).toMatchObject({ categoryId: otra, kind: 'expense', amount: 5 })
    // Al deshacer la fusión vuelve también lo apuntado.
    await undoCategoryChange(change)
    expect(await undoReview(receipt)).toBe(1)
    expect(await db.movements.get(id)).toMatchObject({ categoryId: bizum, kind: 'income', amount: 5 })
  })
})

describe('copias y ejemplo', () => {
  it('exporta y restaura una copia completa', async () => {
    await importOnce()
    const backup = await exportBackup()
    await resetAll()
    await restoreBackup(validateBackup(JSON.parse(JSON.stringify(backup))))
    expect(await db.movements.count()).toBe(5)
    expect(() => validateBackup({ app: 'otra' })).toThrow()
  })

  it('al restaurarla en otro equipo se queda la calidad gráfica de ese equipo, y cuenta como copia hecha', async () => {
    await saveSettings({ quality: 'high', theme: 'polar', lastBackupAt: undefined })
    const backup = await exportBackup()
    await saveSettings({ quality: 'low', theme: 'neon' })
    await restoreBackup(validateBackup(JSON.parse(JSON.stringify(backup))))
    expect(await getSettings()).toMatchObject({ quality: 'low', theme: 'polar', lastBackupAt: Date.parse(backup.exportedAt) })
  })

  it('carga y retira los datos de ejemplo sin tocar los propios', async () => {
    await importOnce()
    const sample = buildSample(new Date(2025, 6, 3))
    await loadSample(sample)
    expect(await db.movements.count()).toBe(5 + sample.movements.length)
    await removeSample()
    expect(await db.movements.count()).toBe(5)
    expect((await db.categories.toArray()).some((c) => c.id.startsWith('sample-'))).toBe(false)
  })

  it('el ejemplo es determinista y no llega al futuro', () => {
    const a = buildSample(new Date(2025, 6, 3))
    const b = buildSample(new Date(2025, 6, 3))
    expect(a.movements.length).toBe(b.movements.length)
    expect(a.movements.every((m) => m.date <= '2025-07-03')).toBe(true)
    expect(a.movements.length).toBeGreaterThan(500)
  })
})

describe('consultas de los hooks', () => {
  it('todas funcionan con el esquema (índices incluidos)', async () => {
    await importOnce()
    for (const [name, q] of Object.entries(queries)) {
      await expect(q(), name).resolves.not.toThrow()
    }
    const cats = await queries.categoriesInOrder()
    expect(cats.map((c) => c.order)).toEqual([...cats.map((c) => c.order)].sort((a, b) => a - b))
  })
})

describe('reglas en el repositorio', () => {
  it('se aplican al importar y a lo ya guardado', async () => {
    await importOnce()
    const cats = await db.categories.toArray()
    const trabajo = cats.find((c) => c.name === 'Trabajo')!
    const cryptos = cats.find((c) => c.name === 'Cryptos')!
    // Una regla que lleva «Repsol» a Cryptos (transferencia): cambia el tipo y conserva el signo.
    await createRule({ matchType: 'contains', pattern: 'repsol', categoryId: cryptos.id })
    expect(await applyRulesToExisting()).toBe(2)
    const repsol = await db.movements.filter((m) => m.concept === 'Repsol').toArray()
    expect(repsol.every((m) => m.categoryId === cryptos.id && m.kind === 'transfer' && m.amount < 0)).toBe(true)
    // Una regla de gasto a ingreso no se aplica.
    await createRule({ matchType: 'equals', pattern: 'revolut', categoryId: trabajo.id })
    expect(await applyRulesToExisting()).toBe(0)
  })

  it('el plan de importación usa las reglas y no crea categorías vacías', async () => {
    await importOnce()
    await resetAll()
    await db.categories.add({ id: 'gas', name: 'Combustible', kind: 'expense', parentId: null, color: '#fff', icon: 'Fuel', order: 0 })
    await createRule({ matchType: 'contains', pattern: 'repsol', categoryId: 'gas' })
    const existing = { movements: [], categories: await db.categories.toArray(), rules: await db.rules.toArray() }
    const plan = buildPlan(source, detectTables(sheet).map(defaultTableConfig), existing)
    expect(plan.stats.ruled).toBe(2)
    expect(plan.categories.find((c) => c.name === 'Gasolina')?.count).toBe(0)
    const r = await applyImport(plan)
    expect(await db.movements.where('categoryId').equals('gas').count()).toBe(2)
    expect((await db.categories.toArray()).some((c) => c.name === 'Gasolina')).toBe(false)
    expect(r.movements).toBe(5)
  })

  it('reordena por prioridad', async () => {
    await db.categories.add({ id: 'a', name: 'A', kind: 'expense', parentId: null, color: '#fff', icon: 'X', order: 0 })
    const r1 = await createRule({ matchType: 'contains', pattern: 'x', categoryId: 'a' })
    const r2 = await createRule({ matchType: 'contains', pattern: 'y', categoryId: 'a' })
    await moveRule(r2, -1)
    expect((await queries.rulesByPriority()).map((r) => r.id)).toEqual([r2, r1])
  })
})

describe('objetivos y fugas en el repositorio', () => {
  it('una categoría de ahorro solo alimenta un objetivo', async () => {
    const base = { icon: 'House', color: '#fff', target: 1000, initial: 0, startDate: '2025-01-01' }
    const a = await createGoal({ ...base, name: 'Casa', linkedCategoryIds: ['ahorro'] })
    const b = await createGoal({ ...base, name: 'Coche', linkedCategoryIds: ['ahorro', 'otro'] })
    expect((await db.goals.get(a))?.linkedCategoryIds).toEqual([])
    expect((await db.goals.get(b))?.linkedCategoryIds).toEqual(['ahorro', 'otro'])
    await addContribution(b, { date: '2025-02-01', amount: 50 })
    expect((await db.goals.get(b))?.contributions).toHaveLength(1)
  })

  it('las decisiones viajan en la copia y se borran con todo', async () => {
    await decideLeak('fees', 'kept', 72)
    const backup = await exportBackup()
    expect(backup.decisions).toHaveLength(1)
    await resetAll()
    expect(await db.decisions.count()).toBe(0)
    await restoreBackup(validateBackup(JSON.parse(JSON.stringify(backup))))
    expect(await db.decisions.count()).toBe(1)
    // Copias antiguas sin decisiones también valen.
    const { decisions: _omit, ...old } = backup
    void _omit
    expect(validateBackup(old).decisions).toEqual([])
  })

  it('el historial de Clasificar viaja en la copia, se puede deshacer al restaurar y se borra con todo', async () => {
    const [a, b] = await Promise.all(['Antes H', 'Después H'].map((name) => createCategory({ name, kind: 'expense' })))
    const id = await addMovement({ date: '2026-10-01', amount: 5, concept: 'Zurba', categoryId: a })
    const [entry] = await classifyMany([{ name: 'Zurba', ids: [id], categoryId: b }])
    const backup = await exportBackup()
    await resetAll()
    expect(await db.classified.count()).toBe(0)
    await restoreBackup(validateBackup(JSON.parse(JSON.stringify(backup))))
    expect(await undoClassified([entry])).toBe(1)
    expect((await db.movements.get(id))!.categoryId).toBe(a)
    // Copias antiguas, sin historial, también valen.
    const { classified: _omit, ...old } = backup
    void _omit
    await restoreBackup(validateBackup(JSON.parse(JSON.stringify(old))))
    expect(await db.classified.count()).toBe(0)
  })

  it('los escenarios del Laboratorio se guardan, viajan en la copia y se borran', async () => {
    const id = await saveScenario({ name: 'Menos ocio', levers: [{ id: 'l', type: 'cut', categoryId: 'ocio', pct: 0.3 }], assumptions: DEFAULT_ASSUMPTIONS })
    await saveScenario({ id, name: 'Menos ocio (30 %)', levers: [], assumptions: DEFAULT_ASSUMPTIONS })
    expect(await db.scenarios.count()).toBe(1)
    expect((await queries.scenarios())[0].name).toBe('Menos ocio (30 %)')
    const backup = await exportBackup()
    await resetAll()
    expect(await db.scenarios.count()).toBe(0)
    await restoreBackup(validateBackup(JSON.parse(JSON.stringify(backup))))
    expect(await db.scenarios.count()).toBe(1)
    await deleteScenario(id)
    expect(await db.scenarios.count()).toBe(0)
  })

  it('los ajustes guardados antes reciben los valores nuevos por defecto', async () => {
    await db.settings.put({ id: 'settings', currency: 'USD', locale: 'es-ES', fiscalYearStart: 1, theme: 'neon', quality: 'auto' })
    expect(await getSettings()).toMatchObject({ currency: 'USD', leakAntMax: 5, leakDupDays: 2 })
    expect(await queries.settings()).toMatchObject({ leakAntMax: 5 })
  })
})

describe('consulta de movimientos', () => {
  it('de más reciente a más antiguo; a igual fecha, por id descendente (como el índice)', async () => {
    await db.movements.bulkAdd(
      [
        ['a', '2025-01-02'],
        ['c', '2025-03-01'],
        ['b', '2025-01-02'],
      ].map(([id, date]) => ({
        id,
        date,
        amount: -1,
        kind: 'expense' as const,
        concept: id,
        conceptKey: id,
        categoryId: 'x',
        tags: [],
        source: 'manual' as const,
        createdAt: 0,
      })),
    )
    expect((await queries.movementsByDateDesc()).map((m) => m.id)).toEqual(['c', 'b', 'a'])
  })
})

describe('migración de la base de datos', () => {
  it('una base v1 abre en v2 conservando los datos', async () => {
    const name = 'mig-' + Math.random()
    const v1 = new Dexie(name)
    v1.version(1).stores({
      movements: 'id, date, kind, categoryId, conceptKey, importBatchId',
      categories: 'id, kind, parentId, order',
      merchants: 'id',
      rules: 'id, priority',
      goals: 'id',
      batches: 'id, importedAt',
      settings: 'id',
    })
    await v1.table('categories').add({ id: 'c', name: 'C', kind: 'expense', parentId: null, color: '#fff', icon: 'X', order: 0 })
    v1.close()
    const v2 = new GastopolisDB(name)
    expect(await v2.categories.count()).toBe(1)
    await v2.decisions.add({ id: 'x', status: 'ignored', decidedAt: 0, yearlyCost: 0 })
    expect(await v2.decisions.count()).toBe(1)
    expect(await v2.scenarios.count()).toBe(0)
    v2.close()
  })

  it('el saldo de las cuentas de antes de la 0.29 cuenta desde que se abre; una copia suya, desde que se hizo', async () => {
    const name = 'mig-' + Math.random()
    const v5 = new Dexie(name)
    v5.version(5).stores({ accounts: 'id, order' })
    const old = { kind: 'cash', color: '#16a34a', order: 1 }
    await v5.table('accounts').bulkAdd([
      { ...old, id: 'cartera', name: 'Cartera', opening: 80 },
      { ...old, id: 'hucha', name: 'Hucha' },
      { ...old, id: 'banco', name: 'Banco', kind: 'bank', bank: { currency: 'EUR' } },
    ])
    v5.close()
    const since = Date.now()
    const now = new GastopolisDB(name)
    const [cartera, ...others] = await now.accounts.bulkGet(['cartera', 'hucha', 'banco'])
    expect(cartera).toMatchObject({ opening: 80 })
    expect(cartera!.balanceAt).toBeGreaterThanOrEqual(since)
    expect(others.map((a) => a!.balanceAt)).toEqual([undefined, undefined])
    now.close()

    await createAccount({ name: 'Cartera', kind: 'cash', opening: 80 })
    const copy = await exportBackup()
    await restoreBackup(
      validateBackup({ ...copy, accounts: copy.accounts!.map((a) => ({ ...a, balanceAt: undefined })), exportedAt: '2026-11-05T10:00:00.000Z' }),
    )
    expect((await db.accounts.toArray())[0].balanceAt).toBe(Date.parse('2026-11-05T10:00:00.000Z'))
  })
})

describe('cuentas y banco', () => {
  beforeEach(async () => {
    await createStarterCategories()
  })
  const link = (over = {}) => ({
    provider: 'enablebanking' as const,
    aspsp: { name: 'BBVA', country: 'ES' },
    accountUid: 'u1',
    currency: 'EUR',
    sessionId: 's1',
    validUntil: '2027-04-01T00:00:00Z',
    ...over,
  })

  it('aplica una sincronización entera: nuevos, enlazados, traspasos y estado de la cuenta', async () => {
    const cat = await db.categories.toArray()
    const expense = cat.find((c) => c.kind === 'expense')!
    const bbva = await createAccount({ name: 'BBVA', kind: 'bank', bank: link() })
    const rev = await createAccount({ name: 'Revolut', kind: 'bank', bank: link({ accountUid: 'u2' }) })
    const manual = await addMovement({ date: '2026-10-09', amount: 12.5, concept: 'Lidl', categoryId: expense.id })
    const fb = await bankFallbacks()
    // Se crean una vez y luego se reutilizan.
    expect(await bankFallbacks()).toEqual(fb)
    const base = { tags: [], source: 'bank' as const, createdAt: 0, conceptKey: 'x', concept: 'x' }
    await applyBankSync(
      bbva,
      {
        added: [{ ...base, id: 'out', date: '2026-10-15', amount: -200, kind: 'expense', categoryId: fb.expense, accountId: bbva, externalId: 'eb:1' }],
        linked: [{ id: manual, externalId: 'eb:2' }],
      },
      { pairs: [], categoryId: fb.transfer },
      { lastSyncAt: 1, syncedThrough: '2026-10-19' },
    )
    await applyBankSync(
      rev,
      {
        added: [{ ...base, id: 'in', date: '2026-10-15', amount: 200, kind: 'income', categoryId: fb.income, accountId: rev, externalId: 'eb:3' }],
        linked: [],
      },
      { pairs: [['out', 'in']], categoryId: fb.transfer },
      { lastSyncAt: 2 },
    )
    const out = await db.movements.get('out')
    const inn = await db.movements.get('in')
    expect([out?.kind, out?.amount, inn?.kind, inn?.amount]).toEqual(['transfer', -200, 'transfer', 200])
    expect(await db.movements.get(manual)).toMatchObject({ accountId: bbva, externalId: 'eb:2' })
    expect((await db.accounts.get(bbva))?.bank).toMatchObject({ syncedThrough: '2026-10-19', lastSyncAt: 1, sessionId: 's1' })
  })

  it('al deshacer, nunca se guarda la fecha contable de la nómina inteligente', async () => {
    const cat = (await db.categories.toArray()).find((c) => c.kind === 'income')!
    const id = await addMovement({ date: '2026-09-28', amount: 2000, concept: 'Nómina', categoryId: cat.id })
    const m = (await db.movements.get(id))!
    await db.movements.delete(id)
    await restoreMovements([{ ...m, date: '2026-10-01', realDate: '2026-09-28' }])
    const back = (await db.movements.get(id))!
    expect(back.date).toBe('2026-09-28')
    expect('realDate' in back).toBe(false)
  })

  it('el saldo de una cuenta a mano sigue lo que se apunta, y poner en ella lo que no tiene cuenta no lo cambia', async () => {
    const cat = (await db.categories.toArray()).find((c) => c.kind === 'expense')!
    const id = await createAccount({ name: 'Cartera', kind: 'cash', icon: 'Coins' })
    const balance = async () => {
      const a = (await db.accounts.get(id))!
      return a.opening! + (await db.movements.filter((m) => m.accountId === id).toArray()).reduce((n, m) => n + m.amount, 0)
    }
    await addMovement({ date: '2026-10-01', amount: 10, concept: 'Café', categoryId: cat.id, accountId: id })
    await setAccountBalance(id, 120.35)
    expect(await balance()).toBeCloseTo(120.35)
    await addMovement({ date: '2026-10-02', amount: 20, concept: 'Cine', categoryId: cat.id, accountId: id })
    expect(await balance()).toBeCloseTo(100.35)
    await addMovement({ date: '2026-09-02', amount: 7, concept: 'Importado', categoryId: cat.id })
    const loose = await db.movements.filter((m) => !m.accountId).count()
    expect(loose).toBeGreaterThan(0)
    const receipt = await assignAccount(id)
    expect([receipt.ids.length, await db.movements.filter((m) => !m.accountId).count()]).toEqual([loose, 0])
    expect(await balance()).toBeCloseTo(100.35)
    await undoAssign(receipt)
    expect(await db.movements.filter((m) => !m.accountId).count()).toBe(loose)
    expect(await balance()).toBeCloseTo(100.35)
    await setAccountBalance(id, undefined)
    expect((await db.accounts.get(id))!.opening).toBeUndefined()
    await deleteAccount(id, true)
  })

  it('las cuentas se reordenan', async () => {
    const before = (await db.accounts.orderBy('order').toArray()).map((a) => a.id)
    const x = await createAccount({ name: 'X', kind: 'other' })
    const y = await createAccount({ name: 'Y', kind: 'other' })
    await moveAccount(y, -1)
    await moveAccount(x, 1)
    expect((await db.accounts.orderBy('order').toArray()).map((a) => a.id)).toEqual([...before, y, x])
    await deleteAccount(x)
    await deleteAccount(y)
  })

  it('clasifica varios grupos de una vez, sin repetir reglas, y se deshace entero', async () => {
    const cats = await db.categories.toArray()
    const [c1, c2] = cats.filter((c) => c.kind === 'expense')
    const ids = await Promise.all(['Zeta 1', 'Zeta 2', 'Yota'].map((concept) => addMovement({ date: '2026-10-01', amount: 5, concept, categoryId: c1.id })))
    const before = (await db.movements.bulkGet(ids)).map((m) => m!)
    const rules = await db.rules.count()
    const rule = { matchType: 'contains' as const, pattern: 'zeta' }
    const made = await classifyMany([
      { name: 'Zeta', ids: ids.slice(0, 2), categoryId: c2.id, rule },
      { name: 'Eta', ids: ids.slice(2), auto: { key: 'x', name: 'Categoría inventada', kind: 'expense' }, rule },
    ])
    const log = await queries.classifiedNewestFirst()
    expect(log.map((e) => [e.id, e.name, !!e.ruleId, e.items.length])).toEqual([
      [made[0], 'Zeta', true, 2],
      [made[1], 'Eta', false, ids.length - 2],
    ])
    expect(await db.rules.count()).toBe(rules + 1)
    const nueva = (await db.categories.toArray()).find((c) => c.name === 'Categoría inventada')!
    expect((await db.movements.bulkGet(ids)).map((m) => m!.categoryId)).toEqual([c2.id, c2.id, nueva.id])

    // Cambiar una decisión se lleva también su regla.
    await changeClassified(made[0], nueva.id)
    expect((await db.movements.get(ids[0]))!.categoryId).toBe(nueva.id)
    expect((await db.rules.get(log[0].ruleId!))!.set.categoryId).toBe(nueva.id)

    // Deshacer respeta lo escrito después (una nota) y lo que se haya cambiado a mano.
    await setNote([ids[0]], 'La de siempre')
    await recategorize([ids[1]], c2.id)
    expect(await undoClassified(made)).toBe(ids.length - 1)
    expect(await db.movements.bulkGet(ids)).toEqual([{ ...before[0], notes: 'La de siempre' }, { ...before[1], categoryId: c2.id }, ...before.slice(2)])
    expect(await db.rules.count()).toBe(rules)
    expect(await db.classified.count()).toBe(0)
    await deleteMovements(ids)
  })

  it('si la categoría de antes ya no existe, deshacer lo deja sin clasificar', async () => {
    const [a, b] = await Promise.all(['Antes', 'Después'].map((name) => createCategory({ name, kind: 'expense' })))
    const id = await addMovement({ date: '2026-10-01', amount: 5, concept: 'Café', categoryId: a })
    const [entry] = await classifyMany([{ name: 'Café', ids: [id], categoryId: b }])
    await db.categories.delete(a)
    await undoClassified([entry])
    const m = (await db.movements.get(id))!
    expect([(await db.categories.get(m.categoryId))!.name, m.kind, m.amount]).toEqual(['Sin clasificar', 'expense', -5])
  })

  it('las compras devueltas también se apuntan y se deshacen con su signo', async () => {
    const [g, i] = await Promise.all([createCategory({ name: 'Ropa Z', kind: 'expense' }), createCategory({ name: 'Otros Z', kind: 'income' })])
    const out = await addMovement({ date: '2026-10-01', amount: 30, concept: 'Zeta', categoryId: g })
    const back = await addMovement({ date: '2026-10-05', amount: 30, concept: 'Zeta', categoryId: i })
    const before = await db.movements.bulkGet([out, back])
    const id = await classifyRefunds([[out, back]], '1 compra devuelta')
    expect((await db.movements.bulkGet([out, back])).map((m) => [m!.kind, m!.amount])).toEqual([
      ['transfer', -30],
      ['transfer', 30],
    ])
    expect(await undoClassified([id])).toBe(2)
    expect(await db.movements.bulkGet([out, back])).toEqual(before)
  })

  it('una nota no pierde el texto original del banco, y quitarla lo devuelve', async () => {
    const cat = await createCategory({ name: 'Zeta', kind: 'expense' })
    const id = await addMovement({ date: '2026-10-01', amount: 5, concept: 'Zurba', categoryId: cat })
    await db.movements.update(id, { source: 'bank', notes: 'COMPRA TARJ. 1234XXXXXXXX9876 ZURBA' })
    await setNote([id], ' Regalo ')
    expect(await db.movements.get(id)).toMatchObject({ notes: 'Regalo', bankText: 'COMPRA TARJ. 1234XXXXXXXX9876 ZURBA' })
    await setNote([id], '')
    expect((await db.movements.get(id))!.notes).toBe('COMPRA TARJ. 1234XXXXXXXX9876 ZURBA')
  })

  it('quitar una cuenta conserva sus movimientos (sin cuenta) o los borra, según se pida', async () => {
    const cat = (await db.categories.toArray())[0]
    const cash = await createAccount({ name: 'Cartera', kind: 'cash' })
    const a = await addMovement({ date: '2026-10-01', amount: 5, concept: 'Café', categoryId: cat.id, accountId: cash })
    await deleteAccount(cash)
    expect((await db.movements.get(a))?.accountId).toBeUndefined()
    const other = await createAccount({ name: 'Hucha', kind: 'other' })
    const b = await addMovement({ date: '2026-10-01', amount: 5, concept: 'Café', categoryId: cat.id, accountId: other })
    await deleteAccount(other, true)
    expect(await db.movements.get(b)).toBeUndefined()
  })

  it('las copias llevan las cuentas pero nunca la credencial del banco', async () => {
    await createAccount({ name: 'BBVA', kind: 'bank', bank: link() })
    await saveBankSecret({ appId: 'app', privateKeyPem: '-----BEGIN PRIVATE KEY-----x', redirectUrl: 'http://localhost:47823/callback' })
    const b = await exportBackup()
    expect(b.accounts).toHaveLength(1)
    expect(JSON.stringify(b)).not.toContain('PRIVATE KEY')
    await restoreBackup(validateBackup(JSON.parse(JSON.stringify(b))))
    expect(await db.accounts.count()).toBe(1)
  })
})

describe('cuentas virtuales', () => {
  // IBAN de ejemplo del registro de SWIFT: no es de nadie.
  const IBAN = 'GB82WEST12345698765432'
  const link = {
    provider: 'enablebanking' as const,
    aspsp: { name: 'BBVA', country: 'ES' },
    accountUid: 'u1',
    currency: 'EUR',
    sessionId: 's',
    validUntil: '2027-12-31T00:00:00Z',
  }
  let bank: string
  let fb: Awaited<ReturnType<typeof bankFallbacks>>
  const at = (day: string) => vi.setSystemTime(new Date(`${day}T12:00:00`))
  const fromBank = (id: string, date: string, amount: number, p: Partial<Movement> = {}): Movement => ({
    id,
    date,
    amount,
    kind: amount < 0 ? 'expense' : 'income',
    concept: 'Ana López',
    conceptKey: 'ana lopez',
    categoryId: amount < 0 ? fb.expense : fb.income,
    tags: [],
    source: 'bank',
    createdAt: Date.now(),
    accountId: bank,
    externalId: `eb:${id}`,
    ...p,
  })
  const to = (account = IBAN) => ({ details: { peer: { account } } })
  const overview = async () => accountsOverview(await db.accounts.toArray(), await db.movements.toArray(), '2027-01', 'EUR')
  const balance = async (id: string) => (await overview()).byId.get(id)?.balance
  const nameOf = async (id: string) => {
    const m = (await db.movements.get(id))!
    return [(await db.categories.get(m.categoryId))!.name, m.kind, m.peerAccountId]
  }
  const stored = () => db.movements.orderBy('id').toArray()
  /** Lo que se lleva apartado, como lo dicen las pantallas. */
  const aside = async () => {
    const [accounts, categories, ms] = await Promise.all([db.accounts.toArray(), db.categories.toArray(), stored()])
    return asideOf(fromPocket(ms, pocketOf(accounts, categories)), categories)
  }

  beforeEach(async () => {
    // Solo el reloj: los temporizadores de la base de datos siguen siendo de verdad.
    vi.useFakeTimers({ toFake: ['Date'] })
    at('2027-01-10')
    fb = await bankFallbacks()
    bank = await createAccount({ name: 'Banco', kind: 'bank', bank: { ...link, balance: { amount: 500, date: '2027-01-10' } } })
  })
  afterEach(() => void vi.useRealTimers())

  it('al crearla se asocian los traspasos que ya había y cuentan solo los que lleguen después; se deshace entero', async () => {
    await db.movements.bulkAdd([
      fromBank('antes', '2027-01-05', -300, to()),
      fromBank('compra', '2027-01-06', -12),
      fromBank('ahorro', '2027-01-07', -50, { ...to(), kind: 'transfer', categoryId: fb.transfer }),
    ])
    const before = await db.movements.orderBy('id').toArray()
    const { id, links } = await saveAccount(undefined, { name: 'Hucha Norte', kind: 'other', saving: true, balance: 1000, match: { ibans: [IBAN] } })
    expect(links.map((l) => l.id).sort()).toEqual(['ahorro', 'antes'])
    // Es para ahorrar: lo que mandas allí es ahorro.
    expect(await nameOf('antes')).toEqual(['Ahorro e inversión', 'transfer', id])
    expect(await nameOf('ahorro')).toEqual(['Ahorro e inversión', 'transfer', id])
    expect((await db.movements.get('antes'))!.amount).toBe(-300)
    // Lo de antes ya estaba en los 1.000 €.
    expect(await balance(id)).toBe(1000)
    await applyBankSync(bank, { added: [fromBank('despues', '2027-01-12', -200, to())], linked: [] }, { pairs: [], categoryId: fb.transfer }, {}, [
      { id: 'despues', accountId: id, guess: false },
    ])
    expect(await balance(id)).toBe(1200)
    // Y en el total el dinero está una sola vez.
    expect((await overview()).total).toBe(1700)

    await undoLinks(links)
    await db.movements.delete('despues')
    expect(await db.movements.orderBy('id').toArray()).toEqual(before)
  })

  it('cambiar cómo se reconoce suelta solo lo que se asoció por eso', async () => {
    await db.movements.bulkAdd([fromBank('a', '2027-01-05', -300, to()), fromBank('b', '2027-01-06', -40, { concept: 'Zurba 7', conceptKey: 'zurba 7' })])
    const { id } = await saveAccount(undefined, { name: 'Hucha', kind: 'other', balance: 100, match: { ibans: [IBAN] } })
    expect(await nameOf('a')).toEqual(['Traspasos entre mis cuentas', 'transfer', id])
    // «b» lo dices tú.
    await updateMovement('b', { date: '2027-01-06', amount: -40, concept: 'Zurba 7', categoryId: fb.transfer, accountId: bank, peerAccountId: id })
    const { links } = await saveAccount(id, { name: 'Hucha', kind: 'other', match: { words: ['lo que sea'] } })
    expect(links).toEqual([])
    expect((await db.movements.get('a'))!).not.toHaveProperty('peerAccountId')
    expect((await db.movements.get('b'))!.peerAccountId).toBe(id)
    // El saldo no se ha tocado al no decir nada de él.
    expect(await balance(id)).toBe(100)
  })

  it('lo que sueltas tú no se vuelve a asociar solo', async () => {
    await db.movements.add(fromBank('a', '2027-01-05', -300, to()))
    const { id } = await saveAccount(undefined, { name: 'Hucha', kind: 'other', match: { ibans: [IBAN] } })
    const m = (await db.movements.get('a'))!
    await updateMovement('a', { ...m, peerAccountId: undefined })
    const { links } = await saveAccount(id, { name: 'Hucha', kind: 'other', match: { ibans: [IBAN] } })
    expect(links).toEqual([])
    expect((await db.movements.get('a'))!.peerAccountId).toBe('')
  })

  it('los intereses y la comisión se apuntan solos cuando tocan, una sola vez', async () => {
    const { id } = await saveAccount(undefined, {
      name: 'Hucha',
      kind: 'other',
      balance: 10_000,
      interest: { rate: 3.65, tax: 19, every: 'month', next: '2027-02-01', day: 1 },
      fee: { amount: 2, every: 'month', next: '2027-02-15', day: 15 },
    })
    expect(await settleAccounts()).toEqual([])
    at('2027-02-16')
    expect((await settleAccounts()).map((m) => m.concept)).toEqual(['Intereses de Hucha', 'Comisión de Hucha'])
    expect(await settleAccounts()).toEqual([])
    const [interest, fee] = (await db.movements.where('date').above('2027-01-31').toArray()).sort((a, b) => a.date.localeCompare(b.date))
    // 10.000 € al 3,65 % son 1 € al día: 31 días menos el 19 %.
    expect(interest).toMatchObject({
      date: '2027-02-01',
      amount: 25.11,
      kind: 'income',
      concept: 'Intereses de Hucha',
      accountId: id,
      source: 'manual',
      auto: { gross: 31 },
    })
    expect(fee).toMatchObject({ date: '2027-02-15', amount: -2, kind: 'expense', concept: 'Comisión de Hucha' })
    expect(await balance(id)).toBe(10_023.11)

    // Si los mueves de categoría, los siguientes van con ellos; lo que borras no vuelve.
    const mine = await createCategory({ name: 'Rendimientos del ahorro', kind: 'income' })
    await recategorize([interest.id], mine)
    await deleteMovements([fee.id])
    at('2027-03-02')
    expect(await settleAccounts()).toHaveLength(1)
    const march = (await db.movements.where('date').equals('2027-03-01').toArray())[0]
    expect(march).toMatchObject({ categoryId: mine, kind: 'income', auto: { from: '2027-02-01' } })

    // Un traspaso que llega tarde corrige los del mes, pero no los que hayas corregido tú.
    await updateMovement(interest.id, { ...(await db.movements.get(interest.id))!, amount: 26 })
    expect((await db.movements.get(interest.id))!.auto).toBeUndefined()
    await applyBankSync(bank, { added: [fromBank('tarde', '2027-02-10', -5000, to())], linked: [] }, { pairs: [], categoryId: fb.transfer }, {}, [
      { id: 'tarde', accountId: id, guess: false },
    ])
    await settleAccounts()
    expect((await db.movements.get(interest.id))!.amount).toBe(26)
    expect((await db.movements.get(march.id))!.amount).toBeGreaterThan(march.amount)
  })

  it('decir cuánto hay hoy apunta antes lo que tocaba y se queda con la cifra dicha', async () => {
    const { id } = await saveAccount(undefined, {
      name: 'Hucha',
      kind: 'other',
      balance: 1000,
      interest: { rate: 3.65, tax: 0, every: 'month', next: '2027-02-01', day: 1 },
    })
    at('2027-02-05')
    await setAccountBalance(id, 1010)
    expect(await balance(id)).toBe(1010)
    expect(await db.movements.where('date').equals('2027-02-01').count()).toBe(1)
    expect((await db.accounts.get(id))!.interest!.next).toBe('2027-03-01')
  })

  it('apuntado en la cuenta y traído por el banco es uno solo, llegue antes lo que llegue; se deshace entero', async () => {
    const account = { name: 'Hucha', kind: 'other' as const, saving: true }
    const { id } = await saveAccount(undefined, { ...account, balance: 1000 })
    const savings = await ensureAutoCategory(AUTO_CATEGORIES.savings)
    at('2027-01-15')
    const mine = await addMovement({ date: '2027-01-14', amount: 200, concept: 'Ahorro de enero', categoryId: savings, accountId: id })
    expect([await balance(id), await aside()]).toEqual([1200, { savings: 200, own: 0 }])
    await db.movements.add(fromBank('a', '2027-01-15', -200, to()))
    const before = await stored()

    // Al poner el IBAN, el del banco pasa a ser un traspaso y cada uno cuenta en su cuenta.
    const { links } = await saveAccount(id, { ...account, match: { ibans: [IBAN] } })
    expect(links.map((l) => l.id)).toEqual(['a'])
    expect(await nameOf('a')).toEqual(['Ahorro e inversión', 'transfer', undefined])
    expect([await balance(id), await aside()]).toEqual([1200, { savings: 200, own: 0 }])
    // Volver a mirar no cambia nada más.
    expect((await saveAccount(id, { ...account, match: { ibans: [IBAN] } })).links).toEqual([])
    await undoLinks(links)
    expect(await stored()).toEqual(before)

    // Dicho en la ficha del que trajo el banco, lo mismo.
    const peer = await setPeer(['a'], id)
    expect([await balance(id), await aside()]).toEqual([1200, { savings: 200, own: 0 }])
    await undoPeer(peer)
    expect(await stored()).toEqual(before)
    // Y en el formulario.
    await updateMovement('a', { ...(await db.movements.get('a'))!, categoryId: savings, peerAccountId: id })
    expect(await db.movements.get('a')).toMatchObject({ twinId: mine, amount: -200, accountId: bank })
    expect([await balance(id), await aside()]).toEqual([1200, { savings: 200, own: 0 }])
    // Si borras lo que habías apuntado, el del banco cuenta allí al decirlo.
    await deleteMovements([mine])
    await setPeer(['a'], id)
    expect(await nameOf('a')).toEqual(['Ahorro e inversión', 'transfer', id])
    expect([await balance(id), await aside()]).toEqual([1200, { savings: 200, own: 0 }])
  })

  it('importar los de la cuenta y ponerlos en ella no cuenta dos veces lo que ya llegaba del banco', async () => {
    const { id } = await saveAccount(undefined, { name: 'Monzo', kind: 'other', balance: 100, match: { ibans: [IBAN] } })
    at('2027-01-20')
    await applyBankSync(
      bank,
      { added: [fromBank('antes', '2027-01-08', -40, to()), fromBank('luego', '2027-01-12', -60, to())], linked: [] },
      { pairs: [], categoryId: fb.transfer },
      {},
      ['antes', 'luego'].map((m) => ({ id: m, accountId: id, guess: false })),
    )
    expect(await balance(id)).toBe(160)
    const csv = (m: string, date: string, amount: number) =>
      fromBank(m, date, amount, { concept: 'Zurba', source: 'import', accountId: undefined, externalId: undefined })
    await db.movements.bulkAdd([csv('top0', '2027-01-08', 40), csv('pan0', '2027-01-09', -3), csv('top1', '2027-01-12', 60), csv('pan1', '2027-01-13', -5)])
    const before = await stored()
    const receipt = await assignAccount(id)
    // De los del archivo, solo cambia el saldo el pan de después de decir cuánto había.
    expect(receipt.ids.sort()).toEqual(['pan0', 'pan1', 'top0', 'top1'])
    expect(await balance(id)).toBe(155)
    for (const m of ['antes', 'luego', 'top0', 'top1']) expect(await nameOf(m), m).toEqual(['Traspasos entre mis cuentas', 'transfer', undefined])
    expect(await aside()).toEqual({ savings: 0, own: 0 })
    await undoAssign(receipt)
    expect(await balance(id)).toBe(160)
    expect(await stored()).toEqual(before)
  })

  it('al sincronizar: se completan los datos, y una sospecha cede ante el otro lado de verdad', async () => {
    const { id } = await saveAccount(undefined, { name: 'Hucha', kind: 'other', balance: 0, match: { words: ['ana lopez'] } })
    await db.movements.bulkAdd([
      fromBank('sale', '2027-01-11', -70, { kind: 'transfer', categoryId: fb.transfer, peerAccountId: id, peerGuess: true }),
      fromBank('viejo', '2027-01-11', -5, { externalId: 'eb:viejo' }),
    ])
    expect(await balance(id)).toBe(70)
    await applyBankSync(
      bank,
      {
        added: [fromBank('entra', '2027-01-11', 70, { accountId: 'otro' })],
        linked: [],
        updated: [{ id: 'viejo', patch: { externalId: 'eb:nuevo', details: { mcc: '5812' } } }],
      },
      { pairs: [['sale', 'entra']], categoryId: fb.transfer },
      { detailed: true, pending: [{ date: '2027-01-12', amount: -3, concept: 'Trinco' }] },
    )
    expect(await db.movements.get('viejo')).toMatchObject({ externalId: 'eb:nuevo', details: { mcc: '5812' } })
    expect((await db.movements.get('sale'))!).not.toHaveProperty('peerAccountId')
    expect((await db.movements.get('entra'))!.kind).toBe('transfer')
    expect(await balance(id)).toBe(0)
    expect((await db.accounts.get(bank))!.bank).toMatchObject({ detailed: true, pending: [{ concept: 'Trinco' }] })
  })

  it('quitar el banco no cambia lo que hay en la cuenta virtual, y quitar la virtual suelta sus traspasos', async () => {
    const { id } = await saveAccount(undefined, { name: 'Hucha', kind: 'other', balance: 100, match: { ibans: [IBAN] } })
    const sync = (...ms: Movement[]) =>
      applyBankSync(
        bank,
        { added: ms, linked: [] },
        { pairs: [], categoryId: fb.transfer },
        {},
        ms.map((m) => ({ id: m.id, accountId: id, guess: false })),
      )
    await sync(fromBank('a', '2027-01-12', -30, to()), fromBank('antes', '2027-01-02', -500, to()))
    expect(await balance(id)).toBe(130)
    // Sin borrar sus movimientos: se quedan sin cuenta, pero siguen yendo a la hucha.
    await deleteAccount(bank)
    expect(await balance(id)).toBe(130)
    expect(await db.movements.get('a')).toMatchObject({ peerAccountId: id, externalId: 'eb:a' })
    // Borrándolos: lo que entró en la hucha pasa a estar apuntado en ella.
    await db.movements.toCollection().modify({ accountId: bank })
    bank = await createAccount({ name: 'Banco', kind: 'bank', bank: link })
    await db.movements.toCollection().modify({ accountId: bank })
    await deleteAccount(bank, true)
    expect(await balance(id)).toBe(130)
    expect(await db.movements.get('a')).toMatchObject({ accountId: id, amount: 30, source: 'manual', kind: 'transfer' })
    expect(await db.movements.get('a')).not.toHaveProperty('externalId')
    expect(await db.movements.get('antes')).toBeUndefined()

    bank = await createAccount({ name: 'Banco', kind: 'bank', bank: link })
    await sync(fromBank('b', '2027-01-12', -30, to()))
    await deleteAccount(id)
    expect(await nameOf('b')).toEqual(['Traspasos entre mis cuentas', 'transfer', undefined])
  })

  it('pasarla a ahorro, o que deje de serlo, cambia sus traspasos con ella sin mover su saldo', async () => {
    const account = { name: 'Monzo', kind: 'other' as const, match: { ibans: [IBAN] } }
    const { id } = await saveAccount(undefined, { ...account, balance: 500 })
    const trip = await createCategory({ name: 'Hucha del viaje', kind: 'transfer' })
    await db.movements.bulkAdd([
      fromBank('banco', '2027-01-12', -200, { ...to(), kind: 'transfer', categoryId: fb.transfer, peerAccountId: id }),
      fromBank('viaje', '2027-01-12', -10, { ...to(), kind: 'transfer', categoryId: trip, peerAccountId: id }),
      fromBank('compra', '2027-01-12', -7, { accountId: id, source: 'manual' }),
    ])
    // A mano, desde una que no está aquí y con fecha de antes de decir el saldo.
    const byHand = await addMovement({ date: '2027-01-05', amount: 100, concept: 'Traspaso a Monzo', categoryId: fb.transfer, accountId: id })
    expect([await balance(id), await aside()]).toEqual([803, { savings: 10, own: -100 }])
    const before = await stored()

    await saveAccount(id, { ...account, saving: true })
    // Lo que entra en la hucha se aparta.
    expect([await balance(id), await aside()]).toEqual([803, { savings: 310, own: 0 }])
    expect(await nameOf('banco')).toEqual(['Ahorro e inversión', 'transfer', id])
    expect(await nameOf('viaje')).toEqual(['Hucha del viaje', 'transfer', id])
    expect(await nameOf(byHand)).toEqual(['Ahorro e inversión', 'transfer', undefined])
    const sides = (ms: Movement[]) => ms.map((m) => ({ ...m, categoryId: '' }))
    expect(sides(await stored())).toEqual(sides(before))

    await saveAccount(id, { ...account, saving: undefined })
    expect([await balance(id), await aside()]).toEqual([803, { savings: 10, own: -100 }])
    expect(await stored()).toEqual(before)
  })

  it('quitar una de ahorro no cambia lo que llevas apartado ni el saldo de las demás; con sus movimientos, se va lo que era solo suyo', async () => {
    const { id } = await saveAccount(undefined, { name: 'Hucha', kind: 'other', saving: true, balance: 0 })
    const { id: monzo } = await saveAccount(undefined, { name: 'Monzo', kind: 'other', balance: 10 })
    const savings = await ensureAutoCategory(AUTO_CATEGORIES.savings)
    at('2027-01-15')
    const base = { date: '2027-01-12', concept: 'Ahorro', categoryId: savings }
    const own = await addMovement({ ...base, amount: 50, accountId: id })
    const paired = await addMovement({ ...base, amount: 7, accountId: id })
    const back = await addMovement({ ...base, amount: -20, accountId: id, peerAccountId: monzo })
    const gift = await addMovement({ date: '2027-01-12', amount: 4, concept: 'Regalo', categoryId: fb.income, accountId: id })
    await db.movements.bulkAdd([
      fromBank('a', '2027-01-12', -30, { kind: 'transfer', categoryId: savings, peerAccountId: id }),
      fromBank('b', '2027-01-13', -7, { kind: 'transfer', categoryId: savings }),
    ])
    const was = { hucha: 50 + 7 - 20 + 4 + 30, monzo: 30, aside: { savings: 50 - 20 + 30 + 7, own: 0 } }
    const now = async () => ({ monzo: await balance(monzo), aside: await aside() })
    expect({ hucha: await balance(id), ...(await now()) }).toEqual(was)
    const copy = { accounts: await db.accounts.toArray(), movements: await stored() }

    await deleteAccount(id)
    expect(await now()).toEqual({ monzo: 30, aside: was.aside })
    expect(await db.movements.get(own)).toMatchObject({ amount: -50, categoryId: savings })
    expect(await db.movements.get(own)).not.toHaveProperty('accountId')
    expect(await db.movements.get(back)).toMatchObject({ amount: 20, accountId: monzo })
    expect(await db.movements.get(gift)).toMatchObject({ amount: 4, kind: 'income' })
    // El mismo traspaso, visto desde la que ya no está: queda el del banco.
    expect(await db.movements.get(paired)).toBeUndefined()

    await db.accounts.bulkPut(copy.accounts)
    await db.movements.bulkPut(copy.movements)
    await deleteAccount(id, true)
    expect(await db.movements.bulkGet([own, gift, paired])).toEqual([undefined, undefined, undefined])
    // Lo que fue a Monzo sigue en Monzo, y lo del banco, en el banco.
    expect(await db.movements.get(back)).toMatchObject({ amount: 20, accountId: monzo })
    expect(await balance(monzo)).toBe(30)
    expect(await nameOf('a')).toEqual(['Ahorro e inversión', 'transfer', undefined])
  })

  it('decir a mano a qué cuenta va uno enseña a reconocer los demás; se deshace entero', async () => {
    await db.movements.bulkAdd([
      fromBank('a', '2027-01-05', -300, to()),
      fromBank('b', '2027-01-06', -40, to()),
      fromBank('c', '2027-01-07', -7, { concept: 'Zurba 7', conceptKey: 'zurba 7' }),
      fromBank('d', '2027-01-08', -8, { concept: 'Zurba 8', conceptKey: 'zurba 8' }),
    ])
    const before = await db.movements.orderBy('id').toArray()
    const { id } = await saveAccount(undefined, { name: 'Hucha', kind: 'other', saving: true, balance: 10 })
    const byIban = await setPeer(['a'], id, { iban: IBAN })
    expect(byIban.links.map((l) => l.id)).toEqual(['a', 'b'])
    expect(await nameOf('b')).toEqual(['Ahorro e inversión', 'transfer', id])
    expect((await db.accounts.get(id))!.match).toEqual({ ibans: [IBAN], words: [] })
    // Sin decir con qué reconocerla, solo ese.
    expect((await setPeer(['c'], id)).links.map((l) => l.id)).toEqual(['c'])
    expect(await nameOf('d')).toEqual(['Sin clasificar', 'expense', undefined])
    const byWords = await setPeer(['c'], id, { words: 'zurba' })
    // «c» ya lo estaba.
    expect(byWords.links.map((l) => l.id)).toEqual(['d'])
    expect((await db.movements.get('c'))!).not.toHaveProperty('peerGuess')
    expect((await db.movements.get('d'))!.peerGuess).toBe(true)

    // Soltar uno es para siempre, aunque la cuenta siga reconociendo su IBAN.
    await clearPeer('b')
    expect((await saveAccount(id, { name: 'Hucha', kind: 'other', match: { ibans: [IBAN], words: ['zurba'] } })).links).toEqual([])
    // Y los que no dicen nada con que reconocerlos se pueden decir de golpe al guardar la cuenta.
    expect((await saveAccount(id, { name: 'Hucha', kind: 'other', match: { ibans: [IBAN], words: ['zurba'] }, mine: ['b'] })).links.map((l) => l.id)).toEqual([
      'b',
    ])
    await undoPeer(byWords)
    await undoPeer(byIban)
    await restoreMovements(before.filter((m) => m.id === 'b' || m.id === 'c'))
    expect((await db.accounts.get(id))!.match).toBeUndefined()
    expect(await db.movements.orderBy('id').toArray()).toEqual(before)
  })

  it('un movimiento visto desde la otra cuenta se guarda como estaba', async () => {
    const m = fromBank('a', '2027-01-12', -30, { kind: 'transfer', categoryId: fb.transfer, peerAccountId: 'hucha' })
    expect(toStored(mirror(m))).toEqual(m)
    await restoreMovements([mirror(m)])
    expect(await db.movements.get('a')).toEqual(m)
  })

  it('cambiar el concepto de uno del banco no convierte su texto en una nota tuya', async () => {
    const cat = await createCategory({ name: 'Trinco', kind: 'expense' })
    await db.movements.bulkAdd([
      fromBank('a', '2027-01-12', -30, { concept: 'Trinco', conceptKey: 'trinco', notes: 'COMPRA TARJ. 5402XXXXXXXX1234 TRINCO' }),
      fromBank('b', '2027-01-12', -30),
    ])
    await updateMovement('a', {
      date: '2027-01-12',
      amount: 30,
      concept: 'Cena con Eva',
      categoryId: cat,
      notes: 'COMPRA TARJ. 5402XXXXXXXX1234 TRINCO',
      accountId: bank,
    })
    expect(await db.movements.get('a')).toMatchObject({ concept: 'Cena con Eva', bankText: 'COMPRA TARJ. 5402XXXXXXXX1234 TRINCO', amount: -30 })
    expect((await db.movements.get('a'))!.notes).toBeUndefined()
    await updateMovement('b', { date: '2027-01-12', amount: 30, concept: 'Regalo', categoryId: cat, notes: 'De parte de todos', accountId: bank })
    expect(await db.movements.get('b')).toMatchObject({ concept: 'Regalo', notes: 'De parte de todos', bankText: 'Ana López' })
  })

  it('todo va en la copia', async () => {
    const { id } = await saveAccount(undefined, {
      name: 'Hucha',
      kind: 'other',
      balance: 100,
      saving: true,
      match: { ibans: [IBAN] },
      interest: { rate: 2, tax: 19, every: 'month', next: '2027-02-01', day: 1 },
    })
    await db.movements.add(fromBank('a', '2027-01-12', -30, { ...to(), kind: 'transfer', categoryId: fb.transfer, peerAccountId: id }))
    const all = async () => [await db.accounts.orderBy('id').toArray(), await db.movements.orderBy('id').toArray()]
    const before = await all()
    const copy = JSON.parse(JSON.stringify(await exportBackup())) as unknown
    await resetAll()
    await restoreBackup(validateBackup(copy))
    expect(await all()).toEqual(before)
    expect(await balance(id)).toBe(130)
  })
})
