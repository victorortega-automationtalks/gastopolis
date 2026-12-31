import { ChevronDown } from 'lucide-react'
import clsx from 'clsx'
import { useMemo, useState } from 'react'
import { useBizumKept } from '../../data/hooks'
import { classifyMany, undoClassified } from '../../data/repo'
import { autoContext } from '../../model/autocat'
import { bizumCategoryId, bizumGroups, type BizumGroup } from '../../model/bizumReview'
import { displayName } from '../../model/concept'
import type { Category, Movement } from '../../model/types'
import { useUI } from '../../store/ui'
import { Button, Card, Money } from '../../ui/components/primitives'
import { CategorySelect } from '../categories/CategorySelect'

const AUTO = '__auto'
const count = (n: number) => `${n.toLocaleString('es-ES')} ${n === 1 ? 'pago' : 'pagos'}`
const size = (gs: BizumGroup[]) => gs.reduce((n, g) => n + g.ids.length, 0)

/**
 * Lo que está en «Bizum enviados» pero dice en qué fue. Ya tiene categoría, así que no cuenta como pendiente: se ofrece
 * aparte, siempre viendo antes qué se mueve. Lo que se deja como está se apunta en el historial y no se vuelve a preguntar.
 */
export function BizumCard({ movements, categories }: { movements: Movement[]; categories: Category[] }) {
  const toast = useUI((s) => s.toast)
  const kept = useBizumKept(bizumCategoryId(categories))
  // Una vez al entrar: recorrerlo todo a cada toque se notaría.
  const [ctx] = useState(() => autoContext(movements))
  const groups = useMemo(() => (kept ? bizumGroups(movements, categories, ctx, kept) : []), [movements, categories, ctx, kept])
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const bizum = bizumCategoryId(categories)
  if (!groups.length || !bizum) return null

  const valueOf = (g: BizumGroup) => chosen[g.id] ?? g.option.categoryId ?? AUTO
  const moving = groups.filter((g) => valueOf(g) !== bizum)

  const save = async (keepAll: boolean) => {
    setBusy(true)
    try {
      const ids = await classifyMany(
        groups.map((g) => {
          const v = keepAll ? bizum : valueOf(g)
          return { name: displayName(g.concept), ids: g.ids, ...(v === AUTO ? { auto: g.option.auto } : { categoryId: v }) }
        }),
      )
      const text = keepAll || !moving.length ? 'Se quedan en Bizum enviados' : `${count(size(moving))} en su categoría`
      toast(text, 'ok', { label: 'Deshacer', run: () => void undoClassified(ids) })
      setChosen({})
      setOpen(false)
    } catch (e) {
      toast(`No se ha podido guardar: ${e instanceof Error ? e.message : String(e)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-60">
          <h3 className="font-medium">{count(size(groups))} por Bizum ya dicen en qué fueron</h3>
          <p className="text-sm text-ink-muted">Están en «Bizum enviados». Mira dónde irían antes de moverlos.</p>
        </div>
        <div className="flex gap-2 max-sm:w-full">
          <Button variant="ghost" disabled={busy} onClick={() => void save(true)}>
            Dejarlos así
          </Button>
          <Button className="max-sm:flex-1" onClick={() => setOpen(!open)} aria-expanded={open}>
            Revisar <ChevronDown size={15} className={clsx('transition-transform', open && 'rotate-180')} />
          </Button>
        </div>
      </div>
      {open && (
        <div className="fade-in mt-3 border-t border-line">
          <ul className="divide-y divide-line">
            {groups.map((g) => (
              <li key={g.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-2.5 sm:grid-cols-[minmax(0,1fr)_auto_15rem]">
                <div className="min-w-0">
                  <div className="truncate text-sm" title={g.concept}>
                    {displayName(g.concept)}
                  </div>
                  {g.ids.length > 1 && <div className="text-xs text-ink-muted">{count(g.ids.length)}</div>}
                </div>
                <Money value={g.total} kind="expense" className="text-sm" />
                <CategorySelect
                  className="max-sm:col-span-2"
                  value={valueOf(g)}
                  onChange={(id) => setChosen((c) => ({ ...c, [g.id]: id || bizum }))}
                  kinds={['expense', 'transfer']}
                  extra={g.option.auto ? [{ value: AUTO, label: `${g.option.name} (nueva)` }] : []}
                  placeholder="Dejar en Bizum enviados"
                  aria-label={`Categoría de ${displayName(g.concept)}`}
                />
              </li>
            ))}
          </ul>
          <div className="flex justify-end border-t border-line pt-3">
            <Button variant="primary" className="max-sm:w-full" disabled={busy} onClick={() => void save(false)}>
              {moving.length ? `Mover ${count(size(moving))}` : 'Dejarlos así'}
            </Button>
          </div>
        </div>
      )}
    </Card>
  )
}
