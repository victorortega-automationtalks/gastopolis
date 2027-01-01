import Dexie, { type EntityTable } from 'dexie'
import { withBalanceDate } from '../model/accounts'
import type {
  Account,
  BankSecret,
  Category,
  ClassifiedEntry,
  Goal,
  ImportBatch,
  LeakDecision,
  Merchant,
  Movement,
  Rule,
  Scenario,
  Settings,
} from '../model/types'

export class GastopolisDB extends Dexie {
  movements!: EntityTable<Movement, 'id'>
  categories!: EntityTable<Category, 'id'>
  merchants!: EntityTable<Merchant, 'id'>
  rules!: EntityTable<Rule, 'id'>
  goals!: EntityTable<Goal, 'id'>
  batches!: EntityTable<ImportBatch, 'id'>
  settings!: EntityTable<Settings, 'id'>
  decisions!: EntityTable<LeakDecision, 'id'>
  scenarios!: EntityTable<Scenario, 'id'>
  accounts!: EntityTable<Account, 'id'>
  secrets!: EntityTable<BankSecret, 'id'>
  classified!: EntityTable<ClassifiedEntry, 'id'>

  constructor(name = 'gastopolis') {
    super(name)
    this.version(1).stores({
      movements: 'id, date, kind, categoryId, conceptKey, importBatchId',
      categories: 'id, kind, parentId, order',
      merchants: 'id',
      rules: 'id, priority',
      goals: 'id',
      batches: 'id, importedAt',
      settings: 'id',
    })
    // v2: decisiones del detector de fugas. Los objetivos ganan campos, pero no índices.
    this.version(2).stores({ decisions: 'id' })
    // v3: escenarios guardados del Laboratorio.
    this.version(3).stores({ scenarios: 'id, createdAt' })
    // v4: cuentas (efectivo, bancos…) y la credencial de Enable Banking, aparte para que no viaje en las copias.
    this.version(4).stores({ accounts: 'id, order', secrets: 'id' })
    // v5: historial de Clasificar.
    this.version(5).stores({ classified: 'id, at' })
    // v6: las cuentas sin banco dicen desde cuándo cuenta su saldo. Hasta ahora no había traspasos con ellas que sumar.
    this.version(6)
      .stores({})
      .upgrade((tx) => {
        const now = Date.now()
        return tx
          .table<Account>('accounts')
          .toCollection()
          .modify((a, ref) => {
            ref.value = withBalanceDate(a, now)
          })
      })
  }
}

export const db = new GastopolisDB()
