import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_FILTERS } from '../model/period'
import { useUI } from './ui'

describe('ir a un movimiento y volver', () => {
  const mine = { ...DEFAULT_FILTERS, search: 'zurba' }
  beforeEach(() => {
    vi.stubGlobal('location', { hash: '' })
    useUI.setState({ route: 'clasificar', filters: mine, focus: null })
  })
  const ui = () => useUI.getState()

  it('quita los filtros para que se vea, recuerda de dónde se vino y al salir los repone', () => {
    ui().showMovement('m1')
    expect(ui()).toMatchObject({ route: 'movimientos', focus: { id: 'm1', from: 'clasificar' } })
    expect(ui().filters).toEqual({ ...DEFAULT_FILTERS, period: { preset: 'all' } })
    ui().navigate('clasificar')
    expect(ui()).toMatchObject({ route: 'clasificar', focus: null })
    expect(ui().filters).toBe(mine)
  })

  it('si allí cambias los filtros, se queda lo que has puesto', () => {
    ui().showMovement('m1')
    ui().setFilters({ search: 'quelo' })
    ui().navigate('inicio')
    expect(ui().filters.search).toBe('quelo')
    expect(ui().focus).toBeNull()
  })
})
