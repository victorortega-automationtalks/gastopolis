import clsx from 'clsx'
import { ChevronDown, CreditCard, X } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useCategoryMap, useMovements } from '../data/hooks'
import { CategorySelect } from '../features/categories/CategorySelect'
import { PAY_WAYS } from '../model/facts'
import { fineCount, MONTH_SHORT, payOptions, REPEAT_LABEL, WEEKDAY_SHORT, type FineFilters, type Repeat } from '../model/fineFilter'
import { useUI } from '../store/ui'
import { Field, Segmented } from './components/primitives'

export function FilterChip({ on, onClick, children, label }: { on: boolean; onClick: () => void; children: ReactNode; label?: string }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      aria-label={label}
      className={clsx(
        'flex items-center justify-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition',
        on ? 'border-accent-2 bg-accent-2/10 text-ink' : 'border-line text-ink-muted hover:text-ink',
      )}
    >
      {children}
    </button>
  )
}

function useFine() {
  const fine = useUI((s) => s.filters.fine) ?? {}
  const setFilters = useUI((s) => s.setFilters)
  return [fine, (patch: Partial<FineFilters>) => setFilters({ fine: { ...fine, ...patch } })] as const
}
const flip = <T,>(list: T[] = [], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v])

export function AmountFilter() {
  const [fine, set] = useFine()
  const mode = fine.amountMode ?? 'between'
  const input = (key: 'min' | 'max', label: string) => (
    <input
      className="field num h-9 min-w-0 flex-1"
      inputMode="decimal"
      placeholder={label}
      aria-label={`Importe: ${label.toLowerCase()}`}
      value={fine[key] ?? ''}
      onChange={(e) => set({ [key]: e.target.value })}
    />
  )
  return (
    <Field group label="Importe">
      <div className="grid gap-2">
        <Segmented<NonNullable<FineFilters['amountMode']>>
          value={mode}
          onChange={(amountMode) => set({ amountMode })}
          className="justify-self-start"
          options={[
            { value: 'between', label: 'Entre' },
            { value: 'exact', label: 'Exacto' },
            { value: 'near', label: 'Más o menos' },
          ]}
        />
        <div className="flex items-center gap-2">
          {input('min', mode === 'between' ? 'Desde' : 'Cuánto')}
          {mode === 'between' && input('max', 'Hasta')}
        </div>
        <div className="flex flex-wrap gap-2">
          <FilterChip on={fine.flow === 'out'} onClick={() => set({ flow: fine.flow === 'out' ? undefined : 'out' })}>
            Dinero que sale
          </FilterChip>
          <FilterChip on={fine.flow === 'in'} onClick={() => set({ flow: fine.flow === 'in' ? undefined : 'in' })}>
            Que entra
          </FilterChip>
          <FilterChip on={!!fine.round} onClick={() => set({ round: fine.round ? undefined : true })}>
            Sin céntimos
          </FilterChip>
        </div>
      </div>
    </Field>
  )
}

export function ConceptFilter() {
  const [fine, set] = useFine()
  return (
    <Field group label="Concepto" hint="Separa con comas para buscar varios a la vez.">
      <div className="grid gap-2">
        <Segmented<NonNullable<FineFilters['textMode']>>
          value={fine.textMode ?? 'has'}
          onChange={(textMode) => set({ textMode })}
          className="justify-self-start"
          options={[
            { value: 'has', label: 'Contiene' },
            { value: 'starts', label: 'Empieza por' },
            { value: 'is', label: 'Es' },
          ]}
        />
        <input
          className="field h-9"
          placeholder="Por ejemplo: taxi, metro"
          aria-label="Texto del concepto"
          value={fine.text ?? ''}
          onChange={(e) => set({ text: e.target.value })}
        />
        <input
          className="field h-9"
          placeholder="Que no contenga…"
          aria-label="Texto que no debe tener el concepto"
          value={fine.without ?? ''}
          onChange={(e) => set({ without: e.target.value })}
        />
      </div>
    </Field>
  )
}

export function CategoryFilter() {
  const [fine, set] = useFine()
  const ids = useUI((s) => s.filters.categoryIds)
  const setFilters = useUI((s) => s.setFilters)
  const catMap = useCategoryMap()
  const not = fine.notCategoryIds ?? []
  const used = [...ids, ...not]
  const picked = (list: string[], prefix: string, remove: (id: string) => void) =>
    list.map((id) => (
      <FilterChip key={id} on onClick={() => remove(id)} label={`Quitar ${prefix}${catMap.get(id)?.name ?? 'categoría'}`}>
        {prefix}
        {catMap.get(id)?.name ?? 'Categoría'}
        <X size={12} />
      </FilterChip>
    ))
  return (
    <Field group label="Categoría">
      <div className="grid gap-2">
        <div className="grid grid-cols-2 gap-2">
          <CategorySelect
            value=""
            onChange={(id) => id && setFilters({ categoryIds: [...ids, id] })}
            exclude={used}
            creatable={false}
            placeholder="Solo…"
            aria-label="Solo estas categorías"
          />
          <CategorySelect
            value=""
            onChange={(id) => id && set({ notCategoryIds: [...not, id] })}
            exclude={used}
            creatable={false}
            placeholder="Todas menos…"
            aria-label="Todas menos estas categorías"
          />
        </div>
        {used.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {picked(ids, '', (id) => setFilters({ categoryIds: ids.filter((x) => x !== id) }))}
            {picked(not, 'Menos ', (id) => set({ notCategoryIds: not.filter((x) => x !== id) }))}
          </div>
        )}
      </div>
    </Field>
  )
}

/** Cómo se pagó y con qué tarjeta. Solo lo que hay en tus movimientos. */
function PayFilter() {
  const [fine, set] = useFine()
  const { movements } = useMovements()
  const { ways, cards } = useMemo(() => payOptions(movements), [movements])
  if (!ways.length) return null
  return (
    <Field group label="Forma de pago" className="sm:col-span-2">
      <div className="flex flex-wrap gap-2">
        {ways.map((w) => (
          <FilterChip key={w} on={!!fine.ways?.includes(w)} onClick={() => set({ ways: flip(fine.ways, w) })}>
            {PAY_WAYS[w]}
          </FilterChip>
        ))}
        {cards.map((c) => (
          <FilterChip key={c} on={!!fine.cards?.includes(c)} onClick={() => set({ cards: flip(fine.cards, c) })} label={`Tarjeta acabada en ${c}`}>
            <CreditCard size={13} /> •••• {c}
          </FilterChip>
        ))}
      </div>
    </Field>
  )
}

/** Lo que se usa de tarde en tarde, plegado: cómo se pagó, cuándo, cuánto se repite y la nota. */
export function MoreFilters() {
  const [fine, set] = useFine()
  const { weekdays, dayFrom, dayTo, months, repeat, note, ways, cards } = fine
  const n = fineCount({ weekdays, dayFrom, dayTo, months, repeat, note, ways, cards })
  const [open, setOpen] = useState(n > 0)
  const day = (key: 'dayFrom' | 'dayTo', label: string) => (
    <input
      className="field num h-9 min-w-0 flex-1"
      inputMode="numeric"
      placeholder={label}
      aria-label={`Día del mes: ${label.toLowerCase()}`}
      value={fine[key] ?? ''}
      onChange={(e) => set({ [key]: e.target.value })}
    />
  )
  return (
    <div className="border-t border-line pt-3 sm:col-span-2">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex items-center gap-1.5 py-1 text-sm font-medium text-ink-muted hover:text-ink">
        <ChevronDown size={15} className={clsx('transition', open && 'rotate-180')} />
        Más filtros: cómo se pagó, días, repetidos
        {n > 0 && <span className="num rounded-full bg-cta-1 px-1.5 text-[11px] leading-5 font-semibold text-white">{n}</span>}
      </button>
      {open && (
        <div className="mt-3 grid gap-x-6 gap-y-5 sm:grid-cols-2">
          <PayFilter />
          <Field group label="Se repite" className="sm:col-span-2">
            <div className="flex flex-wrap gap-2">
              {(Object.keys(REPEAT_LABEL) as Repeat[]).map((r) => (
                <FilterChip key={r} on={fine.repeat === r} onClick={() => set({ repeat: fine.repeat === r ? undefined : r })}>
                  {REPEAT_LABEL[r]}
                </FilterChip>
              ))}
            </div>
          </Field>
          <Field group label="Día de la semana">
            <div className="grid grid-cols-7 gap-1 [&>button]:px-0">
              {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                <FilterChip key={d} on={!!fine.weekdays?.includes(d)} onClick={() => set({ weekdays: flip(fine.weekdays, d) })}>
                  {WEEKDAY_SHORT[d]}
                </FilterChip>
              ))}
            </div>
          </Field>
          <Field group label="Día del mes">
            <div className="flex items-center gap-2">
              {day('dayFrom', 'Del')}
              {day('dayTo', 'Al')}
            </div>
          </Field>
          <Field group label="Mes, de cualquier año">
            <div className="grid grid-cols-6 gap-1 [&>button]:px-0">
              {MONTH_SHORT.map((m, i) => (
                <FilterChip key={m} on={!!fine.months?.includes(i + 1)} onClick={() => set({ months: flip(fine.months, i + 1) })}>
                  {m}
                </FilterChip>
              ))}
            </div>
          </Field>
          <Field group label="Nota">
            <div className="flex flex-wrap gap-2">
              <FilterChip on={fine.note === 'yes'} onClick={() => set({ note: fine.note === 'yes' ? undefined : 'yes' })}>
                Con nota mía
              </FilterChip>
              <FilterChip on={fine.note === 'no'} onClick={() => set({ note: fine.note === 'no' ? undefined : 'no' })}>
                Sin nota
              </FilterChip>
            </div>
          </Field>
        </div>
      )}
    </div>
  )
}
