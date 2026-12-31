import clsx from 'clsx'
import { ChevronDown, History as HistoryIcon, Undo2 } from 'lucide-react'
import { useState } from 'react'
import { useClassified, useCategoryMap } from '../../data/hooks'
import { changeClassified } from '../../data/repo'
import { dayLabel } from '../../model/movementList'
import { isoOf, today } from '../../model/period'
import type { ClassifiedEntry, Kind } from '../../model/types'
import { useUI } from '../../store/ui'
import { Button, Card } from '../../ui/components/primitives'
import { CategorySelect } from '../categories/CategorySelect'
import { Breakdown } from './Breakdown'
import { CategoryBadge } from './Row'

const PAGE = 30
const time = (at: number) => new Date(at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })

/** Lo que has decidido, por días: cada decisión se puede abrir, cambiar o deshacer. */
export function ClassifyHistory({ onUndo }: { onUndo: (e: ClassifiedEntry) => void }) {
  const entries = useClassified()
  const [shown, setShown] = useState(PAGE)
  if (!entries.length)
    return (
      <Card className="flex flex-col items-center gap-3 px-6 py-14 text-center">
        <HistoryIcon size={32} className="text-ink-muted" />
        <p className="text-sm text-ink-muted">Aquí se apunta cada cosa que clasifiques, para poder cambiarla o deshacerla cuando quieras.</p>
      </Card>
    )
  const days = new Map<string, ClassifiedEntry[]>()
  for (const e of entries.slice(0, shown)) {
    const d = isoOf(new Date(e.at))
    days.set(d, [...(days.get(d) ?? []), e])
  }
  return (
    <div className="grid grid-cols-1 gap-4">
      {[...days].map(([day, list]) => (
        <Card key={day} className="p-2 sm:p-3">
          <h2 className="px-3 pt-2 pb-1 text-sm font-semibold text-ink-muted">{dayLabel(day, today())}</h2>
          {list.map((e) => (
            <Entry key={e.id} entry={e} onUndo={() => onUndo(e)} />
          ))}
        </Card>
      ))}
      {entries.length > shown && (
        <Button variant="ghost" onClick={() => setShown((n) => n + PAGE * 2)}>
          Ver más ({(entries.length - shown).toLocaleString('es-ES')})
        </Button>
      )}
    </div>
  )
}

function Entry({ entry: e, onUndo }: { entry: ClassifiedEntry; onUndo: () => void }) {
  const catMap = useCategoryMap()
  const toast = useUI((s) => s.toast)
  const [open, setOpen] = useState(false)
  const cat = catMap.get(e.categoryId)
  const name = cat?.name ?? e.categoryName
  const n = e.items.length
  const kinds = [...new Set<Kind>([...e.items.map((x) => x.kind), 'expense', 'transfer', ...(cat ? [cat.kind] : [])])]
  const change = async (id: string) => {
    if (!id || id === e.categoryId) return
    await changeClassified(e.id, id)
    toast(`${e.name} → ${catMap.get(id)?.name ?? 'otra categoría'}`)
  }
  return (
    <div className={clsx('rounded-xl transition-colors', open ? 'bg-surface-2 ring-1 ring-line-strong' : 'hover:bg-surface-2')}>
      <div className="flex items-center gap-1 pr-2">
        <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-2.5 text-left">
          <CategoryBadge category={cat} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{e.name}</span>
            <span className="block truncate text-xs text-ink-muted">
              <span className="font-medium text-ink">{name}</span> · {n === 1 ? '1 movimiento' : `${n} movimientos`} · {time(e.at)}
            </span>
          </span>
          <ChevronDown size={16} className={clsx('shrink-0 text-ink-muted transition-transform', open && 'rotate-180')} />
        </button>
        <Button variant="ghost" onClick={onUndo} aria-label={`Deshacer ${e.name}`}>
          <Undo2 size={15} /> <span className="max-sm:hidden">Deshacer</span>
        </Button>
      </div>
      {open && (
        <div className="fade-in grid gap-3 px-3 pb-3">
          {!e.turned && (
            <div className="flex flex-wrap items-center gap-2 text-sm text-ink-muted">
              Cambiar a
              <CategorySelect
                className="min-w-44 flex-1 sm:max-w-64"
                value={cat ? e.categoryId : ''}
                kinds={kinds}
                aria-label={`Categoría de ${e.name}`}
                onChange={(id) => void change(id)}
              />
              {e.ruleId && <span className="text-xs">Vale también para los que lleguen después.</span>}
            </div>
          )}
          <Breakdown ids={e.items.map((x) => x.id)} title={e.name} />
        </div>
      )}
    </div>
  )
}
