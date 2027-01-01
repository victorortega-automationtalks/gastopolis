import { describe, expect, it } from 'vitest'
import { autoContext } from '../model/autocat'
import { compileRules } from '../model/rules'
import type { Category, Movement, Rule } from '../model/types'
import { ebClient, EbError, parseCallback, type EbRequest, type EbTransaction } from './enablebanking'
import {
  cleanConcept,
  consentState,
  offeredAccounts,
  consentLimit,
  consentUntil,
  detailsFrom,
  fetchRange,
  fit,
  suggestSyncFrom,
  internalTransfers,
  isDue,
  manualSync,
  syncPhrase,
  maskIban,
  pendingOf,
  reconcile,
  toDrafts,
  type Categorizer,
  categorize,
} from './sync'

const DAY = 86_400_000
const cat = (id: string, kind: Category['kind']): Category => ({ id, name: id, kind, parentId: null, color: '#888888', icon: 'Circle', order: 0 })
const categories = [cat('super', 'expense'), cat('sin', 'expense'), cat('otros-ing', 'income'), cat('nomina', 'income'), cat('traspasos', 'transfer')]
const mv = (p: Partial<Movement> & Pick<Movement, 'id' | 'date' | 'amount'>): Movement => ({
  kind: p.amount < 0 ? 'expense' : 'income',
  concept: 'x',
  conceptKey: 'x',
  categoryId: p.amount < 0 ? 'super' : 'nomina',
  tags: [],
  source: 'manual',
  createdAt: 0,
  ...p,
})
const tx = (p: Partial<EbTransaction> & { amount: string; dir?: 'CRDT' | 'DBIT' }): EbTransaction => ({
  booking_date: '2026-10-10',
  transaction_amount: { amount: p.amount, currency: 'EUR' },
  credit_debit_indicator: p.dir ?? 'DBIT',
  status: 'BOOK',
  ...p,
})

describe('sincronización: cuándo y qué pedir', () => {
  it('la primera vez pide hasta dos años; después, solo desde unos días antes de lo ya traído', () => {
    expect(fetchRange({}, '2026-10-19')).toEqual({ dateFrom: '2024-10-19', dateTo: '2026-10-19' })
    // Seis meses ya en casa: solo la última semana larga, no todo otra vez.
    expect(fetchRange({ syncedThrough: '2026-10-15' }, '2026-10-19')).toEqual({ dateFrom: '2026-10-08', dateTo: '2026-10-19' })
  })

  it('nunca pide antes de «traer desde», ni la primera vez ni después', () => {
    expect(fetchRange({ syncFrom: '2026-10-01' }, '2026-10-19')).toEqual({ dateFrom: '2026-10-01', dateTo: '2026-10-19' })
    // El solape de 7 días tampoco cruza esa fecha.
    expect(fetchRange({ syncFrom: '2026-10-10', syncedThrough: '2026-10-12' }, '2026-10-19').dateFrom).toBe('2026-10-10')
    expect(fetchRange({ syncFrom: '2026-01-01', syncedThrough: '2026-10-15' }, '2026-10-19').dateFrom).toBe('2026-10-08')
  })

  it('una sola vez, vuelve a leer lo reciente para completar los datos que antes no se guardaban', () => {
    const before = { syncedThrough: '2026-10-15' }
    expect(detailsFrom(before, '2026-10-19')).toBe('2026-07-22')
    expect(detailsFrom({ ...before, detailed: true }, '2026-10-19')).toBeUndefined()
    // Ni antes de «traer desde», ni si no hay nada que ganar, ni en una cuenta recién conectada (ya se lee entera).
    expect(detailsFrom({ ...before, syncFrom: '2026-09-01' }, '2026-10-19')).toBe('2026-09-01')
    expect(detailsFrom({ ...before, syncFrom: '2026-10-10' }, '2026-10-19')).toBeUndefined()
    expect(detailsFrom({}, '2026-10-19')).toBeUndefined()
  })

  it('propone traer del banco desde el día siguiente a lo último importado o apuntado (sin contar efectivo ni lo del banco)', () => {
    const ms = [
      { date: '2026-09-30', source: 'import' as const },
      { date: '2026-10-05', source: 'manual' as const, accountId: 'cartera' },
      { date: '2026-10-15', source: 'bank' as const, accountId: 'bbva' },
      { date: '2026-09-20', source: 'manual' as const },
    ]
    expect(suggestSyncFrom(ms)).toBe('2026-10-01')
    expect(suggestSyncFrom([{ date: '2026-10-15', source: 'bank' as const }])).toBeUndefined()
  })

  it('se sincroniza sola cada X horas (6 como mínimo) y nunca con el permiso caducado', () => {
    const now = Date.parse('2026-10-19T12:00:00Z')
    const valid = new Date(now + 30 * DAY).toISOString()
    expect(isDue({ validUntil: valid }, now, 6)).toBe(true)
    expect(isDue({ validUntil: valid, lastSyncAt: now - 2 * 3_600_000 }, now, 1)).toBe(false)
    expect(isDue({ validUntil: valid, lastSyncAt: now - 7 * 3_600_000 }, now, 6)).toBe(true)
    expect(isDue({ validUntil: new Date(now - 1000).toISOString() }, now, 6)).toBe(false)
  })

  it('sincronizar a mano: una vez al día por cuenta', () => {
    const now = Date.parse('2026-10-19T12:00:00Z')
    const valid = new Date(now + 30 * DAY).toISOString()
    expect(manualSync({ validUntil: valid }, now)).toEqual({ ok: true })
    expect(manualSync({ validUntil: valid, manualSyncAt: now - 3_600_000 }, now)).toEqual({ ok: false, nextAt: now + 23 * 3_600_000 })
    expect(manualSync({ validUntil: valid, manualSyncAt: now - DAY }, now).ok).toBe(true)
    expect(manualSync({ validUntil: new Date(now - 1000).toISOString() }, now).ok).toBe(false)
  })

  it('dice lo que ha llegado y lo que era con una cuenta virtual', () => {
    expect(syncPhrase([])).toBe('0 movimientos nuevos')
    expect(syncPhrase([{ added: 1 }, { added: 0, virtual: 0 }])).toBe('1 movimiento nuevo')
    expect(syncPhrase([{ added: 9, virtual: 1 }, { added: 3 }])).toBe('12 movimientos nuevos · 1 traspaso con tus cuentas virtuales')
    expect(
      syncPhrase([
        { added: 9, virtual: 1 },
        { added: 3, virtual: 2 },
      ]),
    ).toBe('12 movimientos nuevos · 3 traspasos con tus cuentas virtuales')
  })

  it('avisa una semana antes de que caduque el permiso', () => {
    const now = Date.parse('2026-10-19T12:00:00Z')
    expect(consentState({ validUntil: new Date(now + 30 * DAY).toISOString() }, now).state).toBe('ok')
    expect(consentState({ validUntil: new Date(now + 5 * DAY).toISOString() }, now)).toEqual({ state: 'expiring', daysLeft: 5 })
    expect(consentState({ validUntil: new Date(now - DAY).toISOString() }, now).state).toBe('expired')
    // Lo máximo que deje el banco, con 180 días de tope.
    // Un día menos del máximo: pedir justo 180 días lo rechaza el banco si el reloj va adelantado.
    expect(Date.parse(consentUntil(now, 365 * 86_400)) - now).toBe(179 * DAY)
    expect(Date.parse(consentUntil(now, 15_552_000)) - now).toBe(179 * DAY)
    expect(Date.parse(consentUntil(now)) - now).toBe(89 * DAY)
    expect(Date.parse(consentUntil(now, 3600)) - now).toBe(DAY)
    expect(consentLimit('[WRONG_REQUEST_PARAMETERS] ASPSP does not support consent validity more than 7776000 seconds in the future')).toBe(7_776_000)
    expect(consentLimit('otra cosa')).toBeUndefined()
  })
})

describe('sincronización: del banco a movimientos', () => {
  it('limpia los conceptos que mandan los bancos españoles', () => {
    expect(cleanConcept('COMPRA TARJ. 5402XXXXXXXX1234 MERCADONA S.A.')).toBe('Mercadona S.A.')
    expect(cleanConcept('PAGO MOVIL EN REPSOL ESTACION 123')).toBe('Repsol Estacion 123')
    expect(cleanConcept('TRANSFERENCIA RECIBIDA DE ACME SL NOMINA OCTUBRE')).toBe('Acme Sl Nomina Octubre')
    expect(cleanConcept('Bizum de Ana López')).toBe('Ana López')
    expect(cleanConcept('Spotify')).toBe('Spotify')
  })

  it('solo lo asentado; signo según cargo o abono; id del banco o una huella estable', () => {
    const drafts = toDrafts([
      tx({ amount: '12.50', entry_reference: 'R1', remittance_information: ['COMPRA TARJ. 1234XXXXXXXX9876 LIDL'] }),
      tx({ amount: '2000', dir: 'CRDT', transaction_id: 'T2', debtor: { name: 'ACME SL' }, remittance_information: ['NOMINA'] }),
      tx({ amount: '5', status: 'PDNG', entry_reference: 'R3' }),
      tx({ amount: '3.20', remittance_information: ['CAFE'] }),
      tx({ amount: '3.20', remittance_information: ['CAFE'] }),
    ])
    expect(drafts.map((d) => d.amount)).toEqual([-12.5, 2000, -3.2, -3.2])
    expect(drafts[0]).toMatchObject({ externalId: 'eb:R1', concept: 'Lidl', raw: 'COMPRA TARJ. 1234XXXXXXXX9876 LIDL' })
    expect(drafts[1].concept).toBe('Acme Sl Nomina')
    // Dos cafés iguales el mismo día son dos movimientos, y la huella no cambia al volver a pedirlos.
    expect(drafts[2].externalId).not.toBe(drafts[3].externalId)
    expect(toDrafts([tx({ amount: '3.20', remittance_information: ['CAFE'] })])[0].externalId).toBe(drafts[2].externalId)
  })

  const categorizer = (history: Movement[] = [], rules: Rule[] = []): Categorizer => ({
    rules: compileRules(rules, categories),
    categories,
    history,
    fallback: { expense: 'sin', income: 'otros-ing' },
  })

  it('no duplica: salta lo ya traído y enlaza lo apuntado a mano o importado; el efectivo nunca se toca', () => {
    const accounts = [
      { id: 'bbva', kind: 'bank' as const },
      { id: 'cash', kind: 'cash' as const },
    ]
    const existing = [
      mv({ id: 'ya', date: '2026-10-01', amount: -9.99, accountId: 'bbva', externalId: 'eb:R0' }),
      mv({ id: 'manual', date: '2026-10-09', amount: -12.5 }),
      mv({ id: 'efectivo', date: '2026-10-10', amount: -40, accountId: 'cash' }),
    ]
    const drafts = toDrafts([
      tx({ amount: '9.99', entry_reference: 'R0', booking_date: '2026-10-01' }),
      tx({ amount: '12.50', entry_reference: 'R1', remittance_information: ['LIDL'] }),
      tx({ amount: '40', entry_reference: 'R2', remittance_information: ['CAJERO'] }),
    ])
    const plan = reconcile(drafts, { id: 'bbva' }, existing, accounts, categorizer(), 0)
    expect(plan.skipped).toBe(1)
    // Lo apuntaste tú: se guarda también lo que pone el banco.
    expect(plan.linked).toEqual([{ id: 'manual', externalId: 'eb:R1', details: { text: 'LIDL' } }])
    // Los 40 € del cajero no son el gasto en efectivo (ese es de otra cuenta): entran nuevos.
    expect(plan.added.map((m) => m.externalId)).toEqual(['eb:R2'])
    expect(plan.added[0]).toMatchObject({ accountId: 'bbva', source: 'bank', amount: -40, kind: 'expense', categoryId: 'sin' })
    expect(plan.through).toBe('2026-10-10')
  })

  describe('reconocer lo ya traído', () => {
    const GB = 'GB82WEST12345698765432'
    const pay = (p: Partial<EbTransaction> = {}) => tx({ amount: '30', remittance_information: ['TRINCO'], ...p })
    const had = (p: Partial<Movement>) =>
      mv({ id: 'ya', date: '2026-10-10', amount: -30, concept: 'Trinco', conceptKey: 'trinco', source: 'bank', accountId: 'bbva', ...p })
    const run = (txs: EbTransaction[], existing: Movement[], newFrom?: string) =>
      fit(toDrafts(txs), { id: 'bbva' }, existing, [{ id: 'bbva', kind: 'bank' }], newFrom)

    it('solo se completan sus datos, una vez', () => {
      const rich = pay({ entry_reference: 'R1', creditor: { name: 'Trinco' }, creditor_account: { iban: GB } })
      const first = run([rich], [had({ externalId: 'eb:R1' })])
      expect(first).toMatchObject({ fresh: [], skipped: 1, updated: [{ id: 'ya', patch: { details: { peer: { name: 'Trinco', account: GB } } } }] })
      expect(first.updated[0].patch).not.toHaveProperty('externalId')
      const again = run([rich], [had({ externalId: 'eb:R1', details: first.updated[0].patch.details })])
      expect(again).toMatchObject({ updated: [], skipped: 1 })
      // Lo que ya no viene no se pierde.
      const merged = run([pay({ entry_reference: 'R1', merchant_category_code: '5812' })], [had({ externalId: 'eb:R1', details: { card: '1234' } })])
      expect(merged.updated[0].patch.details).toEqual({ card: '1234', mcc: '5812' })
    })

    it('aunque el banco le cambie el identificador', () => {
      // El de la operación no vale para reconocerla: cambia de una lectura a otra.
      const a = toDrafts([pay({ transaction_id: 'T1' })])[0]
      const b = toDrafts([pay({ transaction_id: 'T2' })])[0]
      expect(a.externalId).toBe(b.externalId)
      // Hasta la 0.28 se guardaba ese: se reconoce y se cambia por el estable.
      expect(run([pay({ transaction_id: 'T1' })], [had({ externalId: 'eb:T1' })])).toMatchObject({
        fresh: [],
        updated: [{ id: 'ya', patch: { externalId: a.externalId } }],
      })
      // Y si ya no es ni ese: el mismo día, importe y texto.
      expect(run([pay({ transaction_id: 'T9' })], [had({ externalId: 'eb:T1' })])).toMatchObject({ fresh: [], updated: [{ id: 'ya' }] })
      // Dos compras iguales el mismo día siguen siendo dos.
      expect(run([pay({ entry_reference: 'R1' }), pay({ entry_reference: 'R2' })], [had({ externalId: 'eb:R1' })]).fresh.map((d) => d.externalId)).toEqual([
        'eb:R2',
      ])
      expect(run([pay({ remittance_information: ['ZURBA'] })], [had({ externalId: 'eb:T1' })]).fresh).toHaveLength(1)
    })

    it('una referencia repetida en otra cuenta no es el mismo movimiento', () => {
      const other = had({ externalId: 'eb:R1', accountId: 'revolut', amount: -7 })
      expect(run([pay({ entry_reference: 'R1' })], [other]).fresh).toHaveLength(1)
      // La misma cuenta conectada dos veces: ahí sí coincide todo.
      expect(run([pay({ entry_reference: 'R1' })], [had({ externalId: 'eb:R1', accountId: 'vieja' })])).toMatchObject({ fresh: [], updated: [] })
    })

    it('al volver a conectar un banco, lo que se quedó sin cuenta vuelve a la suya', () => {
      expect(run([pay({ entry_reference: 'R1' })], [had({ externalId: 'eb:R1', accountId: undefined })]).updated).toEqual([
        { id: 'ya', patch: { accountId: 'bbva' } },
      ])
    })

    it('al releer lo antiguo no vuelve lo que borraste, y la misma línea dos veces es una', () => {
      const old = pay({ entry_reference: 'R0', booking_date: '2026-08-01' })
      expect(run([old, pay({ entry_reference: 'R1' })], [], '2026-10-01').fresh.map((d) => d.externalId)).toEqual(['eb:R1'])
      expect(run([pay({ entry_reference: 'R1' }), pay({ entry_reference: 'R1' })], [])).toMatchObject({ fresh: [{ externalId: 'eb:R1' }], skipped: 1 })
    })

    it('lo que aún no se ha asentado se enseña aparte', () => {
      const txs = [
        pay({ status: 'PDNG', booking_date: '2026-10-18' }),
        pay({ status: 'HOLD', booking_date: undefined, transaction_date: '2026-10-19', remittance_information: ['HOTEL ZURBA'] }),
        pay({ status: 'RJCT' }),
        pay(),
      ]
      expect(toDrafts(txs)).toHaveLength(1)
      expect(pendingOf(txs)).toEqual([
        { date: '2026-10-19', amount: -30, concept: 'Hotel Zurba' },
        { date: '2026-10-18', amount: -30, concept: 'Trinco' },
      ])
    })
  })

  it('a la misma cuenta o por el mismo recibo, la categoría de siempre aunque el texto cambie', () => {
    const peer = (account: string) => ({ peer: { account } })
    const rent = (id: string, date: string, categoryId = 'super') =>
      mv({ id, date, amount: -600, concept: `Zurba ${id}`, conceptKey: `zurba ${id}`, categoryId, source: 'bank', details: peer('ACC1') })
    const of = (history: Movement[], details: Movement['details'], amount = -600, concept = 'Otra cosa') =>
      categorize({ date: '2026-10-02', externalId: 'x', concept, amount, details }, categorizer(history)).id
    const twice = [rent('a', '2026-08-01'), rent('b', '2026-09-01')]
    expect(of(twice, peer('ACC1'))).toBe('super')
    // Con una sola vez no basta, ni si han ido a sitios distintos, ni en el otro sentido, ni a otra cuenta.
    expect(of([twice[0]], peer('ACC1'))).toBe('sin')
    expect(of([...twice, rent('c', '2026-07-01', 'nomina')], peer('ACC1'))).toBe('sin')
    expect(of(twice, peer('ACC1'), 600)).toBe('otros-ing')
    expect(of(twice, peer('ACC2'))).toBe('sin')
    // El mandato de un recibo es un contrato: con uno basta.
    const bill = mv({
      id: 'r',
      date: '2026-09-01',
      amount: -40,
      concept: 'Recibo 991',
      conceptKey: 'recibo 991',
      categoryId: 'super',
      details: { reference: 'M7', mandate: true },
    })
    expect(of([bill], { reference: 'M7', mandate: true }, -45, 'Adeudo 992')).toBe('super')
    expect(of([bill], { reference: 'M7' }, -45, 'Adeudo 992')).toBe('sin')
  })

  it('si el IBAN del otro lado es tuyo, es un traspaso ponga lo que ponga, y el tipo de comercio ayuda con lo demás', () => {
    const GB = 'GB82WEST12345698765432'
    const base = {
      ...categorizer([]),
      categories: [...categories, cat('restaurants', 'expense')],
      fallback: { expense: 'sin', income: 'otros-ing', transfer: 'traspasos' },
      auto: { ctx: autoContext([], [{ match: { ibans: [GB] } }]), ids: new Map([['restaurants', 'restaurants']]) },
    }
    const of = (details: Movement['details'], c: Categorizer = base) =>
      categorize({ date: '2026-10-02', externalId: 'x', concept: 'INV GESTZURBA SL', amount: -9, details }, c).id
    expect(of({ peer: { account: GB } })).toBe('traspasos')
    expect(of({ peer: { account: 'ES9121000418450200051332' } })).toBe('sin')
    expect(of({ mcc: '5812' })).toBe('restaurants')
    // Una regla tuya manda sobre el tipo de comercio, pero no convierte en gasto un traspaso entre tus cuentas.
    const rule = { id: 'r', name: 'r', matchType: 'contains' as const, pattern: 'gestzurba', enabled: true, priority: 0, set: { categoryId: 'super' } }
    const withRule = { ...base, rules: compileRules([rule], base.categories) }
    expect(of({ mcc: '5812' }, withRule)).toBe('super')
    expect(of({ peer: { account: GB } }, withRule)).toBe('traspasos')
  })

  it('un traspaso a una cuenta virtual por su IBAN no se empareja con otra cosa; si solo era una sospecha, manda el de verdad', () => {
    const sale = (p: Partial<Movement>) =>
      mv({
        id: 'sale',
        date: '2026-10-05',
        amount: -300,
        accountId: 'bbva',
        kind: 'transfer',
        categoryId: 'traspasos',
        peerAccountId: 'hucha',
        concept: 'Traspaso',
        ...p,
      })
    const entra = mv({ id: 'entra', date: '2026-10-06', amount: 300, accountId: 'revolut', kind: 'transfer', concept: 'Traspaso' })
    const pairs = (m: Movement) => internalTransfers([m, entra], new Set(['bbva', 'revolut']), autoContext([]))
    expect(pairs(sale({}))).toEqual([])
    expect(pairs(sale({ peerGuess: true }))).toEqual([['sale', 'entra']])
  })

  it('categoriza con las reglas, luego con el historial; lo que devuelve un comercio resta de donde fue la compra', () => {
    const rules: Rule[] = [
      { id: 'r', name: 'mercadona', matchType: 'contains', pattern: 'mercadona', set: { categoryId: 'super' }, priority: 0, enabled: true },
    ]
    const history = [
      mv({ id: 'h', date: '2026-09-01', amount: -30, concept: 'Zara', conceptKey: 'zara', categoryId: 'super' }),
      mv({ id: 'h2', date: '2026-09-01', amount: -60, concept: 'Lidl', conceptKey: 'lidl', categoryId: 'super' }),
    ]
    const drafts = toDrafts([
      tx({ amount: '50', entry_reference: 'A', remittance_information: ['MERCADONA'] }),
      tx({ amount: '20', entry_reference: 'B', remittance_information: ['ZARA'] }),
      tx({ amount: '20', dir: 'CRDT', entry_reference: 'C', remittance_information: ['ZARA'] }),
      // El banco lo escribe distinto que tú: sigue siendo el mismo comercio.
      tx({ amount: '31', entry_reference: 'D', remittance_information: ['COMPRA TARJ. 5402XXXXXXXX1234 LIDL SUPERMERCADOS S.A.U.'] }),
    ])
    const plan = reconcile(drafts, { id: 'bbva' }, history, [], categorizer(history, rules), 0)
    expect(plan.added.map((m) => [m.categoryId, m.amount])).toEqual([
      ['super', -50],
      ['super', -20],
      ['super', 20],
      ['super', -31],
    ])
    expect(plan.added[2]).toMatchObject({ kind: 'expense', amount: 20 })
  })

  it('un ingreso grande de donde compras no se da por devolución, y un pago entre personas no hereda por parecerse', () => {
    const history = [
      mv({ id: 'h', date: '2026-09-01', amount: -30, concept: 'Zurba', conceptKey: 'zurba', categoryId: 'super' }),
      mv({ id: 'h2', date: '2026-09-01', amount: 30, concept: 'INGRESO BIZUM', conceptKey: 'ingreso bizum', categoryId: 'nomina' }),
      mv({
        id: 'h3',
        date: '2026-09-01',
        amount: 30,
        concept: 'INGRESO BIZUM - Sin concepto',
        conceptKey: 'ingreso bizum - sin concepto',
        categoryId: 'nomina',
      }),
    ]
    const of = (concept: string, amount: number) => categorize({ date: '2026-10-02', externalId: 'x', concept, amount }, categorizer(history)).id
    expect(of('ZURBA', 1500)).toBe('otros-ing')
    expect(of('ZURBA', 25)).toBe('super')
    expect(of('INGRESO BIZUM - para el regalo', 9)).toBe('otros-ing')
    // «Sin concepto» no se parece a nada, ni a otro «Sin concepto».
    expect(of('INGRESO BIZUM - Sin concepto', 9)).toBe('otros-ing')
  })

  it('tras una devolución, lo siguiente que compras ahí es un gasto; y una compra no hereda un traspaso mal emparejado', () => {
    const cats = [...categories, { ...cat('dev', 'transfer'), name: 'Compras devueltas' }]
    const history = [
      mv({ id: 'a', date: '2026-09-05', amount: -30, concept: 'Zurba', conceptKey: 'zurba', categoryId: 'dev', kind: 'transfer' }),
      mv({ id: 'b', date: '2026-08-05', amount: -30, concept: 'Zurba', conceptKey: 'zurba', categoryId: 'super' }),
      mv({ id: 'c', date: '2026-08-05', amount: -8, concept: 'Trinco Musica', conceptKey: 'trinco musica', categoryId: 'traspasos', kind: 'transfer' }),
      mv({ id: 'd', date: '2026-08-05', amount: -8, concept: 'Bono Ahorro', conceptKey: 'bono ahorro', categoryId: 'traspasos', kind: 'transfer' }),
    ]
    const base = { ...categorizer(history), categories: cats, fallback: { expense: 'sin', income: 'otros-ing', transfer: 'traspasos' } }
    const of = (concept: string, amount = -9) => categorize({ date: '2026-10-02', externalId: 'x', concept, amount }, base).id
    expect(of('Zurba')).toBe('super')
    expect(of('Trinco Musica \\zurbalejos\\es2610012030')).toBe('sin')
    // Lo que sí puede ser un traspaso, sigue siéndolo.
    expect(of('Bono Ahorro 12')).toBe('traspasos')
  })

  it('un comercio nuevo no hereda la categoría de otro solo por empezar igual, y sí la nota de los iguales', () => {
    const note = { amount: -9, concept: 'Zurba Uno 1101', conceptKey: 'zurba uno 1101', categoryId: 'super', notes: 'Cuota del club' }
    const history = [
      mv({ id: 'h', date: '2026-09-01', amount: -30, concept: 'Madrid Zurba', conceptKey: 'madrid zurba', categoryId: 'super' }),
      mv({ id: 'n1', date: '2026-07-01', ...note }),
      mv({ id: 'n2', date: '2026-08-01', ...note }),
    ]
    const drafts = toDrafts([
      tx({ amount: '8', entry_reference: 'A', remittance_information: ['MADRID TRINCO'] }),
      tx({ amount: '9', entry_reference: 'B', remittance_information: ['COMPRA TARJ. 5402XXXXXXXX1234 ZURBA UNO 1202'] }),
    ])
    const [a, b] = reconcile(drafts, { id: 'bbva' }, history, [], categorizer(history), 0).added
    expect(a.categoryId).toBe('sin')
    expect(b).toMatchObject({ categoryId: 'super', notes: 'Cuota del club', bankText: 'COMPRA TARJ. 5402XXXXXXXX1234 ZURBA UNO 1202' })
  })

  it('Bizum: lo que dice el concepto gana a la categoría genérica del historial, pero no a una regla', () => {
    const cats = [...categories, { ...cat('bz', 'expense'), name: 'Bizum enviados' }, cat('gasolina', 'expense')]
    const history = [
      {
        date: '2026-01-01',
        tags: [],
        source: 'bank' as const,
        createdAt: 0,
        id: 'h',
        concept: 'PAGO BIZUM - gasolina',
        conceptKey: 'pago bizum - gasolina',
        amount: -5,
        kind: 'expense' as const,
        categoryId: 'bz',
      },
    ]
    const auto = {
      ctx: { selfTokens: [], payroll: new Set<string>(), work: new Set<string>() },
      ids: new Map([
        ['fuel', 'gasolina'],
        ['bizumOut', 'bz'],
      ]),
    }
    const base = { ...categorizer(history), categories: cats, auto }
    const of = (concept: string, c = base) => categorize({ date: '2026-01-02', externalId: 'x', concept, amount: -9 }, c).id
    expect(of('PAGO BIZUM - gasolina')).toBe('gasolina')
    expect(of('PAGO BIZUM - jeje')).toBe('bz')
    const rule = { id: 'r', name: 'r', matchType: 'contains' as const, pattern: 'bizum', enabled: true, priority: 0, set: { categoryId: 'bz' } }
    expect(of('PAGO BIZUM - gasolina', { ...base, rules: compileRules([rule], cats) })).toBe('bz')
  })

  it('lo que tu historial deja «sin clasificar» lo resuelve la clasificación automática; lo que elegiste tú, no', () => {
    const history = [
      mv({ id: 'h', date: '2026-09-01', amount: -30, concept: 'Repsol', conceptKey: 'repsol', categoryId: 'sin' }),
      mv({ id: 'h2', date: '2026-09-01', amount: -12, concept: 'Shell', conceptKey: 'shell', categoryId: 'super' }),
    ]
    const drafts = toDrafts([
      tx({ amount: '40', entry_reference: 'A', remittance_information: ['REPSOL'] }),
      tx({ amount: '15', entry_reference: 'B', remittance_information: ['SHELL'] }),
      tx({ amount: '9', entry_reference: 'C', remittance_information: ['CONCEPTO RARO'] }),
    ])
    const auto = { ctx: autoContext([]), ids: new Map([['fuel', 'gasolina']]) }
    const plan = reconcile(drafts, { id: 'bbva' }, history, [], { ...categorizer(history), categories: [...categories, cat('gasolina', 'expense')], auto }, 0)
    expect(plan.added.map((m) => m.categoryId)).toEqual(['gasolina', 'super', 'sin'])
  })

  it('detecta traspasos entre tus cuentas para que no cuenten como gasto e ingreso', () => {
    const ms = [
      mv({ id: 'sale', date: '2026-10-05', amount: -300, accountId: 'bbva' }),
      mv({ id: 'entra', date: '2026-10-06', amount: 300, accountId: 'revolut' }),
      mv({ id: 'otro', date: '2026-10-06', amount: 300, accountId: 'bbva' }),
      mv({ id: 'efectivo', date: '2026-10-05', amount: -300, accountId: 'cash' }),
    ]
    expect(internalTransfers(ms, new Set(['bbva', 'revolut']), autoContext([]))).toEqual([['sale', 'entra']])
  })

  it('que coincida el importe no basta: una compra o un Bizum no son un traspaso', () => {
    const ctx = { ...autoContext([]), selfTokens: ['ana', 'garcia'] }
    const pair = (out: string, back: string, extra: Partial<Movement> = {}) =>
      internalTransfers(
        [
          mv({ id: 'sale', date: '2026-10-05', amount: -50, accountId: 'bbva', concept: out }),
          mv({ id: 'entra', date: '2026-10-06', amount: 50, accountId: 'revolut', concept: back, ...extra }),
        ],
        new Set(['bbva', 'revolut']),
        ctx,
      ).length
    expect(pair('Trinco Festival Zurbalejos 000000001', 'INGRESO BIZUM - cena')).toBe(0)
    expect(pair('Ana Garcia', 'INGRESO BIZUM - cena')).toBe(0)
    expect(pair('Transferencia Luis Garcia', 'Payment from Ana Garcia')).toBe(0)
    expect(pair('Trinco', 'Zurbalejos')).toBe(0)
    expect(pair('Ana Garcia', 'Zurbalejos')).toBe(1)
    expect(pair('Trinco', 'Zurbalejos', { notes: 'TRANSFERENCIA RECIBIDA ZURBALEJOS' })).toBe(1)
    // Si un lado ya es ahorro y el otro no se reconoce, también son pareja: si no, el que entra contaría como ingreso.
    expect(pair('Ana Garcia', 'Zurbalejos', { kind: 'transfer', categoryId: 'ahorro' })).toBe(1)
  })

  it('enmascara el IBAN', () => {
    expect(maskIban('ES12 3456 7890 1234 5678 9012')).toBe('ES12 •••• 9012')
  })
})

describe('conectar y renovar', () => {
  const session = {
    session_id: 's2',
    aspsp: { name: 'BBVA', country: 'ES' },
    access: { valid_until: '2027-04-01T00:00:00Z' },
    accounts: [
      { uid: 'nuevo-uid', identification_hash: 'h1', account_id: { iban: 'ES1201820000000000003456' }, currency: 'EUR', name: 'Cuenta Online' },
      { uid: 'u3', identification_hash: 'h3', account_id: { iban: 'ES9900000000000000001111' }, currency: 'EUR' },
    ],
  }
  const bank = (id: string, hash?: string, iban?: string) => ({
    id,
    name: id,
    kind: 'bank' as const,
    color: '#000',
    order: 0,
    bank: {
      provider: 'enablebanking' as const,
      aspsp: { name: 'BBVA', country: 'ES' },
      accountUid: 'viejo',
      identificationHash: hash,
      ibanMasked: iban,
      currency: 'EUR',
      sessionId: 's1',
      validUntil: '2026-10-20T00:00:00Z',
    },
  })

  it('al renovar reconoce las cuentas que ya tienes (por su huella o su IBAN) y no las duplica', () => {
    const offered = offeredAccounts(session, [bank('mia', 'h1'), bank('otra', undefined, 'ES99 •••• 1111')])
    expect(offered.map((o) => o.existingId)).toEqual(['mia', 'otra'])
    // Una cuenta nueva del mismo banco se ofrece como nueva, con un nombre que se entiende.
    const fresh = offeredAccounts(session, [])
    expect(fresh.map((o) => [o.name, o.ibanMasked, o.existingId])).toEqual([
      ['Cuenta Online', 'ES12 •••• 3456', undefined],
      ['BBVA 1111', 'ES99 •••• 1111', undefined],
    ])
    // El nombre del titular no es el de la cuenta, aunque solo haya una.
    const one = offeredAccounts({ ...session, accounts: [{ ...session.accounts[0], name: 'GARCIA LOPEZ, ANA', product: 'Cuenta Uno' }] }, [])[0]
    expect([one.name, one.info.holder, one.iban]).toEqual(['Cuenta Uno', 'GARCIA LOPEZ, ANA', 'ES1201820000000000003456'])
    // Una cerrada o bloqueada viene sin identificador: no se puede leer.
    expect(offeredAccounts({ ...session, accounts: [{ ...session.accounts[0], uid: undefined }] }, [])).toEqual([])
    // Si el banco pone a todas el nombre del titular, se distinguen por el final del IBAN; y «XXX» no es una moneda.
    const same = offeredAccounts({ ...session, accounts: session.accounts.map((a) => ({ ...a, name: 'ANA GARCIA', currency: 'XXX' })) }, [])
    expect(same.map((o) => [o.name, o.currency])).toEqual([
      ['BBVA 3456', 'EUR'],
      ['BBVA 1111', 'EUR'],
    ])
  })
})

describe('cliente de Enable Banking', () => {
  it('junta las páginas de movimientos y manda los parámetros de fecha', async () => {
    const calls: EbRequest[] = []
    const client = ebClient(async (req) => {
      calls.push(req)
      const page2 = req.query?.continuation_key === 'k2'
      return { status: 200, body: JSON.stringify({ transactions: [tx({ amount: page2 ? '2' : '1' })], continuation_key: page2 ? null : 'k2' }) }
    })
    const txs = await client.transactions('acc 1', { dateFrom: '2026-10-01', dateTo: '2026-10-19' })
    expect(txs.map((t) => t.transaction_amount.amount)).toEqual(['1', '2'])
    expect(calls[0]).toMatchObject({ method: 'GET', path: '/accounts/acc%201/transactions', query: { date_from: '2026-10-01', date_to: '2026-10-19' } })
  })

  it('pide la autorización solo de lectura, en español y para particulares', async () => {
    let body: unknown
    const client = ebClient(async (req) => {
      body = req.body
      return { status: 200, body: JSON.stringify({ url: 'https://banco/login' }) }
    })
    const url = await client.startAuth({
      aspsp: { name: 'BBVA', country: 'ES' },
      validUntil: '2027-01-01T00:00:00Z',
      redirectUrl: 'http://localhost:47823/callback',
      state: 's1',
    })
    expect(url).toBe('https://banco/login')
    expect(body).toMatchObject({
      aspsp: { name: 'BBVA', country: 'ES' },
      psu_type: 'personal',
      language: 'es',
      redirect_url: 'http://localhost:47823/callback',
      state: 's1',
    })
  })

  it('traduce los errores: credencial mala, permiso caducado, límite del banco', async () => {
    const fail = (status: number, body: object) => ebClient(async () => ({ status, body: JSON.stringify(body) })).aspsps('ES')
    await expect(fail(401, { error: 'UNAUTHORIZED', message: 'Invalid JWT signature' })).rejects.toThrow(/credencial/)
    await expect(fail(403, { message: 'Application is not active' })).rejects.toThrow(/Activate by linking accounts/)
    // Respuesta real de la API con un id de aplicación que no existe.
    await expect(fail(403, { code: 403, message: 'Application does not exist' })).rejects.toThrow(/credencial/)
    const expired = await fail(401, { error: 'EXPIRED_SESSION', message: 'Session expired' }).catch((e: EbError) => e)
    expect(expired).toBeInstanceOf(EbError)
    expect((expired as EbError).expired).toBe(true)
    await expect(fail(429, { message: 'Too many requests' })).rejects.toThrow(/4 al día/)
  })

  it('un 403 que no es de sesión no se disfraza de «permiso caducado» y deja ver el error original', async () => {
    const fail = (status: number, body: object) => ebClient(async () => ({ status, body: JSON.stringify(body) })).aspsps('ES')
    const odd = (await fail(403, { code: 403, error: 'UNAUTHORIZED_ACCESS', message: 'Unauthorized access' }).catch((e: EbError) => e)) as EbError
    expect(odd.expired).toBe(false)
    expect(odd.message).not.toMatch(/caducado/)
    expect(odd.message).toMatch(/\[UNAUTHORIZED_ACCESS\] Unauthorized access/)
    await expect(fail(400, { error: 'REDIRECT_URI_NOT_ALLOWED', message: 'Redirect URI not allowed' })).rejects.toThrow(/Redirect URLs/)
    await expect(fail(403, { error: 'NO_ACCOUNTS_ADDED', message: 'No allowed accounts added to the application' })).rejects.toThrow(/linking accounts/)
    await expect(fail(422, { error: 'WRONG_REQUEST_PARAMETERS', message: 'x', detail: { field: 'valid_until' } })).rejects.toThrow(/valid_until/)
    const revoked = (await fail(403, { error: 'REVOKED_SESSION', message: 'Session is revoked' }).catch((e: EbError) => e)) as EbError
    expect(revoked.expired).toBe(true)
  })

  it('lee el código de vuelta de la dirección o de lo que se pega', () => {
    expect(parseCallback('http://localhost:47823/callback?state=abc&code=XYZ')).toEqual({ code: 'XYZ', state: 'abc', error: undefined })
    expect(parseCallback('https://localhost:47823/callback?error=access_denied&error_description=Cancelado').error).toBe('Cancelado')
  })
})
