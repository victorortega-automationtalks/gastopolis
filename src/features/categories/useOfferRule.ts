import { useCategories, useRawMovements, useRules } from '../../data/hooks'
import { applyRulesToExisting, createRule } from '../../data/repo'
import { compileRules } from '../../model/rules'
import { rulePattern, sharedWords } from '../../model/ruleSuggest'
import type { Category, Movement } from '../../model/types'
import { ownWords } from '../../model/virtual'
import { useUI } from '../../store/ui'

/**
 * Tras cambiar a mano la categoría de un movimiento, lo dice y ofrece que sea siempre así: el próximo «Repsol» ya llega a
 * Gasolina, y los que había se corrigen también. Con el texto que identifica al comercio, no con el concepto entero. No se
 * ofrece si ya hay una regla para él, si es un pago a una persona o si no dice nada con que reconocerlo.
 */
export function useOfferRule() {
  const toast = useUI((s) => s.toast)
  const rules = useRules()
  const categories = useCategories()
  const { movements } = useRawMovements()
  return (message: string, { concept, amount }: Pick<Movement, 'concept' | 'amount'>, category: Pick<Category, 'id' | 'name' | 'kind'>) => {
    const pattern = rulePattern(concept, sharedWords(movements.map((m) => m.concept)))
    if (!pattern || !ownWords(pattern) || compileRules(rules, categories).categoryFor(concept, category.kind, amount)) return toast(message)
    toast(message, 'ok', {
      label: `Siempre «${pattern.length > 18 ? pattern.slice(0, 17) + '…' : pattern}» → ${category.name}`,
      run: async () => {
        const n = await applyRulesToExisting(await createRule({ matchType: 'contains', pattern, categoryId: category.id }))
        toast(n ? `Regla creada · ${n === 1 ? '1 movimiento más corregido' : `${n} movimientos más corregidos`}` : 'Regla creada: se aplicará a lo que llegue')
      },
    })
  }
}
