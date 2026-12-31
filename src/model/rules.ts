import { normalizeKey } from '../lib/text'
import { returnCategoryIds } from './autocat'
import type { Category, Kind, Movement, Rule } from './types'

export const MATCH_LABEL: Record<Rule['matchType'], string> = {
  contains: 'contiene',
  equals: 'es exactamente',
  regex: 'expresión regular',
}

/** Con estas letras o menos, la palabra entera: «zara» no es «Zaragoza». */
const SHORT = 4

/** «Contiene», por palabras: el texto empieza donde empieza una («uber» no es «Tuberías»). Sin lookbehind: hay iPhone que no lo entienden. */
function containsMatcher(key: string): (concept: string) => boolean {
  const last = /[a-z]+$/.exec(key)?.[0] ?? ''
  const text = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`${/^[a-z]/.test(key) ? '(?:^|[^a-z])' : ''}${text}${last && last.length <= SHORT ? '(?![a-z])' : ''}`)
  return (c) => {
    const k = normalizeKey(c)
    return k.includes(key) && re.test(k)
  }
}

/** Compila la condición de una regla. Una expresión regular inválida no coincide con nada (y la UI lo avisa). */
export function ruleMatcher(rule: Pick<Rule, 'matchType' | 'pattern'>): (concept: string) => boolean {
  const key = normalizeKey(rule.pattern)
  if (!key) return () => false
  if (rule.matchType === 'equals') return (c) => normalizeKey(c) === key
  if (rule.matchType === 'contains') return containsMatcher(key)
  try {
    const re = new RegExp(rule.pattern, 'i')
    return (c) => re.test(c) || re.test(normalizeKey(c))
  } catch {
    return () => false
  }
}

export function isValidRegex(pattern: string): boolean {
  try {
    new RegExp(pattern, 'i')
    return true
  } catch {
    return false
  }
}

/**
 * Una regla puede llevar un gasto a otra categoría de gasto o a una de transferencia, nunca un gasto a ingreso.
 * Una transferencia solo pasa a gasto si sale dinero, y a ingreso si entra: el signo no se da la vuelta.
 */
export function ruleAppliesTo(ruleKind: Kind, movementKind: Kind, amount: number): boolean {
  if (ruleKind === movementKind || ruleKind === 'transfer') return true
  if (movementKind !== 'transfer') return false
  return ruleKind === 'expense' ? amount < 0 : amount > 0
}

export interface CompiledRules {
  /** Categoría que asignan las reglas a un concepto (la primera activa por prioridad que coincide), o undefined. */
  categoryFor: (concept: string, kind: Kind, amount: number) => string | undefined
}

export function compileRules(rules: Rule[], categories: Pick<Category, 'id' | 'name' | 'kind'>[]): CompiledRules {
  const kindOf = new Map(categories.map((c) => [c.id, c.kind]))
  // «Bizum recibidos» solo recibe: aunque sea de gasto (lo que entra resta), una regla suya no vale para lo que pagas.
  const receives = returnCategoryIds(categories)
  const active = rules
    .filter((r) => r.enabled && r.set.categoryId && kindOf.has(r.set.categoryId))
    .sort((a, b) => a.priority - b.priority)
    .map((r) => ({ id: r.set.categoryId!, test: ruleMatcher(r), kind: kindOf.get(r.set.categoryId!)!, receives: receives.has(r.set.categoryId!) }))
  return {
    categoryFor: (concept, kind, amount) => active.find((a) => (a.receives ? amount > 0 : ruleAppliesTo(a.kind, kind, amount)) && a.test(concept))?.id,
  }
}

export interface RuleChange {
  movement: Movement
  toCategoryId: string
}

/** Qué movimientos cambiarían de categoría si se aplicaran las reglas ahora. */
export function previewRules(rules: Rule[], categories: Category[], movements: Movement[]): RuleChange[] {
  const compiled = compileRules(rules, categories)
  const out: RuleChange[] = []
  for (const m of movements) {
    const to = compiled.categoryFor(m.concept, m.kind, m.amount)
    if (to && to !== m.categoryId) out.push({ movement: m, toCategoryId: to })
  }
  return out
}

/** Cuántos movimientos cumplen una condición (para la vista previa al escribirla). */
export function countMatches(rule: Pick<Rule, 'matchType' | 'pattern'>, movements: Movement[]): number {
  const test = ruleMatcher(rule)
  let n = 0
  for (const m of movements) if (test(m.concept)) n++
  return n
}
