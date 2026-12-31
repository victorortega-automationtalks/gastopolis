import { describe, expect, it } from 'vitest'
import { displayName, sameGroups, sharedNotes, userNote } from './concept'

const mv = (id: string, concept: string, amount: number, date: string, notes?: string) => ({ id, concept, amount, date, notes })

describe('conceptos', () => {
  it('nombre corto: sin la ciudad ni los códigos que pega el banco', () => {
    expect(displayName('Zurba Bazar \\cuenca De Cu\\es2512041330')).toBe('Zurba Bazar')
    expect(displayName('Zurba**1271* Dublin 0000')).toBe('Zurba Dublin')
    expect(displayName('Paypal *tienda2024')).toBe('Paypal tienda2024')
    expect(displayName('Plan 2 familiar')).toBe('Plan 2 familiar')
    // Si no quedara nada que leer, el texto tal cual.
    expect(displayName('000123456')).toBe('000123456')
  })

  it('junta los del mismo nombre e importe, aunque cambien los códigos', () => {
    const gs = sameGroups([
      mv('a', 'Zurba 1001', -10, '2026-01-01', 'Cuota'),
      mv('b', 'Zurba 2002', -10, '2026-03-01'),
      mv('c', 'Zurba 3003', -25, '2026-04-01'),
    ])
    expect(gs.map((g) => [g.amount, g.movements.map((m) => m.id), g.note])).toEqual([
      [-10, ['b', 'a'], 'Cuota'],
      [-25, ['c'], undefined],
    ])
  })

  it('el texto original del banco no es una nota tuya', () => {
    expect(userNote({ concept: 'Zurba', notes: 'COMPRA TARJ. 1234XXXXXXXX9876 ZURBA' })).toBeUndefined()
    expect(userNote({ concept: 'Zurba', notes: 'Cumple de Eva' })).toBe('Cumple de Eva')
  })

  it('hereda la nota que comparten dos o más; una suelta o contradictoria, no', () => {
    const notes = sharedNotes([
      mv('a', 'Zurba 1', -10, '2026-01-01', 'Cuota'),
      mv('b', 'Zurba 1', -10, '2026-02-01', 'Cuota'),
      mv('c', 'Quelo', -5, '2026-02-01', 'Una vez'),
      mv('d', 'Trinco', -5, '2026-02-01', 'Uno'),
      mv('e', 'Trinco', -5, '2026-03-01', 'Otro'),
    ])
    expect([...notes.values()]).toEqual(['Cuota'])
  })
})
