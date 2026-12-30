import { Check } from 'lucide-react'
import { useState } from 'react'
import { useSettings } from '../../data/hooks'
import { setBudgets } from '../../data/repo'
import { parseAmount } from '../../import/values'
import type { BudgetSuggestion } from '../../model/budgets'
import { fmtMoney } from '../../model/format'
import { useUI } from '../../store/ui'
import { Button, Modal } from '../../ui/components/primitives'
import { CategoryIcon } from '../../ui/icons'

/** Propuesta de presupuestos con lo que ya gastas: se aceptan todos de un toque, o se ajusta y se quita lo que no. */
export function BudgetSuggestionsDialog({ suggestions, onClose }: { suggestions: BudgetSuggestion[]; onClose: () => void }) {
  const settings = useSettings()
  const toast = useUI((s) => s.toast)
  const [off, setOff] = useState<Set<string>>(new Set())
  const [edited, setEdited] = useState<Record<string, string>>({})
  const money = (v: number) => fmtMoney(v, { currency: settings.currency, locale: settings.locale })
  const amountOf = (s: BudgetSuggestion) => (edited[s.category.id] == null ? s.suggested : Math.abs(parseAmount(edited[s.category.id]) ?? 0))
  const chosen = suggestions.filter((s) => !off.has(s.category.id) && amountOf(s) > 0)

  const toggle = (id: string) =>
    setOff((o) => {
      const n = new Set(o)
      if (!n.delete(id)) n.add(id)
      return n
    })
  const save = async () => {
    await setBudgets(chosen.map((s) => ({ id: s.category.id, budget: amountOf(s) })))
    toast(`${chosen.length === 1 ? 'Presupuesto puesto' : `${chosen.length} presupuestos puestos`}. Si te pasas, lo verás en Inicio.`, 'ok', {
      label: 'Deshacer',
      run: () => void setBudgets(chosen.map((s) => ({ id: s.category.id, budget: undefined }))),
    })
    onClose()
  }

  return (
    <Modal
      open
      onClose={onClose}
      dirty={off.size > 0 || Object.keys(edited).length > 0}
      title="Presupuestos sugeridos"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Ahora no
          </Button>
          <Button variant="primary" disabled={!chosen.length} onClick={save}>
            <Check size={15} /> {chosen.length === 1 ? 'Poner 1 presupuesto' : `Poner ${chosen.length} presupuestos`}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-ink-muted">
        Salen de lo que gastas en un mes normal, así que no te aprietan: solo avisan si un mes se va de lo habitual. Los gastos fijos, como el alquiler, no
        están porque no se deciden cada día.
      </p>
      <ul className="divide-y divide-line">
        {suggestions.map((s) => {
          const on = !off.has(s.category.id)
          return (
            <li key={s.category.id} className="flex items-center gap-3 py-2">
              <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3">
                <input type="checkbox" checked={on} onChange={() => toggle(s.category.id)} className="h-5 w-5 shrink-0 accent-accent" />
                <CategoryIcon name={s.category.icon} size={16} className="shrink-0 text-ink-muted" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{s.category.name}</span>
                  <span className="block text-xs text-ink-muted">un mes normal, {money(s.usual)}</span>
                </span>
              </label>
              <input
                className="field num w-24 text-right"
                inputMode="decimal"
                disabled={!on}
                value={edited[s.category.id] ?? String(s.suggested)}
                onChange={(e) => setEdited({ ...edited, [s.category.id]: e.target.value })}
                aria-label={`Presupuesto mensual de ${s.category.name}`}
              />
            </li>
          )
        })}
      </ul>
    </Modal>
  )
}
