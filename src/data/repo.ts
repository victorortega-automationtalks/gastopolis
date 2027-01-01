import { nextColor, spreadColors } from '../lib/color'
import { newId } from '../lib/id'
import { normalizeKey } from '../lib/text'
import { accountPhrase, afterBalance, isSaving, mirror, movedIn, natural, peerOf, withBalanceDate } from '../model/accounts'
import { bankTextOf, displayName, noteFields } from '../model/concept'
import { amountAs, isFromBank, signFor } from '../model/aggregate'
import { AUTO_CATEGORIES, findCategory, returnCategoryIds, type AutoCategory } from '../model/autocat'
import { goalsAfterMerge, mergedBudget, parentsAfterMerge, rulesAfterSplit } from '../model/categoryOps'
import { sameAccount } from '../model/iban'
import type { Lever } from '../model/lab'
import { isoOf, shiftDays, today } from '../model/period'
import { isRefundCategory, REFUND_CATEGORY } from '../model/refunds'
import type { ReviewPlan } from '../model/review'
import { DEFAULT_SETTINGS, guessIcon } from '../model/defaults'
import { previewRules } from '../model/rules'
import { otherSide, TRANSFER_DAYS } from '../model/transfers'
import { findLinks, lostLinks, transferCategory, withTwins, type Link } from '../model/virtual'
import { settle, type Posting } from '../model/yield'
import type { SyncPlan } from '../bank/sync'
import type {
  Account,
  Backup,
  BankLink,
  BankSecret,
  Category,
  ClassifiedEntry,
  Goal,
  GoalContribution,
  Kind,
  LeakStatus,
  Movement,
  Rule,
  Scenario,
  Settings,
} from '../model/types'
import { categoryIdentity, type ImportPlan } from '../import/plan'
import { db } from './db'

/** Ajustes guardados, con los valores por defecto de los campos que se han ido añadiendo. */
export async function getSettings(): Promise<Settings> {
  return { ...DEFAULT_SETTINGS, ...(await db.settings.get('settings')) }
}

export async function saveSettings(patch: Partial<Omit<Settings, 'id'>>): Promise<void> {
  const current = await getSettings()
  await db.settings.put({ ...current, ...patch, id: 'settings' })
}

// ── Importación ────────────────────────────────────────────────────────────

export interface ImportResult {
  batchId: string
  movements: number
  categories: number
}

export async function applyImport(plan: ImportPlan): Promise<ImportResult> {
  return db.transaction('rw', db.categories, db.movements, db.batches, async () => {
    const existing = await db.categories.toArray()
    const byIdentity = new Map(existing.map((c) => [categoryIdentity(c.kind, c.name), c]))
    let order = existing.reduce((max, c) => Math.max(max, c.order), -1) + 1
    const created: Category[] = []
    const sourceToCategory = new Map<string, Category>()

    for (const pc of plan.categories) {
      if (pc.count === 0) continue
      const identity = categoryIdentity(pc.kind, pc.name)
      let cat = byIdentity.get(identity)
      if (!cat) {
        cat = {
          id: newId(),
          name: pc.name,
          kind: pc.kind,
          parentId: null,
          color: nextColor([...existing, ...created].filter((c) => c.kind === pc.kind).map((c) => c.color)),
          icon: guessIcon(pc.name, pc.kind),
          order: order++,
        }
        byIdentity.set(identity, cat)
        created.push(cat)
      }
      sourceToCategory.set(pc.sourceKey, cat)
    }

    const batchId = newId()
    const now = Date.now()
    const movements: Movement[] = []
    const byId = new Map(existing.map((c) => [c.id, c]))
    // Donde queda lo que te devuelven, lo que entra sigue entrando: resta del gasto.
    const returns = returnCategoryIds(existing)
    for (const r of plan.rows) {
      if (r.duplicate) continue
      const cat = (r.ruleCategoryId && byId.get(r.ruleCategoryId)) || sourceToCategory.get(r.categorySourceKey)
      if (!cat) continue
      movements.push({
        id: newId(),
        date: r.date,
        amount: cat.kind === r.sourceKind || (r.amount > 0 && returns.has(cat.id)) ? r.amount : signFor(cat.kind, r.amount),
        kind: cat.kind,
        concept: r.concept,
        conceptKey: r.conceptKey,
        categoryId: cat.id,
        tags: [],
        notes: r.notes,
        source: 'import',
        importBatchId: batchId,
        createdAt: now,
      })
    }

    await db.categories.bulkAdd(created)
    await db.movements.bulkAdd(movements)
    await db.batches.add({ id: batchId, fileName: plan.fileName, importedAt: now, count: movements.length })
    return { batchId, movements: movements.length, categories: created.length }
  })
}

export async function undoImport(batchId: string): Promise<number> {
  return db.transaction('rw', db.movements, db.batches, async () => {
    const n = await db.movements.where('importBatchId').equals(batchId).delete()
    await db.batches.delete(batchId)
    return n
  })
}

// ── Movimientos ────────────────────────────────────────────────────────────

export interface MovementInput {
  date: string
  /** Sin signo (lo pone la categoría), salvo en transferencias. */
  amount: number
  /** Dinero que vuelve: un gasto que te han devuelto o un ingreso que has devuelto tú. Resta en su categoría. */
  back?: boolean
  concept: string
  categoryId: string
  notes?: string
  tags?: string[]
  /** Cuenta (efectivo, banco…). Sin ella, el movimiento no es de ninguna. */
  accountId?: string
  /** En un traspaso, la otra cuenta tuya, si no trae sus movimientos: cuenta también en ella. */
  peerAccountId?: string
}

const typedAmount = (kind: Kind, { amount, back }: MovementInput) => (back && kind !== 'transfer' ? -signFor(kind, amount) : signFor(kind, amount))
const typedPeer = (kind: Kind, { accountId, peerAccountId }: MovementInput, prev?: Movement) =>
  // Quitarle la que tenía es decir que no era esa: queda apuntado para no volver a ponérsela.
  (kind === 'transfer' && peerAccountId !== accountId && peerAccountId) || (prev?.peerAccountId === undefined ? undefined : '')

/** El otro lado de un traspaso, si ya está apuntado en esa cuenta. */
async function twinIn(accountId: string, m: Movement): Promise<string | undefined> {
  const near = await db.movements.where('date').between(shiftDays(m.date, TRANSFER_DAYS), shiftDays(m.date, -TRANSFER_DAYS), true, true).toArray()
  return withTwins([{ id: m.id, accountId, guess: false }], [m, ...near.filter((x) => x.id !== m.id)])[0].twin
}

export async function addMovement(input: MovementInput): Promise<string> {
  const cat = await db.categories.get(input.categoryId)
  if (!cat) throw new Error('Categoría inexistente')
  const id = newId()
  await db.movements.add({
    id,
    date: input.date,
    amount: typedAmount(cat.kind, input),
    kind: cat.kind,
    concept: input.concept.trim(),
    conceptKey: normalizeKey(input.concept),
    categoryId: cat.id,
    tags: input.tags ?? [],
    notes: input.notes?.trim() || undefined,
    source: 'manual',
    createdAt: Date.now(),
    accountId: input.accountId || undefined,
    peerAccountId: typedPeer(cat.kind, input),
  })
  return id
}

export async function updateMovement(id: string, input: MovementInput): Promise<void> {
  return db.transaction('rw', db.movements, db.categories, () => update(id, input))
}

async function update(id: string, input: MovementInput): Promise<void> {
  const [cat, prev] = await Promise.all([db.categories.get(input.categoryId), db.movements.get(id)])
  if (!cat) throw new Error('Categoría inexistente')
  // Del banco, el sentido no se discute: lo que entró sigue entrando, sea cual sea la categoría.
  const amount = prev && isFromBank(prev) ? Math.sign(prev.amount) * Math.abs(input.amount) : typedAmount(cat.kind, input)
  const concept = input.concept.trim()
  const note = input.notes?.trim()
  // Lo que ponía el banco no se pierde al cambiarle el concepto.
  const said = prev && (bankTextOf(prev) ?? (isFromBank(prev) && prev.concept !== concept ? prev.concept : undefined))
  const peer = typedPeer(cat.kind, input, prev)
  // Del banco a una cuenta en la que ya está apuntado: cada uno cuenta en la suya.
  const twinId = peer && prev && isFromBank(prev) && peer !== prev.peerAccountId ? await twinIn(peer, { ...prev, date: input.date, amount }) : undefined
  await db.movements.update(id, {
    date: input.date,
    amount,
    kind: cat.kind,
    concept,
    conceptKey: normalizeKey(concept),
    categoryId: cat.id,
    ...noteFields(concept, note === said ? undefined : note, said),
    tags: input.tags ?? [],
    accountId: input.accountId || undefined,
    peerAccountId: twinId ? undefined : peer,
    peerGuess: peer && peer === prev?.peerAccountId ? prev.peerGuess : undefined,
    twinId: twinId ?? (peer ? undefined : prev?.twinId),
    // Lo calculado que corriges deja de ser un cálculo: ya no se vuelve a tocar.
    auto: prev && prev.amount === amount && prev.date === input.date ? prev.auto : undefined,
  })
}

/**
 * Cambia la categoría de varios movimientos. Si cambia el tipo, lo apuntado a mano o importado ajusta su signo (el banco
 * nunca se equivoca de sentido); con `keepSign`, nada: lo que entró en una categoría de gasto resta. Devuelve la categoría.
 */
export async function recategorize(ids: string[], categoryId: string, { keepSign = false } = {}): Promise<Category> {
  return db.transaction('rw', db.movements, db.categories, async () => {
    const cat = await db.categories.get(categoryId)
    if (!cat) throw new Error('Categoría inexistente')
    const ms = await db.movements.bulkGet(ids)
    await db.movements.bulkPut(
      ms.filter((m): m is Movement => !!m).map((m) => ({ ...m, categoryId, kind: cat.kind, amount: keepSign ? m.amount : amountAs(cat.kind, m) })),
    )
    return cat
  })
}

export async function deleteMovements(ids: string[]): Promise<void> {
  await db.movements.bulkDelete(ids)
}

/**
 * Lo que se guarda de un movimiento: nunca la fecha contable de la nómina inteligente, siempre la real; y un traspaso, visto
 * desde la cuenta en la que está.
 */
export function toStored(seen: Movement): Movement {
  const { realDate, ...m } = { ...natural(seen) }
  delete m.mirrored
  delete m.still
  return realDate ? { ...m, date: realDate } : m
}

/** Vuelve a poner movimientos borrados (deshacer). */
export async function restoreMovements(ms: Movement[]): Promise<void> {
  await db.movements.bulkPut(ms.map(toStored))
}

const STARTER: [string, Kind][] = [
  ['Supermercado', 'expense'],
  ['Restaurantes', 'expense'],
  ['Hogar', 'expense'],
  ['Transporte', 'expense'],
  ['Ropa', 'expense'],
  ['Ocio', 'expense'],
  ['Salud', 'expense'],
  ['Suscripciones', 'expense'],
  ['Otros', 'expense'],
  ['Nómina', 'income'],
  ['Otros ingresos', 'income'],
  ['Ahorro', 'transfer'],
]

/** Categorías básicas para quien empieza sin Excel. No duplica las que ya existan. */
export async function createStarterCategories(): Promise<number> {
  const existing = new Set((await db.categories.toArray()).map((c) => categoryIdentity(c.kind, c.name)))
  let n = 0
  for (const [name, kind] of STARTER) {
    if (existing.has(categoryIdentity(kind, name))) continue
    await createCategory({ name, kind })
    n++
  }
  return n
}

// ── Categorías ─────────────────────────────────────────────────────────────

export async function createCategory(input: { name: string; kind: Kind; parentId?: string | null; color?: string; icon?: string }): Promise<string> {
  const all = await db.categories.toArray()
  const id = newId()
  await db.categories.add({
    id,
    name: input.name.trim(),
    kind: input.kind,
    parentId: input.parentId ?? null,
    color: input.color ?? nextColor(all.filter((c) => c.kind === input.kind).map((c) => c.color)),
    icon: input.icon ?? guessIcon(input.name, input.kind),
    order: all.reduce((max, c) => Math.max(max, c.order), -1) + 1,
  })
  return id
}

/** Una sola vez por base de datos (y al restaurar una copia antigua): separa los colores que se repetían entre categorías. */
export async function refreshCategoryColors(): Promise<void> {
  await db.transaction('rw', db.categories, db.settings, async () => {
    if ((await getSettings()).colorsSpread) return
    for (const { id, color } of spreadColors(await db.categories.toArray())) await db.categories.update(id, { color })
    await saveSettings({ colorsSpread: true })
  })
}

/** Pone (o quita, con undefined) el presupuesto mensual de varias categorías a la vez. */
export async function setBudgets(budgets: { id: string; budget: number | undefined }[]): Promise<void> {
  await db.transaction('rw', db.categories, async () => {
    for (const b of budgets) await db.categories.update(b.id, { budgetMonthly: b.budget })
  })
}

export async function updateCategory(
  id: string,
  patch: Partial<Pick<Category, 'name' | 'color' | 'icon' | 'budgetMonthly' | 'parentId' | 'order'>>,
): Promise<void> {
  if (patch.parentId) {
    // Evita ciclos: el nuevo padre no puede ser la propia categoría ni una descendiente.
    const all = await db.categories.toArray()
    const byId = new Map(all.map((c) => [c.id, c]))
    for (let p: string | null = patch.parentId; p; p = byId.get(p)?.parentId ?? null) if (p === id) throw new Error('Esa jerarquía crearía un ciclo')
    if (byId.get(patch.parentId)?.kind !== byId.get(id)?.kind) throw new Error('El padre debe ser del mismo tipo')
  }
  await db.categories.update(id, patch)
}

/**
 * Cambia el tipo de una categoría y de todos sus movimientos (con `keepSign`, sin tocar ningún importe). Se desengancha de
 * padre e hijos de otro tipo.
 */
export async function setCategoryKind(id: string, kind: Kind, { keepSign = false } = {}): Promise<void> {
  await db.transaction('rw', db.categories, db.movements, async () => {
    const cat = await db.categories.get(id)
    if (!cat || cat.kind === kind) return
    await turnCategory(id, kind)
    const ms = await db.movements.where('categoryId').equals(id).toArray()
    await db.movements.bulkPut(ms.map((m) => ({ ...m, kind, amount: keepSign ? m.amount : amountAs(kind, m) })))
  })
}

/** Solo la categoría: su tipo, y se desengancha de padre e hijos (los movimientos, aparte). */
async function turnCategory(id: string, kind: Kind) {
  await db.categories.update(id, { kind, parentId: null })
  await db.categories.where('parentId').equals(id).modify({ parentId: null })
}

const CATEGORY_TABLES = [db.categories, db.movements, db.rules, db.goals, db.scenarios, db.classified]

/** Cómo estaba todo antes de fusionar o dividir, para poder deshacerlo. */
export interface CategoryChange {
  /** Dónde están ahora los movimientos que han cambiado de categoría… */
  to: string
  /** … y dónde estaban. */
  moved: { id: string; categoryId: string; kind: Kind }[]
  categories: Category[]
  rules: Rule[]
  goals: Goal[]
  scenarios: Scenario[]
  classified: ClassifiedEntry[]
  /** La categoría que se ha creado al dividir. */
  created?: string
}

/** Lo que apuntaba a unas categorías que desaparecen (reglas, objetivos, escenarios, historial) pasa a `into`. Devuelve lo que había. */
async function moveReferences(gone: Set<string>, into: Category): Promise<Pick<CategoryChange, 'rules' | 'goals' | 'scenarios' | 'classified'>> {
  const rules = (await db.rules.toArray()).filter((r) => r.set.categoryId && gone.has(r.set.categoryId))
  await db.rules.bulkPut(rules.map((r) => ({ ...r, set: { ...r.set, categoryId: into.id } })))

  const allGoals = await db.goals.toArray()
  const nextGoals = goalsAfterMerge(allGoals, gone, into.kind === 'transfer' ? into.id : null)
  await db.goals.bulkPut(nextGoals)
  const goals = allGoals.filter((g) => nextGoals.some((n) => n.id === g.id))

  const uses = (l: Lever) => (l.type === 'cut' || l.type === 'cap') && gone.has(l.categoryId)
  const scenarios = (await db.scenarios.toArray()).filter((s) => s.levers.some(uses))
  await db.scenarios.bulkPut(
    scenarios.map((s) => ({
      ...s,
      // Solo se recorta en gastos: si pasa a otro tipo, la palanca ya no tiene sentido.
      levers: into.kind === 'expense' ? s.levers.map((l) => (uses(l) ? ({ ...l, categoryId: into.id } as Lever) : l)) : s.levers.filter((l) => !uses(l)),
    })),
  )

  const classified = (await db.classified.toArray()).filter((e) => gone.has(e.categoryId) || e.items.some((x) => gone.has(x.categoryId)))
  // Un cambio de tipo de una categoría que ya no está no se puede deshacer: no va con ninguna otra.
  const [turned, moved] = [classified.filter((e) => e.turned), classified.filter((e) => !e.turned)]
  await db.classified.bulkDelete(turned.map((e) => e.id))
  await db.classified.bulkPut(
    moved.map((e) => ({
      ...e,
      ...(gone.has(e.categoryId) ? { categoryId: into.id, categoryName: into.name } : {}),
      items: e.items.map((x) => (gone.has(x.categoryId) ? { ...x, categoryId: into.id, kind: into.kind } : x)),
    })),
  )
  return { rules, goals, scenarios, classified }
}

/**
 * Junta varias categorías del mismo tipo en `into`, con todos sus movimientos, reglas y subcategorías. `patch` permite
 * cambiarle el nombre de paso. Devuelve lo necesario para `undoCategoryChange`.
 */
export async function mergeCategories(from: string[], into: string, patch: { name?: string } = {}): Promise<CategoryChange> {
  return db.transaction('rw', CATEGORY_TABLES, async () => {
    const all = await db.categories.toArray()
    const keep = all.find((c) => c.id === into)
    const gone = new Set(from.filter((id) => id !== into))
    const out = all.filter((c) => gone.has(c.id))
    if (!keep || !out.length || out.length !== gone.size) throw new Error('Elige al menos dos categorías')
    if (out.some((c) => c.kind !== keep.kind)) throw new Error('Solo se pueden fusionar categorías del mismo tipo')

    const parents = parentsAfterMerge(all, gone, into)
    const next: Category = { ...keep, name: patch.name?.trim() || keep.name, budgetMonthly: mergedBudget(keep, out) }
    if (parents.has(into)) next.parentId = parents.get(into)!
    const ms = await db.movements
      .where('categoryId')
      .anyOf([...gone])
      .toArray()
    await db.movements.bulkPut(ms.map((m) => ({ ...m, categoryId: into })))
    const refs = await moveReferences(gone, next)
    await db.categories.bulkDelete([...gone])
    await db.categories.bulkPut([next, ...all.filter((c) => c.id !== into && parents.has(c.id)).map((c) => ({ ...c, parentId: parents.get(c.id)! }))])
    return {
      to: into,
      moved: ms.map((m) => ({ id: m.id, categoryId: m.categoryId, kind: m.kind })),
      categories: all.filter((c) => c.id === into || gone.has(c.id) || parents.has(c.id)),
      ...refs,
    }
  })
}

/**
 * Saca unos movimientos de una categoría a otra nueva, que queda justo detrás. Se llevan las reglas que solo eran suyas;
 * si la categoría alimentaba un objetivo, las dos lo siguen haciendo (la cifra del objetivo no cambia).
 */
export async function splitCategory(id: string, movementIds: string[], name: string): Promise<CategoryChange> {
  return db.transaction('rw', CATEGORY_TABLES, async () => {
    const all = await db.categories.toArray()
    const cat = all.find((c) => c.id === id)
    if (!cat) throw new Error('Categoría inexistente')
    if (!name.trim()) throw new Error('Falta el nombre de la nueva')
    if (all.some((c) => categoryIdentity(c.kind, c.name) === categoryIdentity(cat.kind, name))) throw new Error(`Ya tienes una categoría «${name.trim()}»`)
    const wanted = new Set(movementIds)
    const own = await db.movements.where('categoryId').equals(id).toArray()
    const moved = own.filter((m) => wanted.has(m.id))
    if (!moved.length) throw new Error('Elige qué movimientos pasan a la nueva')

    const created = await createCategory({ name, kind: cat.kind, parentId: cat.parentId })
    const after = Math.min(...all.map((c) => c.order).filter((o) => o > cat.order))
    if (Number.isFinite(after)) await db.categories.update(created, { order: (cat.order + after) / 2 })
    await db.movements.bulkPut(moved.map((m) => ({ ...m, categoryId: created })))

    const rules = rulesAfterSplit(
      await db.rules.toArray(),
      id,
      moved,
      own.filter((m) => !wanted.has(m.id)),
    )
    await db.rules.bulkPut(rules.map((r) => ({ ...r, set: { ...r.set, categoryId: created } })))
    const goals = (await db.goals.toArray()).filter((g) => g.linkedCategoryIds.includes(id))
    await db.goals.bulkPut(goals.map((g) => ({ ...g, linkedCategoryIds: [...g.linkedCategoryIds, created] })))
    return {
      to: created,
      created,
      moved: moved.map((m) => ({ id: m.id, categoryId: id, kind: m.kind })),
      categories: [],
      rules,
      goals,
      scenarios: [],
      classified: [],
    }
  })
}

/** Lo que sale no puede ser un ingreso; lo que entra sí puede ir a un gasto: es dinero devuelto, y resta. */
export const canMoveTo = (kind: Kind, amount: number) => kind !== 'income' || amount >= 0

/**
 * Pasa unos movimientos de una categoría a otra que ya existe, con las reglas que solo eran suyas. Ningún importe cambia
 * de signo: lo que entró, en una categoría de gasto, resta.
 */
export async function moveToCategory(id: string, movementIds: string[], to: string): Promise<CategoryChange> {
  return db.transaction('rw', CATEGORY_TABLES, async () => {
    const target = await db.categories.get(to)
    if (!target || to === id) throw new Error('Elige a qué categoría pasan')
    const wanted = new Set(movementIds)
    const own = await db.movements.where('categoryId').equals(id).toArray()
    const moved = own.filter((m) => wanted.has(m.id))
    if (!moved.length) throw new Error('Elige qué movimientos pasan')
    if (moved.some((m) => !canMoveTo(target.kind, m.amount))) throw new Error('Esos movimientos no encajan con el tipo de esa categoría')
    await db.movements.bulkPut(moved.map((m) => ({ ...m, categoryId: to, kind: target.kind })))
    const rules = rulesAfterSplit(
      await db.rules.toArray(),
      id,
      moved,
      own.filter((m) => !wanted.has(m.id)),
    )
    await db.rules.bulkPut(rules.map((r) => ({ ...r, set: { ...r.set, categoryId: to } })))
    return { to, moved: moved.map((m) => ({ id: m.id, categoryId: id, kind: m.kind })), categories: [], rules, goals: [], scenarios: [], classified: [] }
  })
}

/** Deshace una fusión, una división o un cambio de categoría. Los movimientos que se hayan cambiado después a otra categoría se quedan donde están. */
export async function undoCategoryChange(c: CategoryChange): Promise<void> {
  await db.transaction('rw', CATEGORY_TABLES, async () => {
    const was = new Map(c.moved.map((m) => [m.id, { categoryId: m.categoryId, kind: m.kind }]))
    const ms = (await db.movements.bulkGet([...was.keys()])).filter((m): m is Movement => !!m && m.categoryId === c.to)
    await db.categories.bulkPut(c.categories)
    await db.movements.bulkPut(ms.map((m) => ({ ...m, ...was.get(m.id)! })))
    await db.rules.bulkPut(c.rules)
    await db.goals.bulkPut(c.goals)
    await db.scenarios.bulkPut(c.scenarios)
    await db.classified.bulkPut(c.classified)
    if (c.created && !(await db.movements.where('categoryId').equals(c.created).count())) await db.categories.delete(c.created)
  })
}

/** Borra una categoría pasando a otra sus movimientos (con su signo) y sus reglas. Las hijas suben un nivel. */
export async function deleteCategory(id: string, reassignTo: string | null): Promise<void> {
  await db.transaction('rw', CATEGORY_TABLES, async () => {
    const cat = await db.categories.get(id)
    if (!cat) return
    const count = await db.movements.where('categoryId').equals(id).count()
    if (count > 0) {
      if (!reassignTo) throw new Error('Hay movimientos en esta categoría: elige a cuál pasarlos')
      const target = await db.categories.get(reassignTo)
      if (!target) throw new Error('Categoría destino inexistente')
      await db.movements
        .where('categoryId')
        .equals(id)
        .modify((m) => {
          m.categoryId = target.id
          m.amount = amountAs(target.kind, m)
          m.kind = target.kind
        })
      await moveReferences(new Set([id]), target)
    }
    await db.categories.where('parentId').equals(id).modify({ parentId: cat.parentId })
    await db.categories.delete(id)
  })
}

// ── Copias de seguridad ────────────────────────────────────────────────────

export async function exportBackup(): Promise<Backup> {
  const [settings, categories, movements, merchants, rules, goals, batches, decisions, scenarios] = await Promise.all([
    getSettings(),
    db.categories.toArray(),
    db.movements.toArray(),
    db.merchants.toArray(),
    db.rules.toArray(),
    db.goals.toArray(),
    db.batches.toArray(),
    db.decisions.toArray(),
    db.scenarios.toArray(),
  ])
  // La credencial de Enable Banking no viaja en las copias: se vuelve a cargar el .pem en el otro equipo.
  const [accounts, classified] = await Promise.all([db.accounts.toArray(), db.classified.toArray()])
  return {
    app: 'gastopolis',
    version: 1,
    exportedAt: new Date().toISOString(),
    settings,
    categories,
    movements,
    merchants,
    rules,
    goals,
    batches,
    decisions,
    scenarios,
    accounts,
    classified,
  }
}

export function validateBackup(data: unknown): Backup {
  const b = data as Partial<Backup>
  if (!b || b.app !== 'gastopolis' || b.version !== 1 || !Array.isArray(b.movements) || !Array.isArray(b.categories)) {
    throw new Error('No es una copia de Gastópolis válida')
  }
  const catIds = new Set(b.categories.map((c) => c.id))
  const orphan = b.movements.find((m) => !catIds.has(m.categoryId))
  if (orphan) throw new Error(`Copia corrupta: el movimiento "${orphan.concept}" apunta a una categoría que no existe`)
  return { merchants: [], rules: [], goals: [], batches: [], decisions: [], scenarios: [], settings: DEFAULT_SETTINGS, ...b } as Backup
}

/** Sustituye todo por el contenido de la copia. */
export async function restoreBackup(b: Backup): Promise<void> {
  await db.transaction(
    'rw',
    [db.categories, db.movements, db.merchants, db.rules, db.goals, db.batches, db.decisions, db.scenarios, db.accounts, db.classified, db.settings],
    async () => {
      const { quality } = await getSettings()
      await clearAll()
      await db.categories.bulkAdd(b.categories)
      await db.movements.bulkAdd(b.movements)
      await db.merchants.bulkAdd(b.merchants)
      await db.rules.bulkAdd(b.rules)
      await db.goals.bulkAdd(b.goals)
      await db.batches.bulkAdd(b.batches)
      await db.decisions.bulkAdd(b.decisions ?? [])
      await db.scenarios.bulkAdd(b.scenarios ?? [])
      await db.accounts.bulkAdd((b.accounts ?? []).map((a) => withBalanceDate(a, Date.parse(b.exportedAt) || Date.now())))
      await db.classified.bulkAdd(b.classified ?? [])
      // La calidad gráfica es de cada equipo: la del PC no vale para el iPhone. Y lo restaurado ya está en una copia: esa.
      const lastBackupAt = Date.parse(b.exportedAt) || b.settings.lastBackupAt
      await db.settings.put({ ...DEFAULT_SETTINGS, ...b.settings, id: 'settings', quality, lastBackupAt })
    },
  )
  await refreshCategoryColors()
}

function clearAll() {
  return Promise.all(
    [db.categories, db.movements, db.merchants, db.rules, db.goals, db.batches, db.decisions, db.scenarios, db.accounts, db.classified].map((t) => t.clear()),
  )
}

/** Borra todos los datos (los ajustes se conservan). */
export async function resetAll(): Promise<void> {
  await db.transaction(
    'rw',
    [db.categories, db.movements, db.merchants, db.rules, db.goals, db.batches, db.decisions, db.scenarios, db.accounts, db.classified],
    clearAll,
  )
}

/** Añade datos de ejemplo a lo que haya (normalmente, nada). */
export async function loadSample(data: { categories: Category[]; movements: Movement[] }): Promise<void> {
  await db.transaction('rw', db.categories, db.movements, async () => {
    await db.categories.bulkAdd(data.categories)
    await db.movements.bulkAdd(data.movements)
  })
}

export async function removeSample(): Promise<void> {
  await db.transaction('rw', db.categories, db.movements, async () => {
    await db.movements.filter((m) => m.source === 'sample').delete()
    const used = new Set((await db.movements.toArray()).map((m) => m.categoryId))
    await db.categories.filter((c) => c.id.startsWith('sample-') && !used.has(c.id)).delete()
  })
}

export function toCSV(movements: Movement[], categories: Category[], accounts: Account[] = []): string {
  const name = new Map(categories.map((c) => [c.id, c.name]))
  const account = new Map(accounts.map((a) => [a.id, a.name]))
  const kind: Record<Kind, string> = { expense: 'gasto', income: 'ingreso', transfer: 'transferencia' }
  const esc = (s: string) => (/[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  const lines = ['Fecha;Concepto;Categoría;Importe;Tipo;Cuenta;Notas']
  for (const m of [...movements].sort((a, b) => a.date.localeCompare(b.date))) {
    const cells = [m.date, m.concept, name.get(m.categoryId) ?? '', m.amount.toFixed(2).replace('.', ','), kind[m.kind]]
    lines.push([...cells, accountPhrase(m, (id) => account.get(id)) ?? '', m.notes ?? ''].map(esc).join(';'))
  }
  return '﻿' + lines.join('\n')
}

// ── Reglas ─────────────────────────────────────────────────────────────────

export interface RuleInput {
  matchType: Rule['matchType']
  pattern: string
  categoryId: string
}

/** Crea una regla con la menor prioridad (se evalúa la última). */
export async function createRule(input: RuleInput): Promise<string> {
  const all = await db.rules.toArray()
  const id = newId()
  await db.rules.add({
    id,
    name: input.pattern.trim(),
    matchType: input.matchType,
    pattern: input.pattern.trim(),
    set: { categoryId: input.categoryId },
    priority: all.reduce((max, r) => Math.max(max, r.priority), -1) + 1,
    enabled: true,
  })
  return id
}

export async function updateRule(id: string, patch: Partial<Pick<Rule, 'matchType' | 'pattern' | 'enabled' | 'set'>>): Promise<void> {
  await db.rules.update(id, patch.pattern ? { ...patch, name: patch.pattern } : patch)
}

export async function deleteRule(id: string): Promise<void> {
  await db.rules.delete(id)
}

/** Sube o baja una regla un puesto (las primeras mandan). */
export async function moveRule(id: string, dir: -1 | 1): Promise<void> {
  await db.transaction('rw', db.rules, async () => {
    const rules = await db.rules.orderBy('priority').toArray()
    const i = rules.findIndex((r) => r.id === id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= rules.length) return
    ;[rules[i], rules[j]] = [rules[j], rules[i]]
    await db.rules.bulkPut(rules.map((r, k) => ({ ...r, priority: k })))
  })
}

/** Aplica las reglas a los movimientos ya guardados. Devuelve cuántos cambiaron. */
export async function applyRulesToExisting(onlyRuleId?: string): Promise<number> {
  return db.transaction('rw', db.rules, db.movements, db.categories, async () => {
    const [rules, categories, movements] = await Promise.all([db.rules.toArray(), db.categories.toArray(), db.movements.toArray()])
    const changes = previewRules(onlyRuleId ? rules.filter((r) => r.id === onlyRuleId) : rules, categories, movements)
    const kindOf = new Map(categories.map((c) => [c.id, c.kind]))
    await db.movements.bulkPut(
      changes.map(({ movement: m, toCategoryId }) => {
        const kind = kindOf.get(toCategoryId)!
        return { ...m, categoryId: toCategoryId, kind, amount: amountAs(kind, m) }
      }),
    )
    return changes.length
  })
}

// ── Objetivos ──────────────────────────────────────────────────────────────

export type GoalInput = Pick<Goal, 'name' | 'icon' | 'color' | 'target' | 'deadline' | 'initial' | 'startDate' | 'linkedCategoryIds'>

/** Una categoría de ahorro solo alimenta un objetivo: al vincularla aquí se quita de los demás. */
async function unlinkFromOthers(goalId: string, categoryIds: string[]) {
  if (!categoryIds.length) return
  const others = await db.goals.filter((g) => g.id !== goalId && g.linkedCategoryIds.some((c) => categoryIds.includes(c))).toArray()
  await db.goals.bulkPut(others.map((g) => ({ ...g, linkedCategoryIds: g.linkedCategoryIds.filter((c) => !categoryIds.includes(c)) })))
}

export async function createGoal(input: GoalInput): Promise<string> {
  return db.transaction('rw', db.goals, async () => {
    const all = await db.goals.toArray()
    const id = newId()
    await unlinkFromOthers(id, input.linkedCategoryIds)
    await db.goals.add({ ...input, id, contributions: [], priority: all.length, createdAt: Date.now() })
    return id
  })
}

export async function updateGoal(id: string, patch: Partial<GoalInput & Pick<Goal, 'archived'>>): Promise<void> {
  await db.transaction('rw', db.goals, async () => {
    if (patch.linkedCategoryIds) await unlinkFromOthers(id, patch.linkedCategoryIds)
    await db.goals.update(id, patch)
  })
}

export async function deleteGoal(id: string): Promise<void> {
  await db.goals.delete(id)
}

export async function addContribution(goalId: string, c: Omit<GoalContribution, 'id'>): Promise<void> {
  const g = await db.goals.get(goalId)
  if (!g) throw new Error('Objetivo inexistente')
  await db.goals.update(goalId, { contributions: [...g.contributions, { ...c, id: newId() }] })
}

export async function removeContribution(goalId: string, contributionId: string): Promise<void> {
  const g = await db.goals.get(goalId)
  if (!g) return
  await db.goals.update(goalId, { contributions: g.contributions.filter((c) => c.id !== contributionId) })
}

// ── Fugas ──────────────────────────────────────────────────────────────────

export async function decideLeak(id: string, status: LeakStatus, yearlyCost: number): Promise<void> {
  await db.decisions.put({ id, status, yearlyCost, decidedAt: Date.now() })
}

export async function undecideLeak(id: string): Promise<void> {
  await db.decisions.delete(id)
}

// ── Laboratorio ────────────────────────────────────────────────────────────

/** Guarda un escenario (nuevo si no trae id). Devuelve su id. */
export async function saveScenario(s: Omit<Scenario, 'id' | 'createdAt'> & { id?: string }): Promise<string> {
  const id = s.id ?? newId()
  const prev = s.id ? await db.scenarios.get(s.id) : undefined
  await db.scenarios.put({ ...s, id, name: s.name.trim() || 'Escenario', createdAt: prev?.createdAt ?? Date.now() })
  return id
}

export async function deleteScenario(id: string): Promise<void> {
  await db.scenarios.delete(id)
}

// ── Cuentas ────────────────────────────────────────────────────────────────

const ACCOUNT_COLORS: Record<Account['kind'], string> = { cash: '#16a34a', bank: '#2563eb', other: '#7c3aed' }

export type AccountInput = Pick<Account, 'name' | 'kind'> &
  Partial<Pick<Account, 'color' | 'icon' | 'opening' | 'bank' | 'saving' | 'match' | 'interest' | 'fee'>>

export async function createAccount(input: AccountInput): Promise<string> {
  const id = newId()
  const order = (await db.accounts.count()) + 1
  await db.accounts.add({
    ...input,
    id,
    name: input.name.trim() || 'Cuenta',
    color: input.color ?? ACCOUNT_COLORS[input.kind],
    order,
    balanceAt: !input.bank && input.opening !== undefined ? Date.now() : undefined,
  })
  return id
}

export async function updateAccount(id: string, patch: Partial<Omit<Account, 'id'>>): Promise<void> {
  await db.accounts.update(id, patch)
}

const ACCOUNT_TABLES = [db.accounts, db.movements, db.categories]

/**
 * Crea o cambia una cuenta de una vez, todo o nada: cómo se llama, cuánto hay (sin `balance`, lo que hubiera; `null`, deja de
 * saberse), lo que gana o paga sola y cómo se reconocen sus traspasos. Los que ya están en tus bancos se asocian; los que
 * solo lo estaban por algo que has quitado, se sueltan. `mine`: los que son suyos aunque nada lo diga.
 */
export async function saveAccount(
  id: string | undefined,
  { balance, mine = [], ...input }: Omit<AccountInput, 'opening' | 'bank'> & { balance?: number | null; mine?: string[] },
): Promise<{ id: string; links: LinkReceipt }> {
  return db.transaction('rw', ACCOUNT_TABLES, async () => {
    // Lo que tocaba hasta hoy se apunta con lo que había puesto.
    if (id) await settleAccounts(id)
    const before = id ? await db.accounts.get(id) : undefined
    const accountId = before?.id ?? (await createAccount({ ...input, opening: balance ?? undefined }))
    if (before) {
      const due = <S extends { next: string; day: number }>(was?: S, now?: S) =>
        was && now && now.next <= today() ? { ...now, next: was.next, day: was.day } : now
      await db.accounts.update(accountId, { ...input, interest: due(before.interest, input.interest), fee: due(before.fee, input.fee) })
      if ('saving' in input && !before.saving !== !input.saving) await turnTransfers(accountId)
      if (balance !== undefined) await setAccountBalance(accountId, balance ?? undefined)
    }
    const [accounts, movements, categories] = await Promise.all([db.accounts.toArray(), db.movements.toArray(), db.categories.toArray()])
    const lost = new Set(before ? lostLinks(movements, accounts, before) : [])
    const now = movements.map((m) => (lost.has(m.id) ? unlinked(m) : m))
    await db.movements.bulkPut(now.filter((m) => lost.has(m.id)))
    const found = findLinks(now, accounts, reserveCategoryIds(categories)).filter((l) => l.accountId === accountId && !mine.includes(l.id))
    const links = await linkTransfers([...linksTo(mine, accountId, now), ...found])
    await settleAccounts(accountId)
    return { id: accountId, links }
  })
}

/** Elige la categoría de cada traspaso: «Ahorro», «Traspasos entre mis cuentas» (solo se crea la que hace falta) o la que le pusiste. */
async function transferPicker(): Promise<(m: Movement, saving: boolean) => Promise<string>> {
  const categories = await db.categories.toArray()
  const byId = new Map(categories.map((c) => [c.id, c]))
  const idOf = (key: 'ownTransfer' | 'savings') => findCategory(AUTO_CATEGORIES[key], categories) ?? key
  const ids = { own: idOf('ownTransfer'), savings: idOf('savings') }
  return async (m, saving) => {
    const id = transferCategory(byId.get(m.categoryId), saving, ids)
    if (id !== 'ownTransfer' && id !== 'savings') return id
    return (ids[id === 'savings' ? 'savings' : 'own'] = await ensureAutoCategory(AUTO_CATEGORIES[id]))
  }
}

/** Una cuenta pasa a ser de ahorro, o deja de serlo: sus traspasos cambian con ella de categoría. */
async function turnTransfers(id: string): Promise<void> {
  const [accounts, categories, all, categoryFor] = await Promise.all([db.accounts.toArray(), db.categories.toArray(), db.movements.toArray(), transferPicker()])
  const accountOf = (id?: string) => accounts.find((a) => a.id === id)
  const refunded = new Set(categories.filter(isRefundCategory).map((c) => c.id))
  const turned: Movement[] = []
  for (const m of all) {
    if (m.kind !== 'transfer' || refunded.has(m.categoryId) || (m.accountId !== id && peerOf(m) !== id)) continue
    const categoryId = await categoryFor(m, isSaving(accountOf(m.accountId), accountOf(peerOf(m))))
    if (categoryId !== m.categoryId) turned.push({ ...m, categoryId })
  }
  await db.movements.bulkPut(turned)
}

const cents = (n: number) => Math.round(n * 100) / 100
const netOf = (ms: Movement[]) => ms.reduce((a, m) => a + m.amount, 0)

/** «Ahora hay X»: ajusta lo que había antes de lo apuntado para que el saldo sea ese. Sin importe, deja de saberse. */
export async function setAccountBalance(id: string, balance: number | undefined): Promise<void> {
  await db.transaction('rw', ACCOUNT_TABLES, async () => {
    await settleAccounts(id)
    const balanceAt = balance === undefined ? undefined : Date.now()
    const opening = balance === undefined ? undefined : cents(balance - movedIn({ id, balanceAt }, await db.movements.toArray()))
    await db.accounts.update(id, { opening, balanceAt })
  })
}

// ── Traspasos con una cuenta que no trae sus movimientos ───────────────────

/** Un movimiento, sin esos datos. */
function without(m: Movement, ...keys: ('accountId' | 'externalId' | 'peerAccountId' | 'peerGuess' | 'twinId' | 'mirrored')[]): Movement {
  const out = { ...m }
  for (const k of keys) delete out[k]
  return out
}
const unlinked = (m: Movement) => without(m, 'peerAccountId', 'peerGuess', 'twinId')
/** Un traspaso contado desde el otro lado, sin la cuenta en la que estaba. */
const otherEnd = (m: Movement) => unlinked(without(mirror(m), 'mirrored', ...(peerOf(m) ? [] : (['accountId'] as const))))

/** Lo que cambia en un movimiento al asociarlo. */
const LINKED = ['categoryId', 'kind', 'peerAccountId', 'peerGuess', 'twinId'] as const
type Linkable = Pick<Movement, (typeof LINKED)[number]>
const linkable = (m: Movement) => Object.fromEntries(LINKED.flatMap((k) => (k in m ? [[k, m[k]]] : []))) as Linkable

/** Cómo estaban unos movimientos antes de asociarlos y cómo han quedado, para deshacerlo. */
export type LinkReceipt = {
  id: string
  was: Linkable
  now: Linkable
  /** Su otro lado, importado como otra cosa: pasa también a ser un traspaso. */
  twin?: Linkable
}[]

/** «Estos van a esa cuenta», dicho a mano. */
const linksTo = (ids: string[], accountId: string, movements: Movement[]): Link[] =>
  withTwins(
    ids.map((id) => ({ id, accountId, guess: false })),
    movements,
  )

/**
 * Asocia movimientos de tus bancos a una cuenta que no trae los suyos: pasan a ser traspasos y cuentan en las dos. Si su otro
 * lado ya está apuntado en ella (`twin`), cada uno cuenta en la suya. Devuelve solo los que han cambiado.
 */
export async function linkTransfers(links: Link[]): Promise<LinkReceipt> {
  if (!links.length) return []
  return db.transaction('rw', ACCOUNT_TABLES, async () => {
    const [accounts, categoryFor] = await Promise.all([db.accounts.toArray(), transferPicker()])
    const accountOf = (id?: string) => accounts.find((a) => a.id === id)
    const ms = new Map((await db.movements.bulkGet(links.flatMap((l) => [l.id, l.twin ?? l.id]))).flatMap((m) => (m ? [[m.id, m]] : [])))
    const receipt: LinkReceipt = []
    const out: Movement[] = []
    for (const { id, accountId, guess, twin } of links) {
      const [m, account, other] = [ms.get(id), accountOf(accountId), ms.get(twin ?? '')]
      if (!m || !account || account.bank || m.accountId === accountId) continue
      const [was, categoryId] = [linkable(m), await categoryFor(m, isSaving(account, accountOf(m.accountId)))]
      const where = other ? { twinId: other.id } : { peerAccountId: accountId, ...(guess ? { peerGuess: true } : {}) }
      const now: Linkable = { categoryId, kind: 'transfer', ...where }
      if (LINKED.every((k) => was[k] === now[k])) continue
      const turned = other && other.kind !== 'transfer'
      receipt.push({ id, was, now, ...(turned ? { twin: linkable(other) } : {}) })
      out.push({ ...unlinked(m), ...now })
      if (turned) out.push({ ...other, categoryId, kind: 'transfer' })
    }
    await db.movements.bulkPut(out)
    return receipt
  })
}

/** Lo deja como estaba. Lo que hayas cambiado después no se toca. */
export async function undoLinks(receipt: LinkReceipt): Promise<void> {
  await db.transaction('rw', db.movements, async () => {
    for (const { id, was, now, twin } of receipt) {
      const [m, other] = await db.movements.bulkGet([id, now.twinId ?? ''])
      if (!m || LINKED.some((k) => k !== 'peerGuess' && m[k] !== now[k])) continue
      await db.movements.put({ ...unlinked(m), ...was })
      if (twin && other?.categoryId === now.categoryId) await db.movements.put({ ...other, ...twin })
    }
  })
}

export interface PeerReceipt {
  links: LinkReceipt
  /** Cómo se reconocía la cuenta antes, si ha aprendido algo. */
  learned?: { id: string; match: Account['match'] }
}

/**
 * «Estos van a mi cuenta X», dicho a mano. Si se da con qué reconocerla (su IBAN, lo que pone), la cuenta lo aprende: van con
 * ellos los demás que ya hubiera y los que lleguen.
 */
export async function setPeer(ids: string[], accountId: string, sign: { iban?: string; words?: string } = {}): Promise<PeerReceipt> {
  return db.transaction('rw', ACCOUNT_TABLES, async () => {
    const a = await db.accounts.get(accountId)
    if (!a || a.bank) return { links: [] }
    const links = await linkTransfers(linksTo(ids, accountId, await db.movements.toArray()))
    const { ibans = [], words = [] } = a.match ?? {}
    const newIban = sign.iban && !ibans.some((x) => sameAccount(x, sign.iban)) ? [sign.iban] : []
    const newWords = sign.words && !words.some((x) => normalizeKey(x) === normalizeKey(sign.words!)) ? [sign.words] : []
    if (!newIban.length && !newWords.length) return { links }
    const { name, kind, interest, fee } = a
    const more = await saveAccount(accountId, { name, kind, interest, fee, match: { ibans: [...ibans, ...newIban], words: [...words, ...newWords] } })
    return { links: [...links, ...more.links], learned: { id: accountId, match: a.match } }
  })
}

/** Lo deja como estaba: los movimientos y lo que había aprendido la cuenta. */
export async function undoPeer({ links, learned }: PeerReceipt): Promise<void> {
  await db.transaction('rw', db.movements, db.accounts, async () => {
    await undoLinks(links)
    if (learned) await db.accounts.update(learned.id, { match: learned.match })
  })
}

/** «No va a ninguna de mis cuentas de aquí»: se suelta, y no se vuelve a asociar sola. */
export async function clearPeer(id: string): Promise<void> {
  await db.movements.update(id, { peerAccountId: '', peerGuess: undefined, twinId: undefined })
}

/**
 * Apunta los intereses y las comisiones que tocaban hasta hoy en las cuentas que los tienen, y corrige los últimos si ha
 * llegado con retraso un traspaso de aquellos días. Se puede llamar cuando se quiera: lo ya apuntado no se repite.
 * Devuelve los que ha apuntado.
 */
export async function settleAccounts(only?: string, now = today()): Promise<Movement[]> {
  const runs = (a: Account) => !a.bank && !!(a.interest || a.fee) && (!only || a.id === only)
  if (!(await db.accounts.toArray()).some(runs)) return []
  return db.transaction('rw', ACCOUNT_TABLES, async () => {
    const accounts = (await db.accounts.toArray()).filter(runs)
    const movements = await db.movements.toArray()
    const all: Movement[] = []
    for (const a of accounts) {
      const s = settle(a, movements, now)
      if (!s) continue
      const added: Movement[] = []
      for (const p of s.added) added.push(await posting(a, p, movements))
      await db.movements.bulkAdd(added)
      for (const { id, amount, auto } of s.changed) await db.movements.update(id, { amount, auto })
      await db.accounts.update(a.id, { interest: s.interest, fee: s.fee })
      all.push(...added)
    }
    return all
  })
}

/** Un abono de intereses o una comisión, en la categoría en la que hayas dejado los anteriores. */
async function posting(a: Account, { date, amount, auto }: Posting, movements: Movement[]): Promise<Movement> {
  const last = movements.filter((m) => m.accountId === a.id && m.auto?.type === auto.type).sort((x, y) => y.date.localeCompare(x.date))[0]
  const cat =
    (last && (await db.categories.get(last.categoryId))) ??
    (await db.categories.get(await ensureAutoCategory(AUTO_CATEGORIES[auto.type === 'interest' ? 'interest' : 'fees'])))!
  const concept = `${auto.type === 'interest' ? 'Intereses' : 'Comisión'} de ${a.name}`
  return {
    id: newId(),
    date,
    amount,
    kind: cat.kind,
    concept,
    conceptKey: normalizeKey(concept),
    categoryId: cat.id,
    tags: [],
    source: 'manual',
    createdAt: Date.now(),
    accountId: a.id,
    auto,
  }
}

/** Cambia de sitio una cuenta con la de al lado. */
export async function moveAccount(id: string, dir: -1 | 1): Promise<void> {
  await db.transaction('rw', db.accounts, async () => {
    const all = await db.accounts.orderBy('order').toArray()
    const i = all.findIndex((a) => a.id === id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= all.length) return
    ;[all[i], all[j]] = [all[j], all[i]]
    await db.accounts.bulkPut(all.map((a, k) => ({ ...a, order: k + 1 })))
  })
}

export interface AssignReceipt {
  accountId: string
  ids: string[]
  /** Los traspasos de tus bancos cuyo otro lado era uno de estos. */
  links: LinkReceipt
  /** Lo que ha cambiado su saldo de partida para que el de hoy siga cuadrando. */
  shift: number
}

/**
 * Pone en una cuenta los movimientos que no tienen ninguna. Lo de hasta el día en que dijiste cuánto había ya estaba en su
 * saldo, así que solo lo cambian los de después. Si entre ellos está el otro lado de un traspaso que ya contaba en ella, no
 * cuenta dos veces.
 */
export async function assignAccount(accountId: string): Promise<AssignReceipt> {
  return db.transaction('rw', ACCOUNT_TABLES, async () => {
    const [a, all] = await Promise.all([db.accounts.get(accountId), db.movements.toArray()])
    const put = a ? all.filter((m) => !m.accountId && peerOf(m) !== accountId).map((m) => ({ ...m, accountId })) : []
    await db.movements.bulkPut(put)
    const there = all.filter((m) => peerOf(m) === accountId)
    const twins = linksTo(
      there.map((m) => m.id),
      accountId,
      [...there, ...put],
    ).filter((l) => l.twin)
    const links = await linkTransfers(twins)
    let shift = 0
    if (a?.opening !== undefined) {
      const paired = new Set(twins.map((l) => l.twin))
      const late = put.filter((m) => a.balanceAt && m.date > isoOf(new Date(a.balanceAt)) && !paired.has(m.id))
      shift = cents(movedIn(a, all) + netOf(late) - movedIn(a, await db.movements.toArray()))
      await db.accounts.update(accountId, { opening: cents(a.opening + shift) })
    }
    return { accountId, ids: put.map((m) => m.id), links, shift }
  })
}

/** Los devuelve a «sin cuenta». */
export async function undoAssign({ accountId, ids, links, shift }: AssignReceipt): Promise<void> {
  await db.transaction('rw', db.accounts, db.movements, async () => {
    await undoLinks(links)
    const ms = (await db.movements.bulkGet(ids)).filter((m): m is Movement => m?.accountId === accountId)
    await db.movements.bulkPut(ms.map((m) => without(m, 'accountId')))
    const a = await db.accounts.get(accountId)
    if (a?.opening !== undefined) await db.accounts.update(accountId, { opening: cents(a.opening - shift) })
  })
}

/** Cambia solo el enlace con el banco (estado de la sincronización, sesión renovada…). */
export async function updateBankLink(id: string, patch: Partial<BankLink>): Promise<void> {
  await db.transaction('rw', db.accounts, async () => {
    const a = await db.accounts.get(id)
    if (a?.bank) await db.accounts.update(id, { bank: { ...a.bank, ...patch } })
  })
}

/**
 * Borra una cuenta. Sus movimientos se quedan (sin cuenta) salvo que se pida borrarlos: es lo que se espera al
 * desconectar un banco del que no quieres nada. Ni el saldo de las demás ni lo que llevas apartado cambian: lo que salió de
 * ella hacia una cuenta virtual sigue en esa, y lo que entró en una de ahorro sigue siendo ahorro.
 */
export async function deleteAccount(id: string, withMovements = false): Promise<void> {
  await db.transaction('rw', ACCOUNT_TABLES, async () => {
    const [accounts, categories, all] = await Promise.all([db.accounts.toArray(), db.categories.toArray(), db.movements.toArray()])
    const byId = new Map(accounts.map((a) => [a.id, a]))
    const refunded = new Set(categories.filter(isRefundCategory).map((c) => c.id))
    const aside = (a?: Account) => !!a?.saving && !a.bank
    const keep = (m: Movement): Movement | undefined => {
      if (m.accountId !== id) return unlinked(m)
      const peer = byId.get(peerOf(m) ?? '')
      if (withMovements) return peer && afterBalance(peer)(m) ? { ...without(otherEnd(m), 'externalId'), source: 'manual' } : undefined
      if (!aside(byId.get(id)) || m.kind !== 'transfer' || refunded.has(m.categoryId) || aside(peer)) return without(m, 'accountId')
      // Lo apuntado en una de ahorro se cuenta desde fuera; si ya está en otra cuenta, con ese basta.
      return !peer && otherSide(m, all) ? undefined : otherEnd(m)
    }
    const hers = all.filter((m) => m.accountId === id || m.peerAccountId === id)
    const left = new Map(hers.map((m) => [m.id, keep(m)]))
    const after = all.flatMap((m) => (left.has(m.id) ? (left.get(m.id) ?? []) : m))
    await db.movements.bulkPut(after.filter((m) => left.has(m.id)))
    await db.movements.bulkDelete(hers.filter((m) => !left.get(m.id)).map((m) => m.id))
    for (const a of accounts) {
      const moved = a.id === id || a.opening === undefined ? 0 : movedIn(a, all) - movedIn(a, after)
      if (Math.abs(moved) >= 0.005) await db.accounts.update(a.id, { opening: cents(a.opening! + moved) })
    }
    await db.accounts.delete(id)
  })
}

export async function saveBankSecret(secret: Omit<BankSecret, 'id'>): Promise<void> {
  await db.secrets.put({ ...secret, id: 'enablebanking' })
}

export async function deleteBankSecret(): Promise<void> {
  await db.secrets.delete('enablebanking')
}

/** Busca una categoría por nombre y tipo, o la crea: «Sin clasificar», «Traspasos entre mis cuentas»… */
async function ensureCategory(name: string, kind: Kind): Promise<string> {
  const key = normalizeKey(name)
  const found = (await db.categories.toArray()).find((c) => c.kind === kind && normalizeKey(c.name) === key)
  if (found) return found.id
  return createCategory({ name, kind })
}

/** La categoría de una propuesta automática: la que ya tengas con ese nombre (o un sinónimo) o una nueva. */
export async function ensureAutoCategory(auto: AutoCategory): Promise<string> {
  return findCategory(auto, await db.categories.toArray()) ?? createCategory({ name: auto.name, kind: auto.kind })
}

export interface ClassifyItem {
  /** Cómo se llama en el historial. */
  name: string
  ids: string[]
  /** La categoría elegida, o la que hay que crear. */
  categoryId?: string
  auto?: AutoCategory
  /** Para que los que lleguen después vengan ya clasificados (si no hay ya una regla igual). */
  rule?: Pick<Rule, 'matchType' | 'pattern'>
}

/** Decisiones que se guardan en el historial de Clasificar. */
const HISTORY_MAX = 1000

async function logClassified(entries: ClassifiedEntry[]): Promise<void> {
  await db.classified.bulkAdd(entries)
  const extra = (await db.classified.count()) - HISTORY_MAX
  if (extra > 0) await db.classified.bulkDelete(await db.classified.orderBy('at').limit(extra).primaryKeys())
}

const wasIn = (ms: (Movement | undefined)[]): ClassifiedEntry['items'] =>
  ms.filter((m): m is Movement => !!m).map((m) => ({ id: m.id, categoryId: m.categoryId, kind: m.kind }))

/** Clasifica varios grupos de una vez, todo o nada, y lo apunta en el historial. Devuelve el id de cada decisión. */
export async function classifyMany(items: ClassifyItem[]): Promise<string[]> {
  return db.transaction('rw', db.movements, db.categories, db.rules, db.classified, async () => {
    const out: ClassifiedEntry[] = []
    const same = (r: Pick<Rule, 'matchType' | 'pattern'>) => `${r.matchType}|${r.pattern.trim().toLowerCase()}`
    const known = new Set((await db.rules.toArray()).map(same))
    const at = Date.now()
    for (const it of items) {
      const categoryId = it.categoryId ?? (it.auto && (await ensureAutoCategory(it.auto)))
      const cat = categoryId && (await db.categories.get(categoryId))
      if (!cat) throw new Error('Falta la categoría')
      const before = wasIn(await db.movements.bulkGet(it.ids))
      await recategorize(it.ids, cat.id, { keepSign: true })
      const isNew = !!it.rule && !known.has(same(it.rule))
      if (isNew) known.add(same(it.rule!))
      const ruleId = isNew ? await createRule({ ...it.rule!, categoryId: cat.id }) : undefined
      // Un instante distinto para cada una: el historial respeta el orden en que estaban.
      out.push({ id: newId(), at: at - out.length / 1000, name: it.name, categoryId: cat.id, categoryName: cat.name, items: before, ruleId })
    }
    await logClassified(out)
    return out.map((e) => e.id)
  })
}

/** Los movimientos de una decisión que siguen como se dejaron: lo que hayas cambiado después no se toca. */
async function untouched(e: ClassifiedEntry): Promise<Movement[]> {
  return (await db.movements.bulkGet(e.items.map((x) => x.id))).filter((m): m is Movement => !!m && m.categoryId === e.categoryId)
}

/**
 * Deshace decisiones del historial: los movimientos vuelven a la categoría que tenían (solo la categoría: una nota
 * escrita después se queda) y se quita la regla que se creó. Devuelve cuántos movimientos han vuelto.
 */
export async function undoClassified(ids: string[]): Promise<number> {
  return db.transaction('rw', db.movements, db.categories, db.rules, db.classified, async () => {
    let n = 0
    const kinds = async () => new Map((await db.categories.toArray()).map((c) => [c.id, c.kind]))
    let kindOf = await kinds()
    for (const e of (await db.classified.bulkGet(ids)).filter((x): x is ClassifiedEntry => !!x)) {
      if (e.turned) {
        n += await turnBack(e)
        await db.classified.delete(e.id)
        kindOf = await kinds()
        continue
      }
      const was = new Map(e.items.map((x) => [x.id, x.categoryId]))
      const back: Movement[] = []
      for (const m of await untouched(e)) {
        const before = was.get(m.id)!
        const kind = kindOf.get(before)
        // El tipo, el que tenga ahora esa categoría. Si ya no existe, a «Sin clasificar».
        if (kind) back.push({ ...m, categoryId: before, kind })
        else if (m.amount < 0) back.push({ ...m, categoryId: await ensureCategory(...BANK_CATEGORIES.expense), kind: 'expense' })
        else back.push({ ...m, categoryId: await ensureCategory(...BANK_CATEGORIES.income), kind: 'income' })
      }
      await db.movements.bulkPut(back)
      n += back.length
      const rule = e.ruleId && (await db.rules.get(e.ruleId))
      if (rule && rule.set.categoryId === e.categoryId) await db.rules.delete(rule.id)
      // Las reglas que se fueron con ellos vuelven a donde estaban todos.
      const from = e.items[0]?.categoryId
      if (e.movedRules && from && kindOf.has(from))
        for (const r of (await db.rules.bulkGet(e.movedRules)).filter((x): x is Rule => x?.set.categoryId === e.categoryId))
          await db.rules.update(r.id, { set: { ...r.set, categoryId: from } })
      await db.classified.delete(e.id)
    }
    return n
  })
}

/** Una categoría que dejó de ser de ingreso vuelve a serlo, con las que colgaban de ella. Si ya la has cambiado tú, nada. */
async function turnBack(e: ClassifiedEntry): Promise<number> {
  const [self, ...children] = e.turned!
  const cat = await db.categories.get(self.id)
  if (!cat || cat.kind !== 'expense') return 0
  await setCategoryKind(self.id, self.kind, { keepSign: true })
  const kindOf = new Map((await db.categories.toArray()).map((c) => [c.id, c.kind]))
  if (self.parentId && kindOf.get(self.parentId) === self.kind) await db.categories.update(self.id, { parentId: self.parentId })
  for (const c of children) if (kindOf.get(c.id) === self.kind) await db.categories.update(c.id, { parentId: self.id })
  return db.movements.where('categoryId').equals(self.id).count()
}

/** Cambia de categoría una decisión del historial, con su regla. */
export async function changeClassified(id: string, categoryId: string): Promise<void> {
  await db.transaction('rw', db.movements, db.categories, db.rules, db.classified, async () => {
    const [e, cat] = await Promise.all([db.classified.get(id), db.categories.get(categoryId)])
    if (!e || !cat || e.turned) throw new Error('Ya no se puede cambiar')
    const ids = (await untouched(e)).map((m) => m.id)
    await recategorize(ids, cat.id, { keepSign: true })
    const rule = e.ruleId && (await db.rules.get(e.ruleId))
    if (rule && rule.set.categoryId === e.categoryId) await db.rules.update(rule.id, { set: { ...rule.set, categoryId: cat.id } })
    await db.classified.update(id, { categoryId: cat.id, categoryName: cat.name })
  })
}

/** Lo hecho al aceptar una revisión, para deshacerlo. */
export interface ReviewReceipt {
  entries: string[]
  /** Reglas a las que se les cambió el texto: el que tienen y el que tenían. */
  rules: { id: string; pattern: string; was: string }[]
}

/**
 * Pone en su sitio lo que propone la revisión, todo o nada: primero las categorías que dejan de ser de ingreso, luego los
 * movimientos y al final las reglas que se llevaban más de la cuenta. Ningún importe cambia. Cada cambio se apunta en el
 * historial; también lo que se deja como está, para no volver a preguntar.
 */
export async function applyReview(plan: ReviewPlan): Promise<ReviewReceipt> {
  return db.transaction('rw', db.movements, db.categories, db.rules, db.classified, async () => {
    // Se lee todo una vez y se escribe una vez: con cientos de cambios, ir de uno en uno se nota.
    const [all, rules] = await Promise.all([db.movements.toArray(), db.rules.toArray()])
    const ms = new Map(all.map((m) => [m.id, m]))
    const pick = (ids: string[], from: string) => ids.flatMap((id) => ms.get(id) ?? []).filter((m) => m.categoryId === from)
    const changed = new Map<string, Movement>()
    const set = (m: Movement, to: Category) => {
      const next = { ...m, categoryId: to.id, kind: to.kind }
      ms.set(m.id, next)
      changed.set(m.id, next)
    }
    const entries: ClassifiedEntry[] = []
    const now = Date.now()
    // Un instante distinto para cada una: el historial respeta el orden en que estaban.
    const log = (e: Omit<ClassifiedEntry, 'id' | 'at'>) => entries.push({ id: newId(), at: now - entries.length / 1000, ...e })

    for (const t of plan.turns) {
      const cat = await db.categories.get(t.id)
      if (cat?.kind !== 'income') continue
      const family = [cat, ...(await db.categories.where('parentId').equals(t.id).toArray())]
      const items = wasIn(pick(t.ids, t.id))
      await turnCategory(t.id, 'expense')
      for (const m of ms.values()) if (m.categoryId === t.id) set(m, { ...cat, kind: 'expense' })
      log({
        name: `Lo que hay en «${cat.name}» resta`,
        categoryId: cat.id,
        categoryName: cat.name,
        items,
        turned: family.map(({ id, kind, parentId }) => ({ id, kind, parentId })),
      })
    }

    for (const move of plan.moves) {
      const to = await db.categories.get(move.categoryId ?? (await ensureAutoCategory(move.auto!)))
      if (!to) throw new Error('Falta la categoría')
      // Lo que se haya movido entretanto se queda donde lo hayas puesto.
      const moved = pick(move.ids, move.from)
      if (!moved.length) continue
      const items = wasIn(moved)
      let movedRules: string[] | undefined
      if (to.id !== move.from) {
        for (const m of moved) set(m, to)
        const gone = rulesAfterSplit(
          rules,
          move.from,
          moved,
          [...ms.values()].filter((m) => m.categoryId === move.from),
        )
        for (const r of gone) r.set = { ...r.set, categoryId: to.id }
        if (gone.length) movedRules = gone.map((r) => r.id)
      }
      const one = new Set(moved.map((m) => m.conceptKey)).size === 1
      const from = (await db.categories.get(move.from))?.name ?? 'otra categoría'
      log({
        name: one ? displayName(moved[0].concept) : to.id === move.from ? 'Se quedan como estaban' : `Estaban en «${from}»`,
        categoryId: to.id,
        categoryName: to.name,
        items,
        movedRules,
      })
    }

    const narrowed: ReviewReceipt['rules'] = []
    for (const { id, pattern } of plan.rules) {
      const r = rules.find((x) => x.id === id)
      if (!r) continue
      narrowed.push({ id, pattern, was: r.pattern })
      Object.assign(r, { pattern, name: pattern })
    }
    await db.movements.bulkPut([...changed.values()])
    await db.rules.bulkPut(rules)
    await logClassified(entries)
    return { entries: entries.map((e) => e.id), rules: narrowed }
  })
}

/** Deshace una revisión entera: los movimientos, las categorías que cambiaron de tipo y el texto de las reglas. */
export async function undoReview({ entries, rules }: ReviewReceipt): Promise<number> {
  return db.transaction('rw', db.movements, db.categories, db.rules, db.classified, async () => {
    for (const { id, pattern, was } of rules) if ((await db.rules.get(id))?.pattern === pattern) await updateRule(id, { pattern: was })
    // Al revés de como se hizo: primero vuelven los movimientos y luego las categorías a su tipo.
    return undoClassified([...entries].reverse())
  })
}

/** Pone la misma nota a varios movimientos (vacía, la quita). El texto original del banco no se pierde. */
export async function setNote(ids: string[], note: string): Promise<void> {
  await db.transaction('rw', db.movements, async () => {
    const ms = (await db.movements.bulkGet(ids)).filter((m): m is Movement => !!m)
    await db.movements.bulkPut(ms.map((m) => ({ ...m, ...noteFields(m.concept, note.trim(), bankTextOf(m)) })))
  })
}

/**
 * Compras devueltas: la compra y su devolución pasan a «Compras devueltas» (traspaso, cada una con su signo), así se
 * anulan y no cuentan como gasto ni como ingreso.
 */
export async function markRefunds(pairs: [string, string][]): Promise<number> {
  if (!pairs.length) return 0
  const categoryId = await ensureCategory(REFUND_CATEGORY, 'transfer')
  await db.transaction('rw', db.movements, async () => {
    const ms = (await db.movements.bulkGet(pairs.flat())).filter((m): m is Movement => !!m)
    await db.movements.bulkPut(ms.map((m) => ({ ...m, categoryId, kind: 'transfer' as const })))
  })
  return pairs.length
}

/** Lo mismo desde Clasificar: además, se apunta en el historial. */
export async function classifyRefunds(pairs: [string, string][], name: string): Promise<string> {
  return db.transaction('rw', db.movements, db.categories, db.classified, async () => {
    const before = wasIn(await db.movements.bulkGet(pairs.flat()))
    await markRefunds(pairs)
    const id = newId()
    await logClassified([
      { id, at: Date.now(), name, categoryId: await ensureCategory(REFUND_CATEGORY, 'transfer'), categoryName: REFUND_CATEGORY, items: before },
    ])
    return id
  })
}

export const BANK_CATEGORIES = {
  expense: ['Sin clasificar', 'expense'],
  income: ['Otros ingresos', 'income'],
  transfer: ['Traspasos entre mis cuentas', 'transfer'],
} as const

/** Ids de las categorías de reserva que ya existan («Sin clasificar», «Otros ingresos»): lo que aún está por clasificar. */
export function reserveCategoryIds(categories: Pick<Category, 'id' | 'name' | 'kind'>[]): string[] {
  return [BANK_CATEGORIES.expense, BANK_CATEGORIES.income]
    .map(([name, kind]) => categories.find((c) => c.kind === kind && normalizeKey(c.name) === normalizeKey(name))?.id)
    .filter((id): id is string => !!id)
}

/** Las categorías de reserva de la sincronización (se crean la primera vez). */
export async function bankFallbacks(): Promise<{ expense: string; income: string; transfer: string }> {
  return {
    expense: await ensureCategory(...BANK_CATEGORIES.expense),
    income: await ensureCategory(...BANK_CATEGORIES.income),
    transfer: await ensureCategory(...BANK_CATEGORIES.transfer),
  }
}

/**
 * Aplica una sincronización de una cuenta, todo o nada: movimientos nuevos, los que ya estaban y resultan ser estos
 * del banco, los datos que faltaban, los traspasos entre cuentas propias (`transfers`, con los dos lados; `links`, con una
 * cuenta que no trae los suyos) y el estado de la cuenta.
 */
export async function applyBankSync(
  accountId: string,
  plan: Pick<SyncPlan, 'added' | 'linked'> & Partial<Pick<SyncPlan, 'updated'>>,
  transfers: { pairs: [string, string][]; categoryId: string },
  link: Partial<BankLink>,
  links: Link[] = [],
): Promise<void> {
  await db.transaction('rw', ACCOUNT_TABLES, async () => {
    if (plan.added.length) await db.movements.bulkAdd(plan.added.map((m) => ({ ...m, id: m.id || newId() })))
    for (const { id, ...l } of plan.linked) await db.movements.update(id, { accountId, ...l })
    for (const { id, patch } of plan.updated ?? []) await db.movements.update(id, patch)
    const ids = transfers.pairs.flat()
    if (ids.length) {
      // El lado que ya era una transferencia se queda donde estaba («Ahorro», por ejemplo). Si se había asociado a una
      // cuenta virtual por el texto, ya se ve que no iba a ella.
      const ms = (await db.movements.bulkGet(ids)).filter((m): m is Movement => !!m && (m.kind !== 'transfer' || !!m.peerGuess))
      // Traspaso: conserva el signo de cada lado (sale de una, entra en otra).
      await db.movements.bulkPut(
        ms.map((m) => ({ ...unlinked(m), ...(m.kind === 'transfer' ? {} : { categoryId: transfers.categoryId, kind: 'transfer' as const }) })),
      )
    }
    await linkTransfers(links)
    const a = await db.accounts.get(accountId)
    if (a?.bank) await db.accounts.update(accountId, { bank: { ...a.bank, ...link } })
  })
}
