import { describe, expect, it } from 'vitest'
import { accountPhrase, accountsOverview, mirror, movedIn, natural, outflow, seenFrom } from './accounts'
import { applyFilters } from './aggregate'
import { DEFAULT_FILTERS, NO_ACCOUNT } from './period'
import { fromPocket } from './transfers'
import { alreadyBrought, bankIbans, destinations, findLinks, lostLinks, ownWords, recogniser, signOf, transferCategory } from './virtual'
import type { Account, BankLink, Category, Movement } from './types'

// IBAN de ejemplo (ISO 13616 y los del registro de SWIFT): no son de nadie.
const ES = 'ES9121000418450200051332'
const GB = 'GB82WEST12345698765432'
const DE = 'DE89370400440532013000'

/** El 10 de enero a mediodía se dijo cuánto había. */
const AT = new Date(2027, 0, 10, 12).getTime()
const acc = (p: Partial<Account> & { id: string }): Account => ({ name: p.id, kind: 'other', color: '#000000', order: 1, ...p })
const bank = (id: string, iban: string): Account => acc({ id, kind: 'bank', bank: { iban, currency: 'EUR' } as BankLink })
const banco = bank('banco', ES)
const otro = bank('otro', DE)
const hucha = acc({ id: 'hucha', name: 'Hucha Norte', opening: 1000, balanceAt: AT, saving: true, match: { ibans: [GB] } })
const cartera = acc({ id: 'cartera', kind: 'cash', opening: 50, balanceAt: AT, match: { words: ['cajero'] } })

const cats: Category[] = [
  { id: 'tras', name: 'Traspasos entre mis cuentas', kind: 'transfer' },
  { id: 'aho', name: 'Ahorro e inversión', kind: 'transfer' },
  { id: 'dev', name: 'Compras devueltas', kind: 'transfer' },
  { id: 'sin', name: 'Sin clasificar', kind: 'expense' },
  { id: 'sup', name: 'Supermercado', kind: 'expense' },
].map((c, order) => ({ ...c, kind: c.kind as Category['kind'], parentId: null, color: '#3987e5', icon: 'X', order }))

let n = 0
const mv = (date: string, amount: number, concept: string, p: Partial<Movement> = {}): Movement => ({
  id: `m${++n}`,
  date,
  amount,
  kind: 'transfer',
  concept,
  conceptKey: concept.toLowerCase(),
  categoryId: 'tras',
  tags: [],
  source: 'bank',
  createdAt: new Date(`${date}T23:00:00`).getTime(),
  accountId: 'banco',
  ...p,
})
const to = (account: string) => ({ details: { peer: { account } } })

describe('un traspaso cuenta en las dos cuentas', () => {
  const ms = [
    mv('2027-01-05', -300, 'A la hucha', { peerAccountId: 'hucha' }),
    // Ese mismo día: lo que trae el banco, aunque llegue luego, ya se veía en el saldo; lo que se apunta después, no.
    mv('2027-01-10', -40, 'A la hucha', { peerAccountId: 'hucha', createdAt: AT + 1 }),
    mv('2027-01-10', -60, 'De la cartera', { peerAccountId: 'hucha', createdAt: AT + 1, accountId: 'cartera', source: 'manual' }),
    mv('2027-01-12', -200, 'A la hucha', { peerAccountId: 'hucha' }),
    mv('2027-01-20', 50, 'De la hucha', { peerAccountId: 'hucha' }),
    mv('2027-01-21', 1.5, 'Intereses', { kind: 'income', source: 'manual', accountId: 'hucha' }),
    // Ya no es un traspaso: deja de contar allí.
    mv('2027-01-22', -99, 'Cena', { kind: 'expense', categoryId: 'sup', peerAccountId: 'hucha' }),
  ]

  it('el saldo sube solo con lo de después de decir cuánto había', () => {
    const o = accountsOverview([banco, hucha], ms, '2027-01', 'EUR').byId.get('hucha')!
    expect(o.balance).toBe(1000 + 60 + 200 - 50 + 1.5)
    // Lo del mes, entero: es lo que ha pasado en la cuenta.
    expect(o).toMatchObject({ in: 300 + 40 + 60 + 200 + 1.5, out: 50, count: 6 })
    expect(movedIn(hucha, ms)).toBe(211.5)
    // Lo que apuntas tú después cuenta aunque sea de antes: si no estuviera, no lo apuntarías.
    const yesterday = { peerAccountId: 'hucha', accountId: 'cartera' }
    expect(movedIn(hucha, [mv('2027-01-09', -7, 'Ayer', { ...yesterday, source: 'manual', createdAt: AT + 1 })])).toBe(7)
    expect(movedIn(hucha, [mv('2027-01-09', -7, 'Ayer', { ...yesterday, source: 'import', createdAt: AT + 1 })])).toBe(0)
    // Sin saber cuándo se dijo, todo lo enlazado se da por incluido.
    expect(movedIn({ id: 'hucha' }, ms)).toBe(1.5)
  })

  it('mirando solo esa cuenta se ve al revés; con las dos, como en el banco', () => {
    const see = (...accountIds: string[]) => applyFilters(ms, { ...DEFAULT_FILTERS, accountIds }, cats, '2027-01-31').map((m) => m.amount)
    expect(see('hucha')).toEqual([300, 40, 60, 200, -50, 1.5])
    expect(see('banco')).toEqual([-300, -40, -200, 50, -99])
    expect(see('banco', 'cartera', 'hucha')).toEqual(ms.map((m) => m.amount))
    expect(see()).toEqual(ms.map((m) => m.amount))
    // El filtro de lo que entra, también desde ella.
    const entra = { ...DEFAULT_FILTERS, accountIds: ['hucha'], fine: { flow: 'in' as const, repeat: 'once' as const } }
    expect(applyFilters(ms, entra, cats, '2027-01-31').map((m) => m.amount)).toEqual([60, 1.5])
  })

  it('se dice de dónde a dónde va, se mire desde donde se mire', () => {
    const name = (id: string) => ({ banco: 'Banco', hucha: 'Hucha Norte' })[id]
    expect(accountPhrase(ms[0], name)).toBe('Banco → Hucha Norte')
    expect(accountPhrase(mirror(ms[0]), name)).toBe('Banco → Hucha Norte')
    expect(accountPhrase(ms[4], name)).toBe('Hucha Norte → Banco')
    expect(accountPhrase(ms[6], name)).toBe('Banco')
    expect(accountPhrase({ kind: 'expense', amount: -1 }, name)).toBeUndefined()
    expect(mirror(mirror(ms[0]))).toEqual({ ...ms[0], mirrored: false })
  })
})

describe('reconocer con qué cuenta es', () => {
  const find = recogniser([banco, otro, hucha, cartera])
  const who = (m: Movement) => {
    const r = find(m)
    return r && [r.account.id, r.sure]
  }

  it('por el IBAN del otro lado, venga en su campo o escrito en el texto', () => {
    expect(who(mv('2027-01-12', -200, 'Ana López', to(GB)))).toEqual(['hucha', true])
    expect(who(mv('2027-01-12', -200, `Transferencia a ${GB}`))).toEqual(['hucha', true])
    expect(who(mv('2027-01-12', -200, 'Ana López', { bankText: 'TRF GB82 WEST 1234 5698 7654 32 AHORRO' }))).toEqual(['hucha', true])
    // También entre las conectadas, y nunca con la propia cuenta.
    expect(who(mv('2027-01-12', -200, 'Ana López', to(DE)))).toEqual(['otro', true])
    expect(who(mv('2027-01-12', -200, `De ${ES} a casa`))).toBeUndefined()
    expect(bankIbans([banco, hucha, otro])).toEqual([ES, DE])
  })

  it('o por lo que pone el concepto, si no se sabe a qué cuenta va', () => {
    expect(who(mv('2027-01-12', -60, 'Reintegro cajero 24h'))).toEqual(['cartera', false])
    expect(who(mv('2027-01-12', -60, 'Cajeros del Sur SL'))).toEqual(['cartera', false])
    expect(who(mv('2027-01-12', -60, 'Comida'))).toBeUndefined()
    const both = recogniser([acc({ id: 'v', match: { ibans: [GB], words: ['ana lopez'] } })])
    expect(both(mv('2027-01-12', -60, 'Ana López'))?.sure).toBe(false)
    // Va a otra cuenta de esa misma persona: no es esta.
    expect(both(mv('2027-01-12', -60, 'Ana López', to(DE)))).toBeUndefined()
  })

  it('una archivada no recibe nada nuevo', () => {
    expect(recogniser([{ ...hucha, archived: true }])(mv('2027-01-12', -200, 'Ana López', to(GB)))).toBeUndefined()
  })

  it('a ahorro si es para ahorrar; otra categoría de traspaso, la que le pusiste, se queda', () => {
    const ids = { own: 'tras', savings: 'aho' }
    const c = (id: string) => cats.find((x) => x.id === id)
    expect(transferCategory(c('tras'), true, ids)).toBe('aho')
    expect(transferCategory(c('sin'), true, ids)).toBe('aho')
    expect(transferCategory(c('sin'), false, ids)).toBe('tras')
    expect(transferCategory(c('aho'), false, ids)).toBe('tras')
    expect(transferCategory(c('dev'), true, ids)).toBe('dev')
    expect(transferCategory(undefined, false, ids)).toBe('tras')
  })
})

describe('visto desde tu dinero disponible', () => {
  const pocket = { own: 'tras', refunds: ['dev'], saving: ['hucha', 'fondo'] }
  const see = (...ms: Movement[]) => fromPocket(ms, pocket)
  const mine = (date: string, amount: number, accountId: string, p: Partial<Movement> = {}) => mv(date, amount, 'Ahorro', { accountId, source: 'manual', ...p })

  it('a otra cuenta del día a día solo cambia de sitio, salvo que se mire desde una de las dos', () => {
    const ms = [
      mv('2027-01-12', -200, 'A Monzo', { peerAccountId: 'monzo' }),
      mv('2027-01-12', -50, 'A la hucha', { peerAccountId: 'hucha', categoryId: 'aho' }),
      // A una que no está aquí: de lo que se ve, sale.
      mv('2027-01-13', -30, 'A no sé dónde'),
    ]
    const seen = see(...ms)
    expect(seen.map(outflow)).toEqual([0, 50, 30])
    // Lo que no cambia es el mismo objeto, y sin nada que marcar, la misma lista.
    expect(seen[1]).toBe(ms[1])
    expect(fromPocket(ms, { ...pocket, own: '' })).toBe(ms)
    const from = (...ids: string[]) => outflow(seenFrom(seen[0], new Set(ids)))
    expect([from('banco'), from('monzo'), from('banco', 'monzo'), from('hucha')]).toEqual([200, -200, 0, 0])
  })

  it('lo apuntado en una de ahorro se mira desde fuera: lo que entra en ella se aparta y lo que sale vuelve', () => {
    const ms = [
      mine('2027-01-12', 50, 'hucha'),
      mine('2027-01-13', -20, 'hucha'),
      mine('2027-01-14', -5, 'hucha', { peerAccountId: 'monzo', categoryId: 'aho' }),
    ]
    const seen = see(...ms)
    expect(seen.map(outflow)).toEqual([50, -20, -5])
    expect(seen.map((m) => [m.accountId, m.peerAccountId])).toEqual([
      [undefined, 'hucha'],
      [undefined, 'hucha'],
      ['monzo', 'hucha'],
    ])
    expect(seen.map(natural)).toEqual(ms.map((m) => ({ ...m, mirrored: false })))
    // De una a otra no se ahorra más, tenga la categoría que tenga.
    expect(see(mine('2027-01-12', -50, 'hucha', { peerAccountId: 'fondo', categoryId: 'aho' })).map(outflow)).toEqual([0])
    // Un gasto en ella es un gasto.
    const spent = mine('2027-01-12', -5, 'hucha', { kind: 'expense', categoryId: 'sup' })
    expect(see(spent)[0]).toBe(spent)
    // Mirando solo esa cuenta, entra; sin cuenta no está.
    const only = (accountIds: string[]) => applyFilters(seen, { ...DEFAULT_FILTERS, accountIds }, cats, '2027-01-31').map((m) => m.amount)
    expect([only(['hucha']), only([NO_ACCOUNT]), only(['monzo'])]).toEqual([[50, -20, -5], [], [5]])
  })

  it('si el otro lado ya lo trajo un banco, cuenta una vez, y se ve entero desde cada cuenta', () => {
    const ms = [mv('2027-01-12', -50, 'Ana López', { categoryId: 'aho' }), mine('2027-01-14', 50, 'hucha')]
    const seen = see(...ms)
    expect(seen.map(outflow)).toEqual([50, 0])
    expect(seen[1]).toMatchObject({ amount: 50, accountId: 'hucha', still: 'banco' })
    const from = (...accountIds: string[]) => applyFilters(seen, { ...DEFAULT_FILTERS, accountIds }, cats, '2027-01-31').map(outflow)
    expect([from('banco'), from('hucha'), from('banco', 'hucha')]).toEqual([[50], [-50], [50, 0]])
    // Importado sin decir de qué cuenta: también es su otro lado.
    expect(see({ ...ms[0], accountId: undefined }, ms[1]).map(outflow)).toEqual([50, 0])
    // Ni lo que ya va a otra, ni lo devuelto, ni lo que pasó otro día.
    expect(see({ ...ms[0], peerAccountId: 'monzo' }, ms[1]).map(outflow)).toEqual([50, 50])
    expect(see({ ...ms[0], categoryId: 'dev' }, ms[1]).map(outflow)).toEqual([50, 50])
    expect(see({ ...ms[0], date: '2027-01-02' }, ms[1]).map(outflow)).toEqual([50, 50])
  })
})

describe('enlazar lo que ya está guardado', () => {
  it('por IBAN, cualquiera; por el texto, solo traspasos sin otro lado o lo que falta por clasificar', () => {
    const ms = [
      mv('2027-01-02', -200, 'Ana López', { ...to(GB), kind: 'expense', categoryId: 'sup' }),
      mv('2027-01-03', -60, 'Cajero 24h'),
      mv('2027-01-04', -70, 'Cajero 24h', { kind: 'expense', categoryId: 'sin' }),
      mv('2027-01-05', -80, 'Cajero 24h', { kind: 'expense', categoryId: 'sup' }),
      // El otro lado está en otra cuenta conectada: no iba al efectivo.
      mv('2027-01-06', -90, 'Cajero 24h'),
      mv('2027-01-07', 90, 'Ingreso', { accountId: 'otro' }),
      mv('2027-01-08', -10, 'Ya enlazado', { ...to(GB), peerAccountId: 'hucha' }),
      mv('2027-01-09', -15, 'Mal supuesto', { ...to(GB), peerAccountId: 'cartera', peerGuess: true }),
      mv('2027-01-09', -16, 'Lo dijiste tú', { ...to(GB), peerAccountId: 'cartera' }),
      mv('2027-01-09', 0, 'Nada', to(GB)),
    ]
    expect(findLinks(ms, [banco, otro, hucha, cartera], ['sin'])).toEqual([
      { id: ms[0].id, accountId: 'hucha', guess: false },
      { id: ms[1].id, accountId: 'cartera', guess: true },
      { id: ms[2].id, accountId: 'cartera', guess: true },
      { id: ms[7].id, accountId: 'hucha', guess: false },
    ])
  })

  it('si su otro lado ya está apuntado en esa cuenta, se dice cuál es: uno a uno, el más cercano', () => {
    const mano = mv('2027-01-05', 200, 'Ahorro de enero', { accountId: 'hucha', source: 'manual' })
    const ms = [mv('2027-01-02', -200, 'Ana López', to(GB)), mano, mv('2027-01-04', -200, 'Ana López', { ...to(GB), kind: 'expense', categoryId: 'sin' })]
    const [lejos, cerca] = [
      { id: ms[0].id, accountId: 'hucha', guess: false },
      { id: ms[2].id, accountId: 'hucha', guess: false, twin: mano.id },
    ]
    expect(findLinks(ms, [banco, hucha])).toEqual([lejos, cerca])
    // Aunque solo se pregunte por uno: el que le toca al otro no le vale.
    expect(findLinks(ms, [banco, hucha], [], new Set([ms[0].id]))).toEqual([lejos])
    expect(findLinks(ms, [banco, hucha], [], new Set([ms[2].id]))).toEqual([cerca])
    expect(findLinks([ms[0], { ...mano, date: '2027-01-08' }], [banco, hucha])).toEqual([lejos])
  })

  it('lo que ya se sabe no se repite, y lo que has cambiado tú no se toca', () => {
    const mano = mv('2027-01-05', 200, 'Ahorro', { accountId: 'hucha', source: 'manual' })
    const sale = mv('2027-01-05', -200, 'Ana López', { ...to(GB), twinId: mano.id })
    const find = (...ms: Movement[]) => findLinks(ms, [banco, hucha]).map(({ id, twin }) => [id, twin])
    expect(find(sale, mano)).toEqual([])
    // Si lo borras, el del banco vuelve a contar allí.
    expect(find(sale)).toEqual([[sale.id, undefined]])
    // Cada uno tiene su otro lado: el que ya lo es de uno no lo es de otro.
    const nuevo = mv('2027-01-05', -200, 'Ana López', to(GB))
    expect(find(sale, mano, nuevo)).toEqual([[nuevo.id, undefined]])
    // Dijiste que era un gasto: no vuelve a ser un traspaso, tuviera su otro lado apuntado o no.
    const spent = { kind: 'expense' as const, categoryId: 'sup' }
    expect(find({ ...sale, ...spent }, mano)).toEqual([])
    expect(find({ ...sale, ...spent })).toEqual([])
    expect(find({ ...nuevo, ...spent, peerAccountId: 'hucha' })).toEqual([])
  })

  it('lo importado de la otra cuenta vale como otro lado aunque aún no diga que es un traspaso, si lo dice el IBAN', () => {
    const csv = mv('2027-01-02', 60, 'Top-up', { accountId: 'hucha', source: 'import', kind: 'income', categoryId: 'sin' })
    const sale = mv('2027-01-02', -60, 'Ana López', to(GB))
    expect(findLinks([sale, csv], [banco, hucha])[0].twin).toBe(csv.id)
    expect(findLinks([sale, { ...csv, source: 'manual' }], [banco, hucha])[0].twin).toBeUndefined()
    const byText = mv('2027-01-02', -60, 'Cajero 24h')
    expect(findLinks([byText, { ...csv, accountId: 'cartera' }], [banco, cartera])[0].twin).toBeUndefined()
  })
})

describe('apuntar a mano lo que tu banco ya había traído', () => {
  const typed = (date: string, amount: number, accountId?: string, peerAccountId?: string) => ({ date, amount, accountId, peerAccountId })
  const sale = mv('2027-01-12', -200, 'Ana López')

  it('es el mismo traspaso: el de esa cuenta, ese importe y días cercanos', () => {
    const find = (t: ReturnType<typeof typed>, ...ms: Movement[]) => alreadyBrought(t, ms, ['sin'])?.id
    const t = typed('2027-01-14', -200, 'banco', 'hucha')
    expect(find(t, sale)).toBe(sale.id)
    expect(find(t, { ...sale, kind: 'expense', categoryId: 'sin' })).toBe(sale.id)
    // El más cercano, no el primero.
    expect(find(t, sale, { ...sale, id: 'cerca', date: '2027-01-14' })).toBe('cerca')
    // Otra cosa, otra cuenta, otro importe, otra semana o que ya dijiste que no iba a ninguna.
    for (const p of [{ kind: 'expense' as const, categoryId: 'sup' }, { accountId: 'otro' }, { amount: -201 }, { date: '2027-01-04' }, { peerAccountId: '' }])
      expect(find(t, { ...sale, ...p })).toBeUndefined()
    expect(find(t, { ...sale, source: 'manual' })).toBeUndefined()
    expect(find(t, { ...sale, source: 'manual', externalId: 'eb:1' })).toBe(sale.id)
    // Iba a otra de tus cuentas conectadas.
    expect(find(t, sale, mv('2027-01-13', 200, 'De Ana', { accountId: 'otro' }))).toBeUndefined()
  })

  it('si ya se sabía que iba allí, solo el de ese día: otro igual es otro', () => {
    const linked = { ...sale, peerAccountId: 'hucha' }
    const find = (t: ReturnType<typeof typed>) => alreadyBrought(t, [linked], [])?.id
    expect(find(typed('2027-01-12', -200, 'banco', 'hucha'))).toBe(sale.id)
    expect(find(typed('2027-01-13', -200, 'banco', 'hucha'))).toBeUndefined()
    expect(find(typed('2027-01-12', -200, 'banco', 'cartera'))).toBeUndefined()
    // «De otra cuenta a la hucha» dice lo mismo desde ella.
    expect(find(typed('2027-01-12', 200, 'hucha'))).toBe(sale.id)
    expect(find(typed('2027-01-12', -200, 'hucha'))).toBeUndefined()
    expect(find(typed('2027-01-13', 200, 'hucha'))).toBeUndefined()
  })
})

describe('dejar de reconocer', () => {
  it('se sueltan los que solo estaban por lo que has quitado; los que asociaste tú se quedan', () => {
    const before = { ...hucha, match: { ibans: [GB], words: ['norte'] } }
    const ms = [
      mv('2027-02-01', -10, 'Ana López', { ...to(GB), peerAccountId: 'hucha' }),
      mv('2027-02-02', -10, 'Hucha norte', { peerAccountId: 'hucha', peerGuess: true }),
      mv('2027-02-03', -10, 'Otra cosa', { peerAccountId: 'hucha' }),
      mv('2027-02-04', -10, 'Cajero', { peerAccountId: 'cartera', peerGuess: true }),
    ]
    const lost = (match: Account['match']) => lostLinks(ms, [banco, { ...before, match }, cartera], before).map((id) => ms.findIndex((m) => m.id === id))
    expect(lost({ words: ['norte'] })).toEqual([0])
    expect(lost({ ibans: [GB] })).toEqual([1])
    expect(lost(undefined)).toEqual([0, 1])
    expect(lost(before.match)).toEqual([])
  })

  it('un movimiento enseña a reconocer su cuenta: por el IBAN y, si no se sabe, por lo que pone', () => {
    expect(signOf(mv('2027-02-01', -10, 'Ana López', to(GB)))).toEqual({ iban: GB })
    expect(signOf(mv('2027-02-01', -10, 'Broker Delta 0012345'))).toEqual({ words: 'broker delta' })
    expect(signOf(mv('2027-02-01', -10, 'Transferencia'))).toEqual({})
  })

  it('de lo que pone, lo suyo: nunca lo que pondría cualquier otro traspaso', () => {
    const says: [string, string | undefined][] = [
      ['Transferencia a Ana López', 'ana lopez'],
      ['To Ana García', 'ana garcia'],
      ['Pago B100', 'b100'],
      ['Traspaso a mi hucha del viaje', 'hucha del viaje'],
      ['Ahorro mes de enero', 'ahorro'],
      ['Revolut**1234* Dublin 0000', 'revolut'],
      ['Trade Republic 0012345', 'trade republic'],
      ['Move to save', 'move to save'],
      ['Cajero 24h Zurbalejos', 'cajero'],
      ['Transferencia', undefined],
      ['Transferencia emitida inmediata', undefined],
      ['Orden de traspaso', undefined],
      ['Traspaso entre mis cuentas', undefined],
      ['Top-up by *1234', undefined],
      ['Transf. 0012345', undefined],
    ]
    for (const [concept, words] of says) {
      expect(ownWords(concept), concept).toBe(words)
      // Siempre se reconoce a sí mismo.
      const v = acc({ id: 'v', match: { words: words ? [words] : [] } })
      expect(!!recogniser([v])(mv('2027-02-01', -10, concept)), concept).toBe(!!words)
    }
  })
})

describe('a dónde mandas dinero y la app no lo ve', () => {
  it('junta los traspasos por cuenta de destino, sin los que ya tienen su otro lado', () => {
    const ms = [
      mv('2027-01-02', -200, 'Ana López', { details: { peer: { name: 'Ana López', account: GB, bank: 'MONZGB2L' } } }),
      mv('2027-02-02', -200, 'Ana López Ahorro', { details: { peer: { name: 'Ana López', account: GB, bank: 'MONZGB2L' } } }),
      mv('2027-02-10', 50, 'Ana López', { details: { peer: { name: 'Ana López', account: GB, bank: 'MONZGB2L' } } }),
      mv('2027-01-05', -30, 'Broker Delta', { categoryId: 'aho' }),
      mv('2027-02-05', -30, 'Traspaso Broker Delta', { categoryId: 'aho' }),
      // Con su otro lado en otra cuenta tuya, devueltas, a una cuenta conectada, ya enlazado o escrito en una tuya: no.
      mv('2027-01-06', -90, 'Ana López'),
      mv('2027-01-07', 90, 'Ana López', { accountId: 'otro' }),
      mv('2027-01-08', -12, 'Tienda', { categoryId: 'dev' }),
      mv('2027-01-08', -13, 'Ana López', to(DE)),
      mv('2027-01-08', -14, 'Ana López', { peerAccountId: 'hucha' }),
      mv('2027-01-08', -15, 'Cajero'),
      mv('2027-01-08', 15, 'Del cajero', { accountId: 'cartera', source: 'manual' }),
    ]
    expect(destinations(ms, [banco, otro, hucha, cartera], cats)).toEqual([
      {
        key: GB,
        label: 'Monzo · GB82 •••• 5432',
        bank: 'Monzo',
        holder: 'Ana López',
        iban: GB,
        words: undefined,
        ids: [ms[0].id, ms[1].id, ms[2].id],
        net: -350,
        last: '2027-02-10',
      },
      {
        key: 'broker delta',
        label: 'Traspaso Broker Delta',
        bank: undefined,
        holder: undefined,
        iban: undefined,
        words: 'broker delta',
        ids: [ms[3].id, ms[4].id],
        net: -60,
        last: '2027-02-05',
      },
    ])
  })

  describe('los que no traen IBAN, por lo que ponen los que sí', () => {
    const peer = (account: string) => ({ details: { peer: { name: 'Ana López', account } } })
    const ms = [
      // De antes de la 0.29: solo el concepto.
      mv('2026-03-02', -50, 'Broker Delta plan'),
      mv('2026-04-02', -50, 'Transferencia Broker Delta plan 0099'),
      // Tu nombre a secas lo ponen los de todas tus cuentas, y esto puede ser un gasto de verdad.
      mv('2026-04-03', -10, 'Ana López'),
      mv('2026-04-04', -20, 'Viaje Zurba', { kind: 'expense', categoryId: 'sin' }),
      mv('2026-04-05', -7, 'Plimo'),
      mv('2027-01-02', -50, 'Broker Delta plan', peer(GB)),
      mv('2027-01-03', -10, 'Ana López', peer(GB)),
      mv('2027-01-04', -20, 'Viaje Zurba', peer(GB)),
      // Lo mismo, a dos sitios: no se sabe a cuál iba el de antes.
      mv('2027-01-05', -7, 'Plimo', peer(GB)),
      mv('2027-01-06', -7, 'Plimo', peer('NL91ABNA0417164300')),
    ]
    const ids = (...i: number[]) => i.map((x) => ms[x].id)
    const v = acc({ id: 'v', match: { ibans: [GB] } })

    it('son el mismo destino', () => {
      const found = destinations(ms, [banco], cats)
      expect(found.map((d) => d.ids)).toEqual([ids(0, 1, 5, 6, 7, 8), ids(2), ids(4), ids(9)].sort((a, b) => b.length - a.length))
      expect(found[0]).toMatchObject({ key: GB, iban: GB, words: undefined, net: -187, last: '2027-01-05' })
    })

    it('y van a la misma cuenta; si se le quita el IBAN, se sueltan también', () => {
      const links = findLinks(ms, [banco, v], ['sin'])
      expect(links.filter((l) => l.guess).map((l) => l.id)).toEqual(ids(0, 1))
      expect(links.filter((l) => !l.guess).map((l) => l.id)).toEqual(ids(5, 6, 7, 8))
      const linked = ms.map((m) => {
        const l = links.find((x) => x.id === m.id)
        return l ? { ...m, peerAccountId: 'v', peerGuess: l.guess || undefined } : m
      })
      expect(lostLinks(linked, [banco, { ...v, match: undefined }], v)).toEqual(ids(0, 1, 5, 6, 7, 8))
      expect(lostLinks(linked, [banco, v], v)).toEqual([])
    })

    it('los de una cuenta conectada no son de una que falte', () => {
      const mine = mv('2026-05-01', -30, 'Recarga Trinco')
      const known = mv('2027-01-08', -30, 'Recarga Trinco', to(DE))
      expect(destinations([mine, known], [banco, otro], cats)).toEqual([])
    })
  })

  it('con lo que propone se reconocen los mismos', () => {
    const ms = ['To Ana Gil', 'Transferencia Ana Gil 0012345', 'Hucha Norte 2027'].map((c) => mv('2027-01-02', -20, c))
    for (const d of destinations(ms, [banco], cats)) {
      const v = acc({ id: 'v', match: { words: [d.words!] } })
      expect(
        findLinks(ms, [banco, v]).map((l) => l.id),
        d.label,
      ).toEqual(expect.arrayContaining(d.ids))
    }
  })
})
