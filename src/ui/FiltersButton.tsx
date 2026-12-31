import clsx from 'clsx'
import { FileSpreadsheet, Landmark, PenLine, Search, SlidersHorizontal, Sparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useAccounts, useCategories, useFilteredMovements, useMovements, useSettings } from '../data/hooks'
import { applyFilters } from '../model/aggregate'
import { KIND_LABEL_PLURAL } from '../model/defaults'
import { activeFilterCount } from '../model/movementList'
import { NEW_DAYS, NO_ACCOUNT, today, type Origin } from '../model/period'
import { KINDS, type Kind } from '../model/types'
import { useUI } from '../store/ui'
import { Button, Field, Modal, Segmented } from './components/primitives'
import { AmountFilter, CategoryFilter, ConceptFilter, FilterChip, MoreFilters } from './FineFilters'
import { periodLabel } from './periodLabel'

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

/** Todos los filtros detrás de un solo botón: se usan de vez en cuando y ocupaban media pantalla antes de la lista. */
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
        wide
        footer={
          <>
            <Button
              variant="ghost"
              className="mr-auto"
              disabled={!n}
              onClick={() => setFilters({ ...(kinds ? { kinds: KINDS } : {}), accountIds: [], categoryIds: [], origin: 'all', fine: undefined })}
            >
              Quitar todos
            </Button>
            <Button variant="primary" onClick={() => setOpen(false)}>
              {kinds ? <ResultCount /> : 'Ver resultados'}
            </Button>
          </>
        }
      >
        <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
          {kinds && n > 0 && <Elsewhere />}
          <AmountFilter />
          <ConceptFilter />
          <CategoryFilter />
          {kinds && (
            <Field group label="Tipo" className="lg:hidden">
              <KindFilter className="w-full [&>button]:flex-1 [&>button]:px-1" />
            </Field>
          )}
          <AccountFilter />
          <OriginFilter />
          <MoreFilters />
        </div>
      </Modal>
    </>
  )
}

/** Cuántos quedan según se ponen filtros: se sabe si ha servido sin cerrar la ventana. */
function ResultCount() {
  const { filtered } = useFilteredMovements()
  return <>{filtered.length ? `Ver ${filtered.length.toLocaleString('es-ES')} ${filtered.length === 1 ? 'movimiento' : 'movimientos'}` : 'Sin resultados'}</>
}

/** Por defecto solo se ve el mes en curso, y lo que se busca por importe o concepto suele ser de antes. */
function Elsewhere() {
  const { fiscalYearStart } = useSettings()
  const { all, filtered } = useFilteredMovements()
  const categories = useCategories()
  const filters = useUI((s) => s.filters)
  const setFilters = useUI((s) => s.setFilters)
  const total = useMemo(
    () => applyFilters(all, { ...filters, period: { preset: 'all' } }, categories, today(), fiscalYearStart).length,
    [all, filters, categories, fiscalYearStart],
  )
  const more = total - filtered.length
  if (more <= 0) return null
  return (
    <button
      onClick={() => setFilters({ period: { preset: 'all' } })}
      className="flex items-center gap-1.5 justify-self-start text-left text-sm font-medium text-accent-2 hover:underline sm:col-span-2"
    >
      <Search size={14} className="shrink-0" /> Hay {more.toLocaleString('es-ES')} más fuera de «{periodLabel(filters.period, fiscalYearStart)}»: buscar en todo
      el historial
    </button>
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
        <FilterChip on={!ids.length} onClick={() => setFilters({ accountIds: [] })}>
          Todas
        </FilterChip>
        {accounts
          .filter((a) => !a.archived)
          .map((a) => (
            <FilterChip key={a.id} on={ids.includes(a.id)} onClick={() => toggle(a.id)}>
              <span className="h-2 w-2 rounded-full" style={{ background: a.color }} />
              {a.name}
            </FilterChip>
          ))}
        <FilterChip on={ids.includes(NO_ACCOUNT)} onClick={() => toggle(NO_ACCOUNT)}>
          Sin cuenta
        </FilterChip>
      </div>
    </Field>
  )
}

function OriginFilter() {
  const { movements } = useMovements()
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
      <FilterChip on={origin === value} onClick={() => setFilters({ origin: value })}>
        <Icon size={12} />
        {label}
        <span className="num text-ink-faint">{n}</span>
      </FilterChip>
    )
  return (
    <Field group label="Origen">
      <div className="flex flex-wrap gap-2">
        <FilterChip on={origin === 'all'} onClick={() => setFilters({ origin: 'all' })}>
          Todo
        </FilterChip>
        {chip('new', 'Nuevo del banco', counts.new, Sparkles)}
        {chip('bank', 'Banco', counts.bank, Landmark)}
        {chip('manual', 'A mano', counts.manual, PenLine)}
        {chip('import', 'Importado', counts.import, FileSpreadsheet)}
      </div>
    </Field>
  )
}
