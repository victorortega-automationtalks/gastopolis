import { describe, expect, it } from 'vitest'
import { draftOf, hasSign, previewDraft, readDraft, readSign, withSign, type AccountDraft } from './accountDraft'
import type { Account } from './types'

// IBAN de ejemplo del registro de SWIFT y de la norma: no son de nadie.
const GB = 'GB82WEST12345698765432'
const ES = 'ES9121000418450200051332'
const TODAY = '2027-01-20'

const blank = (p: Partial<AccountDraft> = {}): AccountDraft => ({ ...draftOf(undefined, null, '#112233', TODAY), name: 'Hucha Norte', ...p })
const account = (p: Partial<Account> = {}): Account => ({ id: 'v', name: 'Hucha Norte', kind: 'other', color: '#112233', order: 1, ...p })
const ok = (d: AccountDraft, was?: Account) => {
  const r = readDraft(d, was)
  if ('error' in r) throw new Error(r.error)
  return r
}
const error = (d: AccountDraft) => (readDraft(d) as { error?: string }).error

describe('lo que se escribe de una cuenta', () => {
  it('una nueva solo necesita el nombre; es para ahorrar y cobra el día 1', () => {
    expect(blank()).toMatchObject({ kind: 'other', saving: true, earns: false, earnOn: '2027-02-01', tax: 19 })
    expect(ok(blank({ name: ' Hucha Norte ' }))).toEqual({
      fields: { name: 'Hucha Norte', kind: 'other', icon: undefined, color: '#112233', saving: true, match: undefined, interest: undefined, fee: undefined },
      balance: null,
    })
    expect(error(blank({ name: ' ' }))).toBe('Ponle un nombre')
    expect(error(blank({ balance: 'mucho' }))).toMatch(/no se entiende/)
  })

  it('intereses y comisión, escritos como se escriben', () => {
    const d = blank({
      balance: '1.234,50 €',
      earns: true,
      rate: '2,375 %',
      tax: 0,
      earnEvery: 'quarter',
      earnOn: '2027-02-28',
      pays: true,
      fee: '-3',
      payOn: '2027-02-15',
    })
    const { fields, balance } = ok(d)
    expect(balance).toBe(1234.5)
    // El último de febrero es el último de cada mes.
    expect(fields.interest).toEqual({ rate: 2.375, tax: 0, every: 'quarter', next: '2027-02-28', day: 31 })
    expect(fields.fee).toEqual({ amount: 3, every: 'month', next: '2027-02-15', day: 15 })
    // Apagado, se olvida; lo escrito sigue en la ventana por si se vuelve a encender.
    expect(ok({ ...d, earns: false, pays: false }).fields).toMatchObject({ interest: undefined, fee: undefined })
  })

  it('dice lo que falta, y un dato apagado no molesta', () => {
    const d = blank({ balance: '100', earns: true, rate: '2' })
    expect(error({ ...d, rate: '' })).toMatch(/interés anual/)
    for (const rate of ['0', '-2', '250', 'dos']) expect(error({ ...d, rate }), rate).toMatch(/interés anual/)
    expect(error({ ...d, balance: '' })).toMatch(/cuánto hay/)
    expect(error({ ...d, earnOn: '' })).toMatch(/abono/)
    expect(error({ ...d, pays: true })).toMatch(/comisión/)
    expect(error({ ...d, earns: false, rate: '', fee: 'x' })).toBeUndefined()
  })

  it('lo guardado se lee y se vuelve a guardar igual', () => {
    const a = account({
      saving: true,
      match: { ibans: [GB], words: ['hucha'] },
      // El día 30, que en febrero es el 28.
      interest: { rate: 2.5, tax: 19, every: 'month', next: '2027-02-28', day: 30 },
      fee: { amount: 1.5, every: 'year', next: '2027-06-01', day: 1 },
    })
    const d = draftOf(a, 1000.5, '#ffffff', TODAY)
    expect(d).toMatchObject({ balance: '1000,5', rate: '2,5', fee: '1,5' })
    const { interest, fee, match, saving } = a
    expect(ok(d, a).fields).toMatchObject({ interest, fee, match, saving })
    // Si se cambia la fecha, manda la nueva.
    expect(ok({ ...d, earnOn: '2027-03-15' }, a).fields.interest).toMatchObject({ next: '2027-03-15', day: 15 })
  })

  it('en el efectivo no hay intereses, aunque se escribieran antes de cambiar de tipo', () => {
    expect(ok(blank({ kind: 'cash', earns: true, rate: '', ibans: [GB] })).fields).toEqual({
      name: 'Hucha Norte',
      kind: 'cash',
      icon: undefined,
      color: '#112233',
      match: undefined,
    })
  })

  it('mientras se escribe se ve lo que dará', () => {
    const d = blank({ name: '', balance: '10000', earns: true, rate: '3,65', tax: 0 })
    // 1 € al día: 31 en enero.
    expect(previewDraft(d, undefined, [], TODAY)!.next).toMatchObject({ date: '2027-02-01', amount: 31 })
    expect(previewDraft({ ...d, rate: '' }, undefined, [], TODAY)).toBeUndefined()
    expect(previewDraft({ ...d, earns: false }, undefined, [], TODAY)).toBeUndefined()
    // Con lo ya apuntado, cuenta lo que hay escrito: no se suma otra vez.
    const own = { id: 'm', date: '2026-12-10', amount: 4000, kind: 'income' as const, source: 'manual' as const, createdAt: 1, accountId: 'v' }
    expect(previewDraft(d, account({ opening: 6000, balanceAt: 2 }), [own], TODAY)!.next!.amount).toBe(31)
  })
})

describe('con qué se reconoce', () => {
  it('un IBAN, una cuenta de 20 cifras o un texto', () => {
    expect(readSign('es91 2100 0418 4502 0005 1332')).toEqual({ iban: ES })
    expect(readSign('2100 0418 4502 0005 1332')).toEqual({ iban: ES })
    expect(readSign(' Hucha Norte ')).toEqual({ words: 'Hucha Norte' })
    // Con eso se las llevaría todas.
    expect(readSign('Transferencia')).toHaveProperty('error')
    for (const wrong of ['ES91 2100 0418 4502 0005 1333', 'ES91 2100', 'GB82 WEST 1234'])
      expect(readSign(wrong)).toEqual({ error: 'Ese IBAN no está bien: revisa los números' })
    expect(readSign('ab')).toMatchObject({ error: expect.any(String) })
    expect(readSign('  ')).toBeUndefined()
  })

  it('se pone y se quita sin repetir', () => {
    let d = withSign(withSign(blank(), { iban: GB }), { words: 'Hucha' })
    d = withSign(withSign(d, { iban: GB }), { words: 'HUCHA' })
    expect([d.ibans, d.words]).toEqual([[GB], ['HUCHA']])
    expect([hasSign(d, { iban: GB }), hasSign(d, { words: 'hucha' }), hasSign(d, { words: 'otra' }), hasSign(d, {})]).toEqual([true, true, false, false])
    d = withSign(d, { iban: GB }, false)
    expect([d.ibans, d.words]).toEqual([[], ['HUCHA']])
  })
})
