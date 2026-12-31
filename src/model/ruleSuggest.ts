import { normalizeKey } from '../lib/text'
import { classify, findCategory, isPersonal, type AutoCategory } from './autocat'
import { ruleMatcher } from './rules'
import type { Category, Kind, Movement, Rule } from './types'

/**
 * Sugerencias de reglas: los conceptos que más se repiten y aún no cubre ninguna regla, con el texto que conviene
 * buscar («revolut» para «Revolut**1234* Dublin 0000» y «Revolut**5678* Dublin 0100») y una categoría propuesta.
 */

/** Palabras de relleno al principio de los conceptos del banco: no sirven para reconocer al comercio. */
const LEADING = new Set(
  'compra compras en pago pagos www com at devolucion devoluciones abono reembolso refund cargo recibo adeudo tarj tarjeta trf transf de del la el los las e s sp p n'.split(
    ' ',
  ),
)
/** Primeras palabras demasiado genéricas para ir solas: se añade la siguiente («hotel at» no, «consulta dental» sí). */
const VAGUE = new Set(
  (
    'real hotel hostal consulta viajes clinica clin farmacia restaurante bar cafeteria taberna tienda tiendas super supermercado gasolinera estacion banco dinero gasto interno interna trans traspaso ' +
    'cafe meson bodega cerveceria pizzeria panaderia pasteleria heladeria churreria carniceria fruteria bazar kiosko kiosco estanco libreria ferreteria peluqueria barberia alimentacion supermercados autoservicio ' +
    'area areas servicio servicios parking aparcamiento peaje autopista taller talleres auto autos moto motos centro comercial mercado plaza calle avenida gran casa hermanos grupo nuevo nueva punto puerta parque ' +
    'hospital colegio universidad academia gimnasio club asociacion ayuntamiento comunidad sala teatro cine cines premium plan online digital global international internacional shop store san santa sociedad ' +
    'madrid barcelona valencia sevilla zaragoza malaga murcia palma bilbao alicante cordoba valladolid vigo gijon coruna granada vitoria oviedo santander toledo salamanca burgos espana spain ' +
    'hospitalet terrassa badalona sabadell mostoles jerez alcala leganes fuenlabrada getafe almeria castellon elche cartagena albacete alcorcon logrono badajoz huelva lleida marbella leon tarragona ' +
    'parla mataro torrejon alcobendas reus telde ourense lugo caceres girona pamplona cadiz jaen algeciras barakaldo getxo donostia rivas coslada majadahonda valdemoro aranjuez pinto torrevieja orihuela ' +
    'benidorm gandia sagunto paterna torrent estepona fuengirola torremolinos benalmadena motril linares ubeda merida plasencia guadalajara cuenca segovia avila soria zamora palencia ponferrada huesca ' +
    'teruel tudela irun eibar aviles siero torrelavega pontevedra santiago ferrol ceuta melilla ibiza mahon arrecife arona amsterdam dublin london paris luxembourg lisboa'
  ).split(' '),
)
/** De una misma marca, cosas distintas: un viaje de Uber no es un pedido de comida ni su suscripción. */
const PRODUCTS: Record<string, RegExp> = { uber: /^(?:eats|one|rides|trip)$/, amazon: /^prime$/, bolt: /^(?:food|plus)$/, glovo: /^prime$/ }
/** Pasarelas de pago: quien cobra viene detrás («Paypal *tienda», «Sumup *bar pepe»). */
const GATEWAYS = new Set('klarna paypal sumup zettle izettle stripe square sq mollie payu paddle'.split(' '))
/** «PayPal Europe S.à r.l.» es la propia pasarela, no una tienda. */
const GATEWAY_SELF = new Set(['europe', 'payment', 'payments'])
/** ¿Es una marca del catálogo? Entonces basta su nombre, aunque sea corto. */
const brands = new Map<string, boolean>()
function isBrand(word: string): boolean {
  let b = brands.get(word)
  if (b === undefined) brands.set(word, (b = !!classify({ concept: word, amount: -1 })))
  return b
}

/** Las palabras de un concepto que podrían identificar al comercio, en orden y con su sitio en el texto. */
function tokensOf(key: string): { gateway?: string; self?: boolean; tokens: { w: string; i: number }[] } {
  let gateway: string | undefined
  const tokens: { w: string; i: number }[] = []
  for (const t of key.matchAll(/[a-z0-9ñ]+/g)) {
    const w = t[0]
    if (!tokens.length && !gateway && GATEWAYS.has(w)) gateway = w
    else if (gateway && !tokens.length && GATEWAY_SELF.has(w)) return { gateway, self: true, tokens }
    // Con una pasarela, el nombre del vendedor puede llevar números («tienda99»).
    else if (!LEADING.has(w) && (!/\d/.test(w) || (gateway && /[a-z]{4}/.test(w)))) tokens.push({ w, i: t.index })
  }
  return { gateway, tokens }
}

/** La marca o la pasarela que agrupa cosas distintas («uber», «klarna»), si el concepto es de una. */
export function brandOf(concept: string): string | undefined {
  const { gateway, tokens } = tokensOf(normalizeKey(concept))
  return gateway ?? (tokens[0] && PRODUCTS[tokens[0].w] ? tokens[0].w : undefined)
}

/**
 * Palabras que salen detrás del nombre de muchos comercios distintos: tu pueblo, sobre todo («Shell Zurbalejos», «Bar Pepe
 * \\zurbalejos»). Solas no identifican a ninguno: una regla «contiene zurbalejos» se lo llevaría todo.
 */
export function sharedWords(concepts: Iterable<string>, min = 3): Set<string> {
  const heads = new Map<string, Set<string>>()
  for (const c of new Set(concepts)) {
    if (isPersonal(c)) continue
    const [first, ...rest] = tokensOf(normalizeKey(c)).tokens
    for (const { w } of rest) {
      if (w.length < 4 || w === first.w) continue
      const set = heads.get(w)
      if (set) set.add(first.w)
      else heads.set(w, new Set([first.w]))
    }
  }
  return new Set([...heads].flatMap(([w, h]) => (h.size >= min ? [w] : [])))
}

/**
 * El texto de la regla para un concepto: la primera palabra que identifica al comercio (sin números) o, si es genérica
 * o tan corta que saldría dentro de otras («rino» en «marino»), esa y la siguiente. Siempre un trozo literal del
 * concepto, para que «contiene» lo encuentre. Lo que pagas a una persona (Bizum…) no tiene: cada vez es por una cosa.
 * `shared`: las palabras que en tus movimientos comparten muchos comercios (`sharedWords`).
 */
export function rulePattern(concept: string, shared?: Set<string>): string | undefined {
  if (isPersonal(concept)) return undefined
  const key = normalizeKey(concept)
  const { gateway, self, tokens } = tokensOf(key)
  const [first, ...rest] = tokens
  if (!first || self) return gateway
  const upTo = (t: { w: string; i: number }) => key.slice(first.i, t.i + t.w.length)
  const product = PRODUCTS[first.w] && rest.find((t) => PRODUCTS[first.w].test(t.w))
  if (product) return upTo(product)
  const second = rest.find((t) => t.w.length >= 3)
  const both = second && upTo(second)
  if (first.w.length < 3) return both
  const vague = VAGUE.has(first.w) || !!shared?.has(first.w)
  if (first.w.length > 4 && !vague) return first.w
  if (first.w.length === 4 && !vague && isBrand(first.w)) return first.w
  return both ?? (first.w.length >= 4 ? first.w : undefined)
}

/**
 * Reglas de una palabra que se llevan más de la cuenta: la que ha resultado ser un pueblo («zurbalejos», por «Zurbalejos
 * Centro»; `place`) o una marca o pasarela con cosas distintas («uber», «klarna»). Se quedan con el nombre completo del
 * comercio por el que se hicieron. Si ninguno empieza por esa palabra, la escribiste tú a propósito («oropesa» → Viajes) y
 * no se toca.
 */
export function narrowRules(rules: Rule[], movements: Pick<Movement, 'concept' | 'categoryId'>[]): { id: string; pattern: string; place: boolean }[] {
  const single = rules.filter((r) => r.matchType === 'contains' && /^[a-zñ]+$/.test(normalizeKey(r.pattern)))
  if (!single.length) return []
  const shared = sharedWords(movements.map((m) => m.concept))
  return single.flatMap((r) => {
    const word = normalizeKey(r.pattern)
    const place = shared.has(word)
    if (!place && !PRODUCTS[word] && !GATEWAYS.has(word)) return []
    const names = new Map<string, number>()
    for (const m of movements) {
      if (m.categoryId !== r.set.categoryId || isPersonal(m.concept)) continue
      const key = normalizeKey(m.concept)
      if (!key.includes(word)) continue
      const { gateway, tokens } = tokensOf(key)
      if (gateway !== word && tokens[0]?.w !== word) continue
      const p = rulePattern(m.concept, shared)
      if (p && p !== word) names.set(p, (names.get(p) ?? 0) + 1)
    }
    const pattern = [...names].sort((a, b) => b[1] - a[1])[0]?.[0]
    return pattern ? [{ id: r.id, pattern, place }] : []
  })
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
  const shared = sharedWords(movements.map((m) => m.concept))
  const reserve = new Set(reserveIds)
  const kindOf = new Map(categories.map((c) => [c.id, c.kind]))
  const groups = new Map<
    string,
    { pattern: string; kind: 'expense' | 'income'; count: number; total: number; concepts: Map<string, number>; cats: Map<string, number> }
  >()
  for (const m of movements) {
    if (!m.amount || tests.some((t) => t(m.concept))) continue
    const pattern = rulePattern(m.concept, shared)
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
    .flatMap((g): RuleSuggestion[] => {
      const samples = [...g.concepts].sort((a, b) => b[1] - a[1]).map(([c]) => c)
      // La que más tienen ya, si encaja con el sentido del dinero (o es un traspaso).
      const usual = [...g.cats]
        .sort((a, b) => b[1] - a[1])
        .map(([id]) => id)
        .find((id) => kindOf.get(id) === g.kind || kindOf.get(id) === 'transfer')
      const auto = usual ? undefined : classify({ concept: samples[0], amount: g.kind === 'expense' ? -1 : 1 })
      // Lo que devuelve un comercio va con sus compras: la regla de las compras ya vale para eso.
      if (g.kind === 'income' && auto?.kind === 'expense') return []
      const existing = usual ?? (auto && findCategory(auto, categories))
      return [
        {
          pattern: g.pattern,
          kind: g.kind,
          count: g.count,
          total: Math.round(g.total * 100) / 100,
          samples: samples.slice(0, 3),
          categoryId: existing,
          newCategory: existing ? undefined : auto,
        },
      ]
    })
    .slice(0, limit)
}
