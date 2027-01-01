/** IBAN: dejarlo limpio, comprobarlo, encontrarlo dentro de un texto y enseñarlo. */

/** Cuánto mide en cada país: sin esto, dentro de un texto no se sabe dónde acaba. */
const LENGTH: Record<string, number> = {
  AD: 24,
  AT: 20,
  BE: 16,
  BG: 22,
  CH: 21,
  CY: 28,
  CZ: 24,
  DE: 22,
  DK: 18,
  EE: 20,
  ES: 24,
  FI: 18,
  FR: 27,
  GB: 22,
  GI: 23,
  GR: 27,
  HR: 21,
  HU: 28,
  IE: 22,
  IS: 26,
  IT: 27,
  LI: 21,
  LT: 20,
  LU: 20,
  LV: 21,
  MC: 27,
  MT: 31,
  NL: 18,
  NO: 15,
  PL: 28,
  PT: 25,
  RO: 24,
  SE: 24,
  SI: 19,
  SK: 24,
  SM: 27,
}

/** Sin espacios ni guiones y en mayúsculas: así se guarda y se compara. */
export const cleanAccount = (s: string) => s.replace(/[\s.-]+/g, '').toUpperCase()

/** Resto de dividir entre 97, con las letras como números (A = 10 … Z = 35). Por trozos: no cabe en un número. */
function mod97(s: string): number {
  let r = 0
  for (const ch of s) {
    const v = parseInt(ch, 36)
    r = (r * (v > 9 ? 100 : 10) + v) % 97
  }
  return r
}

export function isIban(s: string): boolean {
  const c = cleanAccount(s)
  return /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(c) && (LENGTH[c.slice(0, 2)] ?? c.length) === c.length && mod97(c.slice(4) + c.slice(0, 4)) === 1
}

/** Las 20 cifras de una cuenta española (entidad, oficina, control y número) como IBAN. */
export function ibanOfCcc(digits: string): string | undefined {
  const c = cleanAccount(digits)
  if (!/^\d{20}$/.test(c)) return undefined
  return `ES${String(98 - mod97(`${c}ES00`)).padStart(2, '0')}${c}`
}

/** El primer IBAN de verdad que haya en un texto («Transferencia a ES91 2100 0418… alquiler»), sin contar los de `not`. */
export function ibanIn(text: string, not: string[] = []): string | undefined {
  const up = text.toUpperCase()
  for (const m of up.matchAll(/(?:^|[^A-Z0-9])([A-Z]{2})\d{2}/g)) {
    const size = LENGTH[m[1]]
    if (!size) continue
    let found = ''
    for (let i = m.index + m[0].length - 4; i < up.length && found.length < size; i++) {
      if (/[A-Z0-9]/.test(up[i])) found += up[i]
      else if (!/[\s-]/.test(up[i])) break
    }
    if (found.length === size && isIban(found) && !not.includes(found)) return found
  }
  return undefined
}

/** En grupos de cuatro, como viene impreso. */
export const showAccount = (s: string) => (isIban(s) ? cleanAccount(s).replace(/(.{4})(?=.)/g, '$1 ') : s)

/** «ES12 3456 7890 1234 5678 9012» → «ES12 •••• 9012». */
export function maskIban(iban?: string): string | undefined {
  if (!iban) return undefined
  const s = iban.replace(/\s+/g, '')
  return s.length > 8 ? `${s.slice(0, 4)} •••• ${s.slice(-4)}` : s
}

const isMasked = (s: string) => /[*•]|X{3,}/i.test(s)
const ends = (s: string) => `${s.slice(0, 4)}${s.slice(-4)}`

/** ¿Son la misma cuenta? Si una viene tapada («ES12****3456»), por lo que se ve. */
export function sameAccount(a?: string, b?: string): boolean {
  if (!a || !b) return false
  const [x, y] = [cleanAccount(a), cleanAccount(b)]
  return x === y || ((isMasked(x) || isMasked(y)) && x.length > 8 && y.length > 8 && ends(x) === ends(y))
}

/** Bancos por su número de entidad (BOE-A-2026-16008, participantes de Banco de España en TARGET; EVO, de la Agencia Tributaria). */
const BANKS: Record<string, string> = {
  '0019': 'Deutsche Bank',
  '0049': 'Santander',
  '0061': 'Banca March',
  '0073': 'Openbank',
  '0081': 'Sabadell',
  '0083': 'Renta 4',
  '0128': 'Bankinter',
  '0182': 'BBVA',
  '0186': 'Mediolanum',
  '0200': 'Andbank',
  '0229': 'WiZink',
  '0234': 'CBNK',
  '0235': 'Pichincha',
  '0239': 'EVO',
  '1465': 'ING',
  '1491': 'Triodos',
  '1544': 'MyInvestor',
  '1563': 'N26',
  '1576': 'bunq',
  '1583': 'Revolut',
  '1586': 'Trade Republic',
  '2080': 'ABANCA',
  '2085': 'Ibercaja',
  '2095': 'Kutxabank',
  '2100': 'CaixaBank',
  '2103': 'Unicaja',
  '3008': 'Caja Rural de Navarra',
  '3023': 'Caja Rural de Granada',
  '3025': 'Caja de Ingenieros',
  '3035': 'Laboral Kutxa',
  '3058': 'Cajamar',
  '3081': 'Eurocaja Rural',
  '3183': 'Arquia',
  '3187': 'Caja Rural del Sur',
  '3190': 'Globalcaja',
  '3191': 'Caja Rural de Aragón',
}

/**
 * Los mismos por las cuatro primeras letras de su BIC, que en algunos países (Reino Unido, Irlanda, Países Bajos) van también
 * en el IBAN detrás de los dígitos de control.
 */
const BY_BIC: Record<string, string> = {
  ABNA: 'ABN AMRO',
  BARC: 'Barclays',
  BASK: 'Kutxabank',
  BBVA: 'BBVA',
  BKBK: 'Bankinter',
  BMAR: 'Banca March',
  BSAB: 'Sabadell',
  BSCH: 'Santander',
  BUNQ: 'bunq',
  CAGL: 'ABANCA',
  CAIX: 'CaixaBank',
  CAZR: 'Ibercaja',
  CCRI: 'Cajamar',
  CDEN: 'Caja de Ingenieros',
  CLPE: 'Laboral Kutxa',
  EVOB: 'EVO',
  INGB: 'ING',
  INGD: 'ING',
  MONZ: 'Monzo',
  NTSB: 'N26',
  OPEN: 'Openbank',
  RABO: 'Rabobank',
  REVO: 'Revolut',
  TRBK: 'Trade Republic',
  TRIO: 'Triodos',
  TRWI: 'Wise',
  UCJA: 'Unicaja',
}

/** De qué banco es una cuenta, por su IBAN o, si no lo dice, por su BIC. */
export function bankOf(account?: string, bic?: string): string | undefined {
  const c = cleanAccount(account ?? '')
  const known = /^ES\d{6}/.test(c) ? BANKS[c.slice(4, 8)] : /^[A-Z]{2}\d{2}[A-Z]{4}/.test(c) ? BY_BIC[c.slice(4, 8)] : undefined
  return known ?? (c.startsWith('LT') && c.slice(4, 9) === '32500' ? 'Revolut' : undefined) ?? BY_BIC[(bic ?? '').slice(0, 4).toUpperCase()]
}
