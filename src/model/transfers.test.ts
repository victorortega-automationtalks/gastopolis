import { describe, expect, it } from 'vitest'
import { asideOf, asidePhrase, awayTransfers, oneSided, otherSide, unpaired } from './transfers'
import type { Category } from './types'

const mv = (id: string, amount: number, date: string, categoryId = 'tras', peerAccountId?: string) => ({
  id,
  amount,
  date,
  categoryId,
  kind: 'transfer' as const,
  accountId: 'banco',
  peerAccountId,
})
const ids = (ms: { id: string }[]) => ms.map((m) => m.id)

describe('traspasos sin pareja', () => {
  it('cada importe empareja una sola vez con el contrario más cercano', () => {
    const [a, b, c] = [mv('a', -50, '2026-05-01'), mv('b', -50, '2026-05-10'), mv('c', 50, '2026-05-11')]
    expect(ids(unpaired([a, b, c]))).toEqual(['a'])
    expect(ids(unpaired([c, b, a]))).toEqual(['a'])
    // Céntimos de coma flotante, y uno a cero que no cuenta.
    expect(ids(unpaired([mv('x', -0.3, '2026-05-01'), mv('y', 0.1 + 0.2, '2026-05-01'), mv('z', 0, '2026-05-01')]))).toEqual([])
  })

  it('los dos lados de un traspaso están en cuentas distintas y en días cercanos', () => {
    const [sale, entra] = [mv('sale', -50, '2026-05-10'), { ...mv('entra', 50, '2026-05-12'), accountId: 'otro' }]
    const alone = (a: object, b: object) =>
      ids(
        oneSided([
          { ...sale, ...a },
          { ...entra, ...b },
        ]),
      )
    expect(alone({}, {})).toEqual([])
    expect(alone({}, { date: '2026-05-16' })).toEqual(['sale', 'entra'])
    // Lo que mandas a la hucha y vuelve no es un traspaso de la cuenta a sí misma.
    expect(alone({}, { accountId: 'banco' })).toEqual(['sale', 'entra'])
    expect(alone({ accountId: undefined }, { accountId: undefined })).toEqual([])
  })

  it('suma lo que ha salido a cuentas que no se ven, sin contar lo que tiene el otro lado', () => {
    const ms = [
      mv('fuera', -900, '2026-03-01'),
      mv('otro', -20, '2026-04-01'),
      mv('sale', -300, '2026-04-02'),
      { ...mv('entra', 300, '2026-04-04'), accountId: 'otro' },
      mv('vuelve', 100, '2026-05-01'),
      mv('ahorro', -500, '2026-05-01', 'aho'),
      // Va a una cuenta virtual: se sabe dónde está.
      mv('virtual', -400, '2026-05-02', 'tras', 'monzo'),
      // Empezó antes del periodo y llega dentro: no falta nada.
      mv('antes', -70, '2025-12-30'),
      { ...mv('llega', 70, '2026-01-02'), accountId: 'otro' },
      mv('viejo', -999, '2025-06-01'),
    ]
    const { net, items } = awayTransfers(ms, 'tras', '2026-01-01')
    expect(net).toBe(-820)
    expect(ids(items)).toEqual(['fuera', 'vuelve', 'otro'])
    expect(awayTransfers(ms, undefined, '2026-01-01')).toEqual({ net: 0, items: [] })
  })
})

describe('el otro lado de un traspaso', () => {
  const at = (id: string, amount: number, date: string, accountId: string, p: object = {}) => ({ ...mv(id, amount, date), accountId, ...p })
  it('el del mismo importe en otra de tus cuentas, el más cercano', () => {
    const ms = [at('a', -50, '2026-05-01', 'uno'), at('b', 50, '2026-05-02', 'dos'), at('c', 50, '2026-05-05', 'tres'), at('d', -50.01, '2026-05-02', 'dos')]
    expect([otherSide(ms[0], ms)?.id, otherSide(ms[1], ms)?.id]).toEqual(['b', 'a'])
    expect(otherSide(ms[2], ms)).toBeUndefined()
    expect(otherSide(ms[3], ms)).toBeUndefined()
  })

  it('si se sabe cuál es, ese, aunque haya otro igual más cerca', () => {
    const sent = at('a', -50, '2026-05-01', 'banco', { twinId: 'hucha1' })
    const ms = [sent, at('b', -50, '2026-05-01', 'banco'), at('monzo1', 50, '2026-05-01', 'monzo'), at('hucha1', 50, '2026-05-03', 'hucha')]
    expect(ms.map((m) => otherSide(m, ms)?.id)).toEqual(['hucha1', 'monzo1', 'b', 'a'])
    // Si uno de los dos ya no cuadra, vuelve a mirarse.
    const [, ...rest] = ms
    expect(otherSide({ ...sent, amount: -51 }, [{ ...sent, amount: -51 }, ...rest])).toBeUndefined()
  })

  it('ni en la misma cuenta, ni si ya se sabe a cuál va, ni si no es un traspaso', () => {
    const ms = [at('a', -50, '2026-05-01', 'uno'), at('b', 50, '2026-05-02', 'uno')]
    expect(otherSide(ms[0], ms)).toBeUndefined()
    const linked = at('a', -50, '2026-05-01', 'uno', { peerAccountId: 'hucha' })
    const back = at('b', 50, '2026-05-02', 'dos')
    expect([otherSide(linked, [linked, back]), otherSide(back, [linked, back])]).toEqual([undefined, undefined])
    const spent = { ...at('a', -50, '2026-05-01', 'uno'), kind: 'expense' as const }
    expect(otherSide(spent, [spent, back])).toBeUndefined()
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
