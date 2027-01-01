import { normalizeKey } from '../lib/text'
import type { Movement } from './types'

/** Conceptos del banco: dejarlos legibles, saber cuándo dos son «lo mismo» y las notas que comparten. */

const NOISE = [
  /^(compra|pago) (con )?(tarj(eta)?\.?|tj\.?)( (credito|debito|crédito|débito))?( en)?\s*/i,
  /^pago (movil|móvil|contactless|con movil|con móvil) en\s*/i,
  /^(adeudo|cargo) (recibo|domiciliacion|domiciliación|por domiciliación)( de)?\s*/i,
  /^recibo( de)?\s*/i,
  /^transf(erencia)?\.?( recibida| emitida| inmediata| sepa)?( de| a favor de| a)?\s+/i,
  /^bizum( recibido| enviado)?( de| a)?\s+/i,
  /^card transaction:?\s*/i,
]

const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s.\-/'(])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase())

/**
 * Concepto legible a partir de lo que manda el banco: sin «COMPRA TARJ. 4012XXXXXXXX1234», sin la tarjeta enmascarada
 * ni la fecha que algunos bancos repiten, y sin gritar (las mayúsculas pasan a tipo título).
 */
export function cleanConcept(raw: string): string {
  let s = raw.replace(/\s+/g, ' ').trim()
  s = s.replace(/\b\d{4,6}[X*•]{4,}\d{3,4}\b/gi, ' ').replace(/\b(fecha|fec\.?)\s*(oper(acion|ación)?\.?)?\s*\d{2}[/-]\d{2}([/-]\d{2,4})?/gi, ' ')
  for (const re of NOISE) s = s.replace(re, '')
  s = s.replace(/\s+/g, ' ').replace(/^[\s,.:;-]+|[\s,:;-]+$/g, '')
  if (s && s === s.toUpperCase() && /\p{L}/u.test(s)) s = titleCase(s)
  return s || raw.trim() || 'Movimiento del banco'
}

/** Lo que rodea a un nombre sin formar parte de él. */
const AROUND = new Set(
  's.a. sa s.a s.l. sl s.l s.a.u. sau s.l.u. slu ltd inc gmbh bv ab uab plc recibo recibos adeudo cargo abono pago compra tarj. tarjeta transferencia domiciliado de del a en la el los las'.split(
    ' ',
  ),
)
/** «Zurba Energía SAU Recibo Zurba Energía» → «Zurba Energía»: el banco dice quién cobra y lo repite en el texto. */
function once(s: string): string {
  const ws = s.split(' ')
  const keys = ws.map(normalizeKey)
  for (let i = 1; i < ws.length; i++) {
    const head = new Set(keys.slice(0, i))
    const tail = keys.slice(i)
    const said = tail.filter((w) => !AROUND.has(w))
    // «Bora Bora» se llama así.
    if (said.length && said.every((w) => head.has(w)) && (said.length > 1 || said.length < tail.length)) return ws.slice(0, i).join(' ')
  }
  return s
}

/**
 * Nombre corto para enseñar en una lista: sin la ciudad y los códigos que el banco pega detrás («Bazar Sol
 * \\cuenca\\es2512…»), sin asteriscos ni números largos, y una sola vez. El texto completo se enseña en el detalle.
 */
export function displayName(concept: string): string {
  const s = concept
    .split('\\')[0]
    .replace(/\*+/g, ' ')
    .split(/\s+/)
    // Fuera los códigos: tres cifras o más, salvo que vayan con un nombre («tienda2024») o sean el de un banco (B100).
    .filter((w) => !/\d{3,}/.test(w) || /\p{L}{4,}/u.test(w) || /^b100$/i.test(w))
    .join(' ')
    .replace(/^[\s,.:;-]+|[\s,:;-]+$/g, '')
  return /\p{L}/u.test(s) ? once(s) : concept.trim()
}

/** Una compra con tarjeta, por cómo la escribe el banco: «Bazar Sol \\cuenca\\es2512…» o «Bazar Sol Cuenca 010012345». */
export const isCardPurchase = (concept: string) => /\\[a-z]{2}\d{6,}\s*$|\p{L}\s+\d{9}\s*$/iu.test(concept)

/** Mismo nombre y mismo importe: lo que comparte una nota «para todos los iguales». */
export const sameKey = (m: Pick<Movement, 'concept' | 'amount'>) => `${normalizeKey(displayName(m.concept))}|${Math.round(m.amount * 100)}`

type Noted = Pick<Movement, 'concept' | 'notes' | 'bankText'>

/** El texto original del banco que se guardó como nota al traerlo (no la ha escrito nadie). */
export function bankTextOf(m: Noted): string | undefined {
  return m.bankText ?? (m.notes && cleanConcept(m.notes) === m.concept ? m.notes : undefined)
}

/** La nota que has escrito tú, si la hay. */
export function userNote(m: Noted): string | undefined {
  return m.notes && m.notes !== bankTextOf(m) ? m.notes : undefined
}

/**
 * Cómo se guardan una nota tuya y el texto del banco. Sin nota, el texto va en `notes`, que se reconoce porque de él sale el
 * concepto; si has cambiado el concepto ya no se reconocería, y va aparte.
 */
export function noteFields(concept: string, note: string | undefined, bank: string | undefined): Pick<Movement, 'notes' | 'bankText'> {
  return note || (bank && cleanConcept(bank) !== concept) ? { notes: note || undefined, bankText: bank } : { notes: bank, bankText: undefined }
}

export interface SameGroup<M> {
  key: string
  amount: number
  movements: M[]
  /** La nota, si todos los que la tienen llevan la misma. */
  note?: string
}

/** Movimientos juntos por nombre e importe: primero los que más se repiten y, a igualdad, los más recientes. */
export function sameGroups<M extends Pick<Movement, 'concept' | 'amount' | 'date' | 'notes' | 'bankText'>>(movements: M[]): SameGroup<M>[] {
  const groups = new Map<string, M[]>()
  for (const m of movements) {
    const k = sameKey(m)
    const list = groups.get(k)
    if (list) list.push(m)
    else groups.set(k, [m])
  }
  return [...groups]
    .map(([key, ms]) => {
      const notes = new Set(ms.map(userNote).filter(Boolean))
      return {
        key,
        amount: ms[0].amount,
        movements: ms.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
        note: notes.size === 1 ? [...notes][0] : undefined,
      }
    })
    .sort((a, b) => b.movements.length - a.movements.length || (a.movements[0].date < b.movements[0].date ? 1 : -1))
}

/** Notas que ya comparten dos o más movimientos iguales: las hereda el siguiente que llegue. */
export function sharedNotes(movements: Pick<Movement, 'concept' | 'amount' | 'notes' | 'bankText'>[]): Map<string, string> {
  const seen = new Map<string, { note: string; n: number } | null>()
  for (const m of movements) {
    const note = userNote(m)
    if (!note) continue
    const k = sameKey(m)
    const prev = seen.get(k)
    if (prev === undefined) seen.set(k, { note, n: 1 })
    else if (prev && prev.note === note) prev.n++
    else seen.set(k, null)
  }
  return new Map([...seen].flatMap(([k, v]) => (v && v.n > 1 ? [[k, v.note] as const] : [])))
}
