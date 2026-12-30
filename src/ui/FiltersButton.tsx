import clsx from 'clsx'
import { FileSpreadsheet, Landmark, PenLine, SlidersHorizontal, Sparkles } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useAccounts, useRawMovements } from '../data/hooks'
import { KIND_LABEL_PLURAL } from '../model/defaults'
import { activeFilterCount } from '../model/movementList'
import { NEW_DAYS, NO_ACCOUNT, type Origin } from '../model/period'
import { KINDS, type Kind } from '../model/types'
import { useUI } from '../store/ui'
import { Button, Field, Modal, Segmented } from './components/primitives'

/** Todo, o solo un tipo. Pulsar «Gastos» enseña los gastos (antes los quitaba, justo lo contrario de lo que se espera). */
export function KindFilter({ className }: { className?: string }) {
  const kinds = useUI((s) => s.filters.kinds)
  const setFilters = useUI((s) => s.setFilters)
  const dot: Record<Kind, string> = { expense: 'bg-expense', income: 'bg-income', transfer: 'bg-transfer' }
  return (
    <Segmented<Kind | 'all'>
      className={className}
      value={kinds.length === 1 ? kinds[0] : 'all'}
      onChange={(k) => setFilters({ kinds: k === 'all' ? KINDS : [k] })}
      options={[
        { value: 'all' as const, label: 'Todos' },
        ...KINDS.map((k) => ({
          value: k,
          label: (
            <span className="flex items-center justify-center gap-1.5">
              <span className={clsx('h-2 w-2 rounded-full', dot[k])} />
              {KIND_LABEL_PLURAL[k]}
            </span>
          ),
        })),
      ]}
    />
  )
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      className={clsx(
        'flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition',
        on ? 'border-accent-2 bg-accent-2/10 text-ink' : 'border-line text-ink-muted hover:text-ink',
      )}
    >
      {children}
    </button>
  )
}

/** Tipo, cuenta y origen detrás de un solo botón: se usan de vez en cuando y ocupaban media pantalla antes de la lista. */
export function FiltersButton({ kinds }: { kinds: boolean }) {
  const [open, setOpen] = useState(false)
  const filters = useUI((s) => s.filters)
  const setFilters = useUI((s) => s.setFilters)
  const n = activeFilterCount(filters, kinds)
  return (
    <>
      <Button onClick={() => setOpen(true)} aria-label={n ? `Filtros, ${n} puestos` : 'Filtros'}>
        <SlidersHorizontal size={15} />
        <span className="hidden sm:inline">Filtros</span>
        {n > 0 && <span className="num rounded-full bg-cta-1 px-1.5 text-[11px] leading-5 font-semibold text-white">{n}</span>}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Filtros"
        footer={
          <>
            <Button
              variant="ghost"
              className="mr-auto"
              disabled={!n}
              onClick={() => setFilters({ ...(kinds ? { kinds: KINDS } : {}), accountIds: [], categoryIds: [], origin: 'all' })}
            >
              Quitar todos
            </Button>
            <Button variant="primary" onClick={() => setOpen(false)}>
              Ver resultados
            </Button>
          </>
        }
      >
        <div className="space-y-5">
          {kinds && (
            <Field group label="Tipo" className="lg:hidden">
              <KindFilter className="w-full [&>button]:flex-1 [&>button]:px-1" />
            </Field>
          )}
          <AccountFilter />
          <OriginFilter />
        </div>
      </Modal>
    </>
  )
}

function AccountFilter() {
  const accounts = useAccounts()
  const ids = useUI((s) => s.filters.accountIds) ?? []
  const setFilters = useUI((s) => s.setFilters)
  if (!accounts.length) return null
  const toggle = (id: string) => setFilters({ accountIds: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id] })
  return (
    <Field group label="Cuenta">
      <div className="flex flex-wrap gap-2">
        <Chip on={!ids.length} onClick={() => setFilters({ accountIds: [] })}>
          Todas
        </Chip>
        {accounts
          .filter((a) => !a.archived)
          .map((a) => (
            <Chip key={a.id} on={ids.includes(a.id)} onClick={() => toggle(a.id)}>
              <span className="h-2 w-2 rounded-full" style={{ background: a.color }} />
              {a.name}
            </Chip>
          ))}
        <Chip on={ids.includes(NO_ACCOUNT)} onClick={() => toggle(NO_ACCOUNT)}>
          Sin cuenta
        </Chip>
      </div>
    </Field>
  )
}

function OriginFilter() {
  const { movements } = useRawMovements()
  const origin = useUI((s) => s.filters.origin) ?? 'all'
  const setFilters = useUI((s) => s.setFilters)
  const [since] = useState(() => Date.now() - NEW_DAYS * 86_400_000)
  const counts = useMemo(() => {
    const c = { bank: 0, manual: 0, import: 0, new: 0 }
    for (const m of movements) {
      if (m.source === 'bank') {
        c.bank++
        if (m.createdAt >= since) c.new++
      } else if (m.source === 'manual') c.manual++
      else c.import++
    }
    return c
  }, [movements, since])
  const chip = (value: Origin, label: string, n: number, Icon: typeof Landmark) =>
    n > 0 && (
      <Chip on={origin === value} onClick={() => setFilters({ origin: value })}>
        <Icon size={12} />
        {label}
        <span className="num text-ink-faint">{n}</span>
      </Chip>
    )
  return (
    <Field group label="Origen">
      <div className="flex flex-wrap gap-2">
        <Chip on={origin === 'all'} onClick={() => setFilters({ origin: 'all' })}>
          Todo
        </Chip>
        {chip('new', 'Nuevo del banco', counts.new, Sparkles)}
        {chip('bank', 'Banco', counts.bank, Landmark)}
        {chip('manual', 'A mano', counts.manual, PenLine)}
        {chip('import', 'Importado', counts.import, FileSpreadsheet)}
      </div>
    </Field>
  )
}
