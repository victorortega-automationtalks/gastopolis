import { describe, expect, it } from 'vitest'
import { bankOf, ibanIn, ibanOfCcc, isIban, maskIban, sameAccount, showAccount } from './iban'

// Los de ejemplo de la norma ISO 13616: no son de nadie.
const ES = 'ES9121000418450200051332'
const GB = 'GB82WEST12345698765432'

describe('IBAN', () => {
  it('se comprueba con sus dígitos de control y con lo que mide en su país', () => {
    expect(isIban(ES)).toBe(true)
    expect(isIban('es91 2100-0418 4502 0005 1332')).toBe(true)
    expect(isIban(GB)).toBe(true)
    // Una cifra cambiada, una de menos, y lo que no lo es.
    expect(isIban('ES9121000418450200051333')).toBe(false)
    expect(isIban('ES912100041845020005133')).toBe(false)
    expect(isIban('21000418450200051332')).toBe(false)
    expect(isIban('')).toBe(false)
  })

  it('se encuentra dentro de un texto, aunque venga a trozos o pegado a otras cosas', () => {
    expect(ibanIn(`TRANSFERENCIA A ${ES} AHORRO`)).toBe(ES)
    expect(ibanIn('Traspaso a ES91 2100 0418 4502 0005 1332 mes de enero')).toBe(ES)
    expect(ibanIn(`To ${GB}`)).toBe(GB)
    expect(ibanIn(`(${ES})`)).toBe(ES)
    // Lo que se le parece no vale: un código de tarjeta, una referencia, uno tapado.
    expect(ibanIn('Bazar Sol \\cuenca\\es2512031234567')).toBeUndefined()
    expect(ibanIn('TOP-UP FROM ES12 •••• 9012')).toBeUndefined()
    expect(ibanIn('REFES9121000418450200051332')).toBeUndefined()
    // La tuya no dice a quién va: se busca la otra.
    expect(ibanIn(`De ${ES} a ${GB}`, [ES])).toBe(GB)
  })

  it('una cuenta española antigua (20 cifras) es su IBAN', () => {
    expect(ibanOfCcc('2100 0418 45 0200051332')).toBe(ES)
    expect(ibanOfCcc('123')).toBeUndefined()
  })

  it('se enseña agrupado o con solo los extremos', () => {
    expect(showAccount(ES)).toBe('ES91 2100 0418 4502 0005 1332')
    expect(showAccount('12-34-56 12345678')).toBe('12-34-56 12345678')
    expect(maskIban('ES12 3456 7890 1234 5678 9012')).toBe('ES12 •••• 9012')
    expect(maskIban('LT121000011101001000')).toBe('LT12 •••• 1000')
    expect(maskIban(undefined)).toBeUndefined()
  })

  it('dos son la misma aunque una venga tapada', () => {
    expect(sameAccount(ES, 'es91 2100 0418 4502 0005 1332')).toBe(true)
    expect(sameAccount(ES, 'ES91 •••• 1332')).toBe(true)
    expect(sameAccount('ES91****1332', ES)).toBe(true)
    expect(sameAccount(ES, 'ES91 •••• 1333')).toBe(false)
    expect(sameAccount(ES, GB)).toBe(false)
    expect(sameAccount(undefined, undefined)).toBe(false)
  })

  it('dice de qué banco es una cuenta, por su número o por el BIC', () => {
    expect(bankOf(ES)).toBe('CaixaBank')
    expect(bankOf('ES00 2080')).toBe('ABANCA')
    expect(bankOf('GB00 MONZ 0000')).toBe('Monzo')
    expect(bankOf('LT00 3250 0000')).toBe('Revolut')
    expect(bankOf(GB)).toBeUndefined()
    expect(bankOf(GB, 'MONZGB2L')).toBe('Monzo')
    expect(bankOf(undefined, 'CAGLESMMXXX')).toBe('ABANCA')
    expect(bankOf(undefined)).toBeUndefined()
  })
})
