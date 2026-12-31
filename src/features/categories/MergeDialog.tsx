import { ArrowRight, Merge } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useCategories, useRules, useSettings } from '../../data/hooks'
import { mergeCategories, undoCategoryChange } from '../../data/repo'
import { mergedBudget } from '../../model/categoryOps'
import type { CatStats } from '../../model/categoryStats'
import { fmtMoney } from '../../model/format'
import type { Kind } from '../../model/types'
import { useUI } from '../../store/ui'
import { Button, CategoryChip, Field, Modal, Money } from '../../ui/components/primitives'
import { CategoryPicker } from './CategoryPicker'
import { flattenTree } from './tree'

/** Juntar varias categorías en una: se eligen, se dice cómo queda y sus movimientos van todos a ella. */
export function MergeDialog({ kind, stats, onClose }: { kind: Kind; stats: Map<string, CatStats>; onClose: () => void }) {
  const categories = useCategories()
  const rules = useRules()
  const settings = useSettings()
  const toast = useUI((s) => s.toast)
  const [picked, setPicked] = useState<string[]>([])
  const [keepId, setKeepId] = useState<string | null>(null)
  const [name, setName] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const options = useMemo(() => flattenTree(categories.filter((c) => c.kind === kind)).map((x) => x.category), [categories, kind])
  const chosen = picked.map((id) => options.find((c) => c.id === id)).filter((c) => !!c)
  const count = (id: string) => stats.get(id)?.count ?? 0
  // Mientras no se diga otra cosa, se queda la que más movimientos tiene.
  const keep = chosen.find((c) => c.id === keepId) ?? [...chosen].sort((a, b) => count(b.id) - count(a.id))[0]
  const gone = chosen.filter((c) => c !== keep)
  const finalName = name ?? keep?.name ?? ''
  const taken = categories.some((c) => c.kind === kind && !picked.includes(c.id) && c.name.trim().toLowerCase() === finalName.trim().toLowerCase())
  const ready = gone.length > 0 && !!finalName.trim() && !taken

  const movements = chosen.reduce((n, c) => n + count(c.id), 0)
  const total = chosen.reduce((n, c) => n + (stats.get(c.id)?.total ?? 0), 0)
  const moving = rules.filter((r) => gone.some((c) => c.id === r.set.categoryId)).length
  const nested = categories.some((c) => gone.some((g) => g.id === c.parentId))
  const budget = keep && mergedBudget(keep, gone)

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  const save = async () => {
    if (!ready || busy) return
    setBusy(true)
    try {
      const change = await mergeCategories(picked, keep.id, { name: finalName })
      // Si se estaba filtrando por una que ya no existe, ahora es la fusionada.
      const { filters, setFilters } = useUI.getState()
      if (filters.categoryIds.some((id) => picked.includes(id)))
        setFilters({ categoryIds: [...new Set(filters.categoryIds.map((id) => (picked.includes(id) ? keep.id : id)))] })
      toast(`Fusionadas en «${finalName.trim()}» · ${movements.toLocaleString('es-ES')} movimientos`, 'ok', {
        label: 'Deshacer',
        run: () => void undoCategoryChange(change).then(() => toast('Vuelven a estar separadas')),
      })
      onClose()
    } catch (e) {
      toast((e as Error).message, 'error')
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title="Fusionar categorías"
      dirty={picked.length > 1}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" disabled={!ready || busy} onClick={() => void save()}>
            <Merge size={15} /> {chosen.length > 1 ? `Fusionar ${chosen.length} en una` : 'Fusionar'}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-ink-muted">Toca las que quieras juntar. No se pierde ningún movimiento: van todos a la que se queda.</p>
      <CategoryPicker options={options} stats={stats} picked={picked} onToggle={toggle} />

      {gone.length > 0 && (
        <div className="fade-in mt-5 grid gap-4 rounded-2xl border border-line-strong bg-surface p-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {gone.map((c) => (
              <CategoryChip key={c.id} category={c} />
            ))}
            <ArrowRight size={16} className="text-ink-muted" />
            <CategoryChip category={{ ...keep, name: finalName.trim() || keep.name }} />
            <span className="text-ink-muted">
              <span className="num">{movements.toLocaleString('es-ES')}</span> movimientos · <Money value={total} kind={kind} />
            </span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Se queda (con su color, icono y grupo)">
              <select
                className="field"
                value={keep.id}
                onChange={(e) => {
                  setKeepId(e.target.value)
                  setName(null)
                }}
              >
                {chosen.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Se llamará" hint={taken ? 'Ya tienes otra con ese nombre: tócala arriba para fusionarla también.' : undefined}>
              <input className="field" value={finalName} onChange={(e) => setName(e.target.value)} />
            </Field>
          </div>
          {(moving > 0 || nested || (budget != null && budget !== keep.budgetMonthly)) && (
            <p className="text-xs text-ink-muted">
              {moving > 0 && `${moving === 1 ? 'Su regla pasa' : `Sus ${moving} reglas pasan`} también. `}
              {nested && 'Sus subcategorías se quedan dentro de la fusionada. '}
              {budget != null &&
                budget !== keep.budgetMonthly &&
                `Los presupuestos se suman: ${fmtMoney(budget, { currency: settings.currency, locale: settings.locale })} al mes.`}
            </p>
          )}
        </div>
      )}
    </Modal>
  )
}
