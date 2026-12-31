import { describe, expect, it } from 'vitest'
import { CATEGORY_COLORS, CATEGORY_PALETTE, colorDistance, nextColor, shade, spreadColors } from './color'

const closest = (colors: string[]) => Math.min(...colors.flatMap((a, i) => colors.slice(0, i).map((b) => colorDistance(a, b))))
/** Como se repartían antes: 8 tonos, los mismos en claro, en oscuro y vuelta a empezar. */
const old = (i: number) => [0, 0.3, -0.3].map((amt) => (amt ? shade(CATEGORY_PALETTE[i % 8], amt) : CATEGORY_PALETTE[i % 8]))[Math.floor(i / 8) % 3]
const cats = (n: number, kind = 'expense') => Array.from({ length: n }, (_, i) => ({ id: kind + i, kind, color: old(i), order: i }))
const apply = (list: ReturnType<typeof cats>) => {
  const next = new Map(spreadColors(list).map((c) => [c.id, c.color]))
  return list.map((c) => ({ ...c, color: next.get(c.id) ?? c.color }))
}

describe('colores de categoría', () => {
  it('los 28 de la paleta se distinguen entre sí', () => {
    expect(new Set(CATEGORY_COLORS).size).toBe(28)
    expect(closest(CATEGORY_COLORS)).toBeGreaterThan(6)
  })

  it('las nuevas no repiten color mientras quede alguno', () => {
    const used: string[] = []
    for (let i = 0; i < 28; i++) used.push(nextColor(used))
    expect(closest(used)).toBeGreaterThan(6)
    for (let i = 0; i < 12; i++) used.push(nextColor(used))
    expect(new Set(used).size).toBe(40)
  })

  it('separa los repetidos de antes y respeta las primeras', () => {
    const before = cats(26)
    expect(closest(before.map((c) => c.color))).toBe(0)
    const after = apply(before)
    expect(closest(after.map((c) => c.color))).toBeGreaterThan(5)
    expect(after.slice(0, 8)).toEqual(before.slice(0, 8))
  })

  it('cada tipo va por su lado y un color elegido a mano no se toca', () => {
    expect(spreadColors([...cats(8), ...cats(8, 'income')])).toEqual([])
    const mine = { id: 'mía', kind: 'expense', color: '#3a88e6', order: 50 }
    const changed = spreadColors([...cats(8), mine])
    expect(changed.map((c) => c.id)).toEqual(['expense0'])
  })
})
