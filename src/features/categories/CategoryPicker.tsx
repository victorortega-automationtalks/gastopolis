import clsx from 'clsx'
import { Check } from 'lucide-react'
import type { CSSProperties } from 'react'
import { withAlpha } from '../../lib/color'
import type { CatStats } from '../../model/categoryStats'
import type { Category } from '../../model/types'
import { CategoryIcon } from '../../ui/icons'

/** Categorías como botones con sus movimientos: se tocan para elegirlas. */
export function CategoryPicker({
  options,
  stats,
  picked,
  onToggle,
}: {
  options: Category[]
  stats: Map<string, CatStats>
  picked: string[]
  onToggle: (id: string) => void
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((c) => {
        const on = picked.includes(c.id)
        return (
          <button
            key={c.id}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(c.id)}
            className={clsx(
              'flex items-center gap-2 rounded-xl border px-3 py-2 text-sm font-medium transition active:scale-[0.97]',
              on ? 'chip-ink' : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2',
            )}
            style={on ? ({ '--c': c.color, borderColor: c.color, background: withAlpha(c.color, 0.2) } as CSSProperties) : undefined}
          >
            {on ? <Check size={15} /> : <CategoryIcon name={c.icon} size={15} className="text-ink-muted" />}
            {c.name}
            <span className={clsx('num text-xs', !on && 'text-ink-muted')}>{(stats.get(c.id)?.count ?? 0).toLocaleString('es-ES')}</span>
          </button>
        )
      })}
    </div>
  )
}
