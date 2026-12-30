import { describe, expect, it } from 'vitest'
import { optionGrid } from './grid'

describe('categorías que caben en una fila ampliada', () => {
  it('en una pantalla ancha, muchas al lado del concepto; en el móvil, debajo y en tres líneas', () => {
    expect(optionGrid(1500, 40)).toEqual({ side: true, cols: 8, lines: 2, slots: 15 })
    expect(optionGrid(320, 40)).toEqual({ side: false, cols: 3, lines: 3, slots: 8 })
  })

  it('si hay pocas categorías, entran todas y no se reserva alto de más', () => {
    expect(optionGrid(1500, 5)).toMatchObject({ lines: 1, slots: 5 })
    expect(optionGrid(320, 2)).toMatchObject({ lines: 1, slots: 2 })
  })

  it('nunca ocupa más que el ancho', () => {
    for (let w = 220; w < 2600; w += 37) {
      const g = optionGrid(w, 60)
      expect(g.cols * 98 + (g.cols - 1) * 6 + (g.side ? 304 : 0)).toBeLessThanOrEqual(w)
    }
  })
})
