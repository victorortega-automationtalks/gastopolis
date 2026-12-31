import { normalizeKey } from '../lib/text'
import { classify, findCategory, type AutoCategory } from './autocat'
import { ruleMatcher } from './rules'
import type { Category, Kind, Movement, Rule } from './types'

/**
 * Sugerencias de reglas: los conceptos que más se repiten y aún no cubre ninguna regla, con el texto que conviene
 * buscar («revolut» para «Revolut**1271* Dublin 0000» y «Revolut**6553* Dublin 0100») y una categoría propuesta.
 */

/** Palabras de relleno al principio de los conceptos del banco: no sirven para reconocer al comercio. */
const LEADING = new Set(
  'compra compras en pago pagos www com at devolucion devoluciones abono reembolso refund cargo recibo adeudo tarj tarjeta trf transf de del la el los las e s sp p n'.split(
    ' ',
  ),
)
/** Primeras palabras demasiado genéricas para ir solas: se añade la siguiente («hotel at» no, «consulta psicologia» sí). */
const VAGUE = new Set(
  (
    'real hotel hostal consulta viajes clinica clin farmacia restaurante bar cafeteria taberna tienda tiendas super supermercado gasolinera estacion banco dinero gasto interno interna trans traspaso ' +
    'cafe meson bodega cerveceria pizzeria panaderia pasteleria heladeria churreria carniceria fruteria bazar kiosko kiosco estanco libreria ferreteria peluqueria barberia alimentacion supermercados autoservicio ' +
    'area areas servicio servicios parking aparcamiento peaje autopista taller talleres auto autos moto motos centro comercial mercado plaza calle avenida gran casa hermanos grupo nuevo nueva punto puerta parque ' +
    'hospital colegio universidad academia gimnasio club asociacion ayuntamiento comunidad sala teatro cine cines premium plan online digital global international internacional shop store san santa sociedad ' +
    'madrid barcelona valencia sevilla zaragoza malaga murcia palma bilbao alicante cordoba valladolid vigo gijon coruna granada vitoria oviedo santander toledo salamanca burgos espana spain'
  ).split(' '),
)
/** Pasarelas de pago: quien cobra viene detrás («Paypal *tienda», «Sumup *bar pepe»). */
const GATEWAYS = new Set('paypal sumup zettle izettle stripe square sq mollie payu paddle'.split(' '))
/** «PayPal Europe S.à r.l.» es la propia pasarela, no una tienda. */
const GATEWAY_SELF = new Set(['europe', 'payment', 'payments'])
/** Bizum ya lo resuelve la clasificación automática por su concepto; una regla «bizum» lo metería todo en un saco. */
const SKIP = /\bbizum\b/

/** ¿Es una marca del catálogo? Entonces basta su nombre, aunque sea corto. */
const brands = new Map<string, boolean>()
function isBrand(word: string): boolean {
  let b = brands.get(word)
  if (b === undefined) brands.set(word, (b = !!classify({ concept: word, amount: -1 })))
  return b
}

/**
 * El texto de la regla para un concepto: la primera palabra que identifica al comercio (sin números) o, si es genérica
 * o tan corta que saldría dentro de otras («rino» en «marino»), esa y la siguiente. Siempre un trozo literal del
 * concepto, para que «contiene» lo encuentre.
 */
export function rulePattern(concept: string): string | undefined {
  const key = normalizeKey(concept)
  if (SKIP.test(key)) return undefined
  let gateway: string | undefined
  const tokens: { w: string; i: number }[] = []
  for (const t of key.matchAll(/[a-z0-9ñ]+/g)) {
    const w = t[0]
    if (!tokens.length && !gateway && GATEWAYS.has(w)) gateway = w
    else if (gateway && !tokens.length && GATEWAY_SELF.has(w)) return gateway
    // Con una pasarela, el nombre del vendedor puede llevar números («tienda99»).
    else if (!LEADING.has(w) && (!/\d/.test(w) || (gateway && /[a-z]{4}/.test(w)))) tokens.push({ w, i: t.index })
  }
  const [first, ...rest] = tokens
  if (!first) return gateway
  const second = rest.find((t) => t.w.length >= 3)
  const both = second && key.slice(first.i, second.i + second.w.length)
  if (first.w.length < 3) return both
  if (first.w.length > 4 && !VAGUE.has(first.w)) return first.w
  if (first.w.length === 4 && !VAGUE.has(first.w) && isBrand(first.w)) return first.w
  return both ?? (first.w.length >= 4 ? first.w : undefined)
}

export interface RuleSuggestion {
  pattern: string
  kind: Exclude<Kind, 'transfer'>
  count: number
  total: number
  /** Conceptos de ejemplo, los más repetidos. */
  samples: string[]
  /** Categoría propuesta: la que más tienen ya (si no es de reserva) o la de la clasificación automática. */
  categoryId?: string
  /** Si no existe aún, la que propone la clasificación automática (se crea al aceptar). */
  newCategory?: AutoCategory
}

export function suggestRules(
  movements: Pick<Movement, 'concept' | 'amount' | 'categoryId'>[],
  rules: Pick<Rule, 'matchType' | 'pattern' | 'enabled'>[],
  categories: Pick<Category, 'id' | 'name' | 'kind'>[],
  reserveIds: string[] = [],
  { min = 3, limit = 12 } = {},
): RuleSuggestion[] {
  const tests = rules.filter((r) => r.enabled).map(ruleMatcher)
  const reserve = new Set(reserveIds)
  const kindOf = new Map(categories.map((c) => [c.id, c.kind]))
  const groups = new Map<
    string,
    { pattern: string; kind: 'expense' | 'income'; count: number; total: number; concepts: Map<string, number>; cats: Map<string, number> }
  >()
  for (const m of movements) {
    if (!m.amount || tests.some((t) => t(m.concept))) continue
    const pattern = rulePattern(m.concept)
    if (!pattern) continue
    const kind = m.amount < 0 ? 'expense' : 'income'
    const k = `${kind}|${pattern}`
    const g = groups.get(k) ?? { pattern, kind, count: 0, total: 0, concepts: new Map(), cats: new Map() }
    g.count++
    g.total += m.amount
    g.concepts.set(m.concept, (g.concepts.get(m.concept) ?? 0) + 1)
    if (!reserve.has(m.categoryId)) g.cats.set(m.categoryId, (g.cats.get(m.categoryId) ?? 0) + 1)
    groups.set(k, g)
  }
  return [...groups.values()]
    .filter((g) => g.count >= min)
    .sort((a, b) => b.count - a.count || Math.abs(b.total) - Math.abs(a.total))
    .slice(0, limit)
    .map((g) => {
      const samples = [...g.concepts].sort((a, b) => b[1] - a[1]).map(([c]) => c)
      // La que más tienen ya, si encaja con el sentido del dinero (o es un traspaso).
      const usual = [...g.cats]
        .sort((a, b) => b[1] - a[1])
        .map(([id]) => id)
        .find((id) => kindOf.get(id) === g.kind || kindOf.get(id) === 'transfer')
      const auto = usual ? undefined : classify({ concept: samples[0], amount: g.kind === 'expense' ? -1 : 1 })
      const existing = usual ?? (auto && findCategory(auto, categories))
      return {
        pattern: g.pattern,
        kind: g.kind,
        count: g.count,
        total: Math.round(g.total * 100) / 100,
        samples: samples.slice(0, 3),
        categoryId: existing,
        newCategory: existing ? undefined : auto,
      }
    })
}
