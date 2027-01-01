import clsx from 'clsx'
import { ChevronDown, X } from 'lucide-react'
import { useCallback, useEffect, useId, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useSettings } from '../../data/hooks'
import { withAlpha } from '../../lib/color'
import { fmtMoney } from '../../model/format'
import type { Category, Kind } from '../../model/types'
import { CategoryIcon } from '../icons'

type Variant = 'primary' | 'ghost' | 'subtle' | 'danger'

export function Button({
  variant = 'subtle',
  size = 'md',
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg' }) {
  return (
    <button
      {...rest}
      className={clsx(
        'inline-flex shrink-0 items-center justify-center gap-2 rounded-lg font-medium transition select-none disabled:pointer-events-none disabled:opacity-40',
        'focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none',
        size === 'sm' && 'h-8 px-2.5 text-xs',
        size === 'md' && 'h-9 px-3.5 text-sm',
        size === 'lg' && 'h-12 px-5 text-base',
        variant === 'primary' && 'bg-gradient-to-r from-cta-1 to-cta-2 text-white shadow-[0_0_24px_-6px_var(--glow)] hover:brightness-110 active:brightness-95',
        variant === 'subtle' && 'border border-line bg-surface-2 text-ink hover:border-line-strong hover:bg-surface-2/80',
        variant === 'ghost' && 'text-ink-muted hover:bg-surface-2 hover:text-ink',
        variant === 'danger' && 'border border-danger/40 bg-danger/10 text-danger hover:bg-danger/20',
        className,
      )}
    >
      {children}
    </button>
  )
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={clsx('glass rounded-2xl', className)}>{children}</div>
}

export function Money({
  value,
  className,
  signed,
  compact,
  kind,
  currency,
}: {
  value: number
  className?: string
  signed?: boolean
  compact?: boolean
  kind?: Kind | 'auto'
  /** Si no es la tuya (una cuenta en otra moneda). */
  currency?: string
}) {
  const s = useSettings()
  // En gastos, lo positivo es dinero que te han devuelto: en verde y con su «+», o parecería otro gasto.
  const returned = kind === 'expense' && value > 0
  const tone =
    kind === 'auto'
      ? value > 0
        ? 'text-income'
        : value < 0
          ? 'text-expense'
          : 'text-ink-muted'
      : kind === 'income' || returned
        ? 'text-income'
        : kind === 'expense'
          ? 'text-expense'
          : kind === 'transfer'
            ? 'text-transfer'
            : undefined
  return (
    <span className={clsx('num', tone, className)}>
      {fmtMoney(value, { currency: currency ?? s.currency, locale: s.locale, signed: signed || returned, compact })}
    </span>
  )
}

export function CategoryChip({ category, className, onClick }: { category: Category | undefined; className?: string; onClick?: () => void }) {
  const color = category?.color ?? '#888888'
  const Tag = onClick ? 'button' : 'span'
  return (
    <Tag
      type={onClick && 'button'}
      onClick={onClick}
      className={clsx(
        'chip-ink inline-flex max-w-full items-center gap-1.5 truncate rounded-full border px-2 py-0.5 text-xs font-medium',
        onClick && 'cursor-pointer transition hover:brightness-125',
        className,
      )}
      style={{ '--c': color, borderColor: withAlpha(color, 0.35), background: withAlpha(color, 0.1) } as CSSProperties}
    >
      <CategoryIcon name={category?.icon ?? 'CircleDashed'} size={12} />
      <span className="truncate">{category?.name ?? 'Sin categoría'}</span>
    </Tag>
  )
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T
  options: { value: T; label: ReactNode }[]
  onChange: (v: T) => void
  className?: string
}) {
  return (
    <div className={clsx('inline-flex rounded-lg border border-line bg-surface p-0.5', className)}>
      {options.map((o) => (
        <button
          type="button"
          key={o.value}
          onClick={() => onChange(o.value)}
          className={clsx(
            'rounded-md px-3 py-1.5 text-xs font-medium transition',
            o.value === value ? 'bg-surface-2 text-ink shadow-sm ring-1 ring-line-strong' : 'text-ink-muted hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Interruptor con su texto: se pulsa en cualquier punto de la línea. */
export function Switch({ checked, onChange, label, hint }: { checked: boolean; onChange: (on: boolean) => void; label: ReactNode; hint?: ReactNode }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center gap-3 rounded-lg text-left focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-ink-muted">{hint}</span>}
      </span>
      <span className={clsx('h-6 w-10 shrink-0 rounded-full border p-[3px] transition', checked ? 'border-cta-1 bg-cta-1' : 'border-ink-faint')}>
        <span className={clsx('block h-4 w-4 rounded-full transition', checked ? 'translate-x-4 bg-white' : 'bg-ink-faint')} />
      </span>
    </button>
  )
}

/** Lo que se usa de tarde en tarde, plegado detrás de su título. */
export function Fold({ title, children, className }: { title: ReactNode; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex items-center gap-1.5 py-1 text-sm font-medium text-ink-muted hover:text-ink"
      >
        <ChevronDown size={15} className={clsx('shrink-0 transition-transform', open && 'rotate-180')} />
        {title}
      </button>
      {open && <div className="fade-in mt-2">{children}</div>}
    </div>
  )
}

/** Las ventanas abiertas, una encima de otra: Esc solo cierra la de arriba. */
const openModals: string[] = []

/**
 * Ventana (hoja desde abajo en el móvil). Con `dirty`, cerrarla sin querer (pulsar fuera, Esc o la ✕) pregunta antes:
 * lo escrito no se pierde por un toque.
 */
export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  wide,
  dirty = false,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  children: ReactNode
  footer?: ReactNode
  wide?: boolean
  dirty?: boolean
}) {
  const [asking, setAsking] = useState(false)
  const confirming = asking && open && dirty
  const leave = useCallback(() => {
    if (dirty) return setAsking((a) => !a)
    onClose()
  }, [dirty, onClose])
  const id = useId()
  useEffect(() => {
    if (!open) return
    openModals.push(id)
    return () => void openModals.splice(openModals.lastIndexOf(id), 1)
  }, [open, id])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && openModals[openModals.length - 1] === id && leave()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, leave, id])
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={leave} />
      <div
        className={clsx(
          'relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-line-strong bg-surface-solid shadow-2xl sm:rounded-2xl',
          wide ? 'sm:max-w-4xl' : 'sm:max-w-lg',
        )}
      >
        <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-4">
          <h2 className="min-w-0 font-display text-lg font-semibold break-words">{title}</h2>
          <button
            onClick={leave}
            className="-my-1.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-surface-2 hover:text-ink"
            aria-label="Cerrar"
          >
            <X size={18} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {confirming && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-end gap-2 border-t border-warn/40 bg-warn/10 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
          >
            <span className="mr-auto text-sm font-medium">¿Cerrar sin guardar?</span>
            <Button
              variant="danger"
              onClick={() => {
                setAsking(false)
                onClose()
              }}
            >
              Cerrar sin guardar
            </Button>
            <Button autoFocus onClick={() => setAsking(false)}>
              Seguir
            </Button>
          </div>
        )}
        {footer && !confirming && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}

/**
 * Etiqueta + control. Con `group`, para varios controles (chips, casillas, botones segmentados): un `<label>` solo
 * nombra a su primer control y pulsar en el texto lo activaría.
 */
export function Field({
  label,
  hint,
  children,
  className,
  group,
}: {
  label: string
  hint?: ReactNode
  children: ReactNode
  className?: string
  group?: boolean
}) {
  const id = useId()
  const title = (
    <span id={id} className="mb-1.5 block text-xs font-medium text-ink-muted">
      {label}
    </span>
  )
  // La pista va fuera del <label> para no alargar el nombre del control (y porque puede llevar botones).
  const tip = hint && <span className="mt-1 block text-xs text-ink-faint">{hint}</span>
  return group ? (
    <div role="group" aria-labelledby={id} className={className}>
      {title}
      {children}
      {tip}
    </div>
  ) : (
    <div className={className}>
      <label className="block">
        {title}
        {children}
      </label>
      {tip}
    </div>
  )
}

export function Stat({ label, children, sub }: { label: string; children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-medium tracking-wider text-ink-faint uppercase">{label}</div>
      <div className="mt-1 truncate text-lg font-semibold sm:text-xl">{children}</div>
      {sub && <div className="mt-0.5 line-clamp-2 text-xs text-ink-muted">{sub}</div>}
    </div>
  )
}
