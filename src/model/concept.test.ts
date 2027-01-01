import { describe, expect, it } from 'vitest'
import { bankTextOf, displayName, noteFields, sameGroups, sharedNotes, userNote } from './concept'

const mv = (id: string, concept: string, amount: number, date: string, notes?: string) => ({ id, concept, amount, date, notes })

describe('conceptos', () => {
  it('nombre corto: sin la ciudad ni los códigos que pega el banco', () => {
    expect(displayName('Zurba Bazar \\cuenca De Cu\\es2512041330')).toBe('Zurba Bazar')
    expect(displayName('Zurba**1234* Dublin 0000')).toBe('Zurba Dublin')
    expect(displayName('Paypal *tienda2024')).toBe('Paypal tienda2024')
    expect(displayName('Plan 2 familiar')).toBe('Plan 2 familiar')
    // B100 es un banco, no un código.
    expect(displayName('Traspaso a B100')).toBe('Traspaso a B100')
    // Si no quedara nada que leer, el texto tal cual.
    expect(displayName('000123456')).toBe('000123456')
    // El banco dice quién cobra y lo repite en el texto.
    expect(displayName('ZURBA ENERGIA SAU Recibo Zurba Energía')).toBe('ZURBA ENERGIA')
    expect(displayName('Ana García López TRANSFERENCIA DE ANA GARCIA LOPEZ')).toBe('Ana García López')
    expect(displayName('Zurba AB ZURBA')).toBe('Zurba')
    // Si además dice algo, o se llama así, entero.
    expect(displayName('Ana García Transferencia a Zurba')).toBe('Ana García Transferencia a Zurba')
    for (const c of ['Bora Bora', 'Zurba Energía SAU', 'Recibo Zurba']) expect(displayName(c)).toBe(c)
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

  it('tu nota y el texto del banco no se pisan, cambies lo que cambies', () => {
    const text = 'COMPRA TARJ. 1234XXXXXXXX9876 ZURBA'
    const cases: [string, string | undefined, object][] = [
      ['Zurba', undefined, { notes: text, bankText: undefined }],
      ['Zurba', 'Cumple de Eva', { notes: 'Cumple de Eva', bankText: text }],
      ['Bazar de Eva', undefined, { notes: undefined, bankText: text }],
      ['Bazar de Eva', 'Cumple', { notes: 'Cumple', bankText: text }],
    ]
    for (const [concept, note, saved] of cases) {
      const fields = noteFields(concept, note, text)
      expect(fields).toEqual(saved)
      expect([bankTextOf({ concept, ...fields }), userNote({ concept, ...fields })]).toEqual([text, note])
    }
    expect(noteFields('Zurba', '', undefined)).toEqual({ notes: undefined, bankText: undefined })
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
