import clsx from 'clsx'
import { Check, ChevronDown, Clock3 } from 'lucide-react'
import { memo, useEffect, useRef, useState, type CSSProperties } from 'react'
import { withAlpha } from '../../lib/color'
import { kindsFor, type CategoryOption, type ClassifyRow } from '../../model/classify'
import { displayName } from '../../model/concept'
import { fmtDate } from '../../model/format'
import { shopType } from '../../model/mcc'
import type { Category } from '../../model/types'
import { Button, Money } from '../../ui/components/primitives'
import { CategoryIcon } from '../../ui/icons'
import { CategorySelect } from '../categories/CategorySelect'
import { Breakdown } from './Breakdown'
import { CONCEPT_W, type OptionGrid } from './grid'

export interface Choices {
  grid: OptionGrid
  /** Las categorías que caben, en su sitio de siempre. */
  options: CategoryOption[]
  /** Nombres de las que son propias de ese comercio: se destacan. */
  hints: string[]
}

const GRAY = '#888888'

/** El icono de una categoría sobre su color. */
export function CategoryBadge({ category, className }: { category?: Category; className?: string }) {
  const color = category?.color ?? GRAY
  return (
    <span
      className={clsx('chip-ink flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', className)}
      style={{ '--c': color, background: withAlpha(color, 0.15) } as CSSProperties}
    >
      <CategoryIcon name={category?.icon ?? 'CircleDashed'} size={17} />
    </span>
  )
}

/**
 * Un comercio por clasificar. Cerrada, una línea con lo justo; abierta, las categorías, sus movimientos con fecha y la
 * nota. `memo`: al tocar una solo se repintan esa y la que se abre.
 */
export const Row = memo(function Row({
  row: r,
  open,
  focus,
  choices,
  from,
  done,
  catMap,
  onOpen,
  onPick,
  onSkip,
}: {
  row: ClassifyRow
  open: boolean
  /** Lleva el foco al abrirse (se ha llegado aquí al clasificar la anterior). */
  focus: boolean
  /** Las categorías a la vista, si está abierta o lo están todas. */
  choices?: Choices
  /** De qué cuentas viene. */
  from: string
  /** La categoría que se le acaba de poner: se marca y se va. */
  done?: string
  catMap: Map<string, Category>
  onOpen: (id: string | null) => void
  onPick: (r: ClassifyRow, o: CategoryOption) => void
  /** Dejarlo para el final. Sin él, no se ofrece. */
  onSkip?: (r: ClassifyRow) => void
}) {
  const [other, setOther] = useState(false)
  const header = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (open && focus) header.current?.focus({ preventScroll: true })
  }, [open, focus])
  const name = displayName(r.samples[0])
  const grid = choices?.grid
  const hint = r.hints > 0 ? r.options[0] : undefined
  const n = r.ids.length
  const category = (o?: CategoryOption) => (o?.categoryId ? catMap.get(o.categoryId) : undefined)

  if (done)
    return (
      <div className="row-out">
        <div>
          <div className="flex items-center gap-3 rounded-xl bg-income/10 px-3 py-2.5">
            <span className="pop flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-income/20 text-income">
              <Check size={18} />
            </span>
            <span className="min-w-0 truncate font-medium">{name}</span>
            <span className="ml-auto shrink-0 text-sm font-medium text-income">{done}</span>
          </div>
        </div>
      </div>
    )

  return (
    <div className={clsx('rounded-xl transition-colors', open ? 'bg-surface-2 ring-1 ring-line-strong' : 'hover:bg-surface-2')}>
      <div className={clsx(grid?.side && 'flex items-center gap-4 pr-3')}>
        <div className="flex min-w-0 items-center gap-2 px-3 py-2.5" style={grid?.side ? { width: CONCEPT_W, flexShrink: 0 } : undefined}>
          <button
            ref={header}
            onClick={() => onOpen(open ? null : r.id)}
            aria-expanded={open}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
          >
            <CategoryBadge category={category(hint)} className={clsx(grid?.side && 'hidden')} />
            <span className="min-w-0 flex-1">
              <span className={clsx('font-medium', grid?.side ? 'line-clamp-2 leading-snug break-words' : 'block truncate')} title={r.samples[0]}>
                {name}
              </span>
              <span className="block truncate text-xs text-ink-muted">
                {[n > 1 ? `${n} movimientos` : fmtDate(r.to), shopType(r.codes.mcc), from].filter(Boolean).join(' · ')}
              </span>
            </span>
            <Money value={r.total} kind={r.kind} className="shrink-0 text-sm" />
            <ChevronDown size={16} className={clsx('shrink-0 text-ink-muted transition-transform', open && 'rotate-180')} />
          </button>
          {!grid && hint && (
            <button
              onClick={() => onPick(r, hint)}
              title={`Clasificar en ${hint.name}`}
              className="chip-ink hidden w-44 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition hover:brightness-125 sm:flex"
              style={
                {
                  '--c': category(hint)?.color ?? GRAY,
                  borderColor: withAlpha(category(hint)?.color ?? GRAY, 0.5),
                  background: withAlpha(category(hint)?.color ?? GRAY, 0.15),
                } as CSSProperties
              }
            >
              <Check size={13} className="shrink-0" />
              <span className="truncate">{hint.name}</span>
            </button>
          )}
        </div>
        {grid && (
          <div
            className={clsx('option-grid min-w-0', grid.side ? 'flex-1 py-2' : 'fade-in px-3 pb-3')}
            style={{ '--cols': grid.cols, '--lines': grid.lines } as CSSProperties}
          >
            {other ? (
              <CategorySelect
                className="w-full self-center sm:w-72"
                value=""
                kinds={kindsFor(r.kind)}
                placeholder="Elige categoría…"
                aria-label={`Categoría de ${name}`}
                onChange={(id) => id && onPick(r, { categoryId: id, name: catMap.get(id)?.name ?? 'su categoría' })}
              />
            ) : (
              <>
                {choices.options.map((o) => (
                  <Option
                    key={o.categoryId ?? o.auto!.key}
                    name={o.name}
                    icon={category(o)?.icon ?? 'Tag'}
                    color={category(o)?.color ?? GRAY}
                    hint={choices.hints.includes(o.name)}
                    onClick={() => onPick(r, o)}
                  />
                ))}
                <button
                  onClick={() => setOther(true)}
                  className="rounded-lg border border-dashed border-line-strong px-2 text-xs font-medium text-ink-muted hover:text-ink"
                >
                  Otra…
                </button>
              </>
            )}
          </div>
        )}
      </div>
      {open && (
        <div className="fade-in grid gap-2 px-3 pb-3">
          {r.kind === 'income' && (
            <p className="text-xs text-ink-muted">¿Te devuelven algo que pagaste? Pon la categoría de aquel gasto: se resta de ahí y no cuenta como ingreso.</p>
          )}
          <Breakdown ids={r.ids} title={name} />
          {onSkip && (
            <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => onSkip(r)}>
              <Clock3 size={13} /> Dejar para el final
            </Button>
          )}
        </div>
      )}
    </div>
  )
})

/** Una categoría de la rejilla: neutra, con su icono en color; la que se sospecha para ese comercio, llena. */
function Option({ name, icon, color, hint, onClick }: { name: string; icon: string; color: string; hint: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      title={name}
      className={clsx(
        'flex min-w-0 items-center gap-1.5 rounded-lg border px-2 text-left text-xs leading-tight font-medium transition active:scale-95',
        hint ? 'chip-ink' : 'border-line bg-surface text-ink hover:border-line-strong hover:bg-surface-2',
      )}
      style={{ '--c': color, ...(hint && { borderColor: color, background: withAlpha(color, 0.28) }) } as CSSProperties}
    >
      <CategoryIcon name={icon} size={14} className={clsx('chip-ink shrink-0', 'max-sm:hidden')} />
      <span className="line-clamp-2 min-w-0 flex-1 break-words hyphens-auto">{name}</span>
    </button>
  )
}
