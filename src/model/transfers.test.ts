import { describe, expect, it } from 'vitest'
import { asideOf, asidePhrase, awayTransfers, unpaired } from './transfers'
import type { Category } from './types'

const mv = (id: string, amount: number, date: string, categoryId = 'tras') => ({ id, amount, date, categoryId })
const ids = (ms: { id: string }[]) => ms.map((m) => m.id)

describe('traspasos sin pareja', () => {
  it('cada importe empareja una sola vez con el contrario más cercano', () => {
    const [a, b, c] = [mv('a', -50, '2026-05-01'), mv('b', -50, '2026-05-10'), mv('c', 50, '2026-05-11')]
    expect(ids(unpaired([a, b, c]))).toEqual(['a'])
    expect(ids(unpaired([c, b, a]))).toEqual(['a'])
    expect(ids(unpaired([a, c], 3))).toEqual(['a', 'c'])
    // Céntimos de coma flotante, y uno a cero que no cuenta.
    expect(ids(unpaired([mv('x', -0.3, '2026-05-01'), mv('y', 0.1 + 0.2, '2026-05-01'), mv('z', 0, '2026-05-01')]))).toEqual([])
  })

  it('suma lo que ha salido a cuentas que no se ven, sin contar lo que tiene el otro lado', () => {
    const ms = [
      mv('fuera', -900, '2026-03-01'),
      mv('otro', -20, '2026-04-01'),
      mv('sale', -300, '2026-04-02'),
      mv('entra', 300, '2026-04-04'),
      mv('vuelve', 100, '2026-05-01'),
      mv('ahorro', -500, '2026-05-01', 'aho'),
      // Empezó antes del periodo y llega dentro: no falta nada.
      mv('antes', -70, '2025-12-30'),
      mv('llega', 70, '2026-01-02'),
      mv('viejo', -999, '2025-06-01'),
    ]
    const { net, items } = awayTransfers(ms, 'tras', '2026-01-01')
    expect(net).toBe(-820)
    expect(ids(items)).toEqual(['fuera', 'vuelve', 'otro'])
    expect(awayTransfers(ms, undefined, '2026-01-01')).toEqual({ net: 0, items: [] })
  })
})

describe('a dónde va lo que se aparta', () => {
  const cat = (id: string, name: string): Category => ({ id, name, kind: 'transfer', parentId: null, color: '#3987e5', icon: 'X', order: 0 })
  const cats = [cat('tras', 'Traspasos entre mis cuentas'), cat('aho', 'Ahorro e inversión'), cat('piso', 'Entrada del piso'), cat('dev', 'Compras devueltas')]
  const t = (amount: number, categoryId: string) => ({ amount, categoryId, kind: 'transfer' as const })
  const say = (...ms: ReturnType<typeof t>[]) => asidePhrase(asideOf(ms, cats), (v) => `${v} €`)

  it('separa el ahorro de lo que solo cambia de cuenta', () => {
    expect(asideOf([t(-500, 'aho'), t(-100, 'piso'), t(-300, 'tras'), t(80, 'tras'), t(-20, 'dev')], cats)).toEqual({ savings: 600, own: 220 })
    expect(say(t(-500, 'aho'), t(-300, 'tras'))).toBe('500 € a ahorro y 300 € a otras cuentas tuyas')
    expect(say(t(-500, 'aho'), t(200, 'tras'))).toBe('500 € a ahorro y 200 € de otras cuentas tuyas')
    // Si todo va al mismo sitio, la cifra ya está puesta.
    expect(say(t(-500, 'aho'))).toBe('A ahorro')
    expect(say(t(50, 'aho'))).toBe('De ahorro')
    expect(say(t(-300, 'tras'), t(300, 'tras'))).toBeUndefined()
  })
})
