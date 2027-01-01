import { shownDate } from '../../model/payday'
import { useVirtualizer } from '@tanstack/react-virtual'
import clsx from 'clsx'
import { ArrowDown, ArrowLeft, ArrowUp, Check, FileSpreadsheet, Landmark, ListChecks, PenLine, Search, Sparkles, Trash2, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useAccounts, useCategoryMap, useCategories, useFilteredMovements, useSettings, useUnclassifiedCount } from '../../data/hooks'
import { deleteMovements, recategorize, restoreMovements } from '../../data/repo'
import { withAlpha } from '../../lib/color'
import { accountPhrase, peerOf } from '../../model/accounts'
import { amountAs, totals } from '../../model/aggregate'
import { displayName, userNote } from '../../model/concept'
import { fmtDate, fmtMoney, fmtMonth, savingsPhrase } from '../../model/format'
import { fineCount } from '../../model/fineFilter'
import { dayLabel, foundElsewhere, freshIds, groupByDay, searchEverywhere, type ListItem } from '../../model/movementList'
import { today } from '../../model/period'
import { asideOf, asidePhrase } from '../../model/transfers'
import type { Account, Movement } from '../../model/types'
import { useUI } from '../../store/ui'
import { Button, Card, CategoryChip, Money, Stat } from '../../ui/components/primitives'
import { CategoryIcon } from '../../ui/icons'
import { navItem } from '../../ui/nav'
import { useCompact } from '../../ui/useCompact'
import { AccountBar } from '../accounts/AccountBar'
import { AccountIcon } from '../accounts/AccountTile'
import { CategorySelect } from '../categories/CategorySelect'
import { useOfferRule } from '../categories/useOfferRule'
import { Welcome } from '../onboarding/Welcome'

type SortKey = 'date' | 'concept' | 'category' | 'amount'

export function MovementsScreen() {
  const { all, filtered } = useFilteredMovements()
  const catMap = useCategoryMap()
  const settings = useSettings()
  const openMovement = useUI((s) => s.openMovement)
  const categories = useCategories()
  const filters = useUI((s) => s.filters)
  const setFilters = useUI((s) => s.setFilters)
  const resetFilters = useUI((s) => s.resetFilters)
  const fine = fineCount(filters.fine) > 0
  const focus = useUI((s) => s.focus)
  const navigate = useUI((s) => s.navigate)
  const compact = useCompact()
  const toast = useUI((s) => s.toast)
  const offerRule = useOfferRule()
  const [sort, setSort] = useState<Sort>({ key: 'date', dir: -1 })
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // En el móvil las casillas solo aparecen al pulsar «Seleccionar»: el sitio es para el concepto.
  const [selecting, setSelecting] = useState(false)
  const stopSelecting = () => {
    setSelected(new Set())
    setSelecting(false)
  }
  const [now] = useState(() => Date.now())
  const fresh = useMemo(() => freshIds(all, now), [all, now])
  const elsewhere = useMemo(() => foundElsewhere(all, filters, categories, filtered.length, today()), [all, filters, categories, filtered.length])

  const rows = useMemo(() => {
    const name = (m: Movement) => catMap.get(m.categoryId)?.name ?? ''
    const cmp: Record<SortKey, (a: Movement, b: Movement) => number> = {
      date: (a, b) => shownDate(a).localeCompare(shownDate(b)) || a.createdAt - b.createdAt,
      concept: (a, b) => a.concept.localeCompare(b.concept, 'es'),
      category: (a, b) => name(a).localeCompare(name(b), 'es'),
      amount: (a, b) => a.amount - b.amount,
    }
    return [...filtered].sort((a, b) => cmp[sort.key](a, b) * sort.dir)
  }, [filtered, sort, catMap])

  const t = useMemo(() => totals(filtered), [filtered])
  const aside = useMemo(() => asideOf(filtered, categories), [filtered, categories])
  const selectedRows = useMemo(() => filtered.filter((m) => selected.has(m.id)), [filtered, selected])
  const selTotal = selectedRows.reduce((a, m) => a + m.amount, 0)

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: (s.dir * -1) as 1 | -1 } : { key, dir: key === 'date' || key === 'amount' ? -1 : 1 }))
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  if (all.length === 0) return <Welcome />

  const bulkRecategorize = async (categoryId: string) => {
    const target = catMap.get(categoryId)
    await recategorize([...selected], categoryId)
    const next = selectedRows.map((m) => ({ was: m, amount: target ? amountAs(target.kind, m) : m.amount }))
    const back = target?.kind === 'expense' && next.some((n) => n.amount > 0 && n.was.kind !== 'expense')
    const turned = next.some((n) => n.amount !== n.was.amount)
    const message = `${selected.size} movimientos → ${target?.name}${back ? ' (lo que entró, resta)' : turned ? ' (signo ajustado)' : ''}`
    // Si todos son el mismo concepto, ofrecer una regla para que los próximos lleguen ya clasificados.
    const concepts = new Set(selectedRows.map((m) => m.conceptKey))
    if (target && concepts.size === 1) offerRule(message, selectedRows[0], target)
    else toast(message)
    stopSelecting()
  }
  const bulkDelete = async () => {
    const backup = selectedRows
    await deleteMovements([...selected])
    stopSelecting()
    toast(`${backup.length} movimientos borrados`, 'info', { label: 'Deshacer', run: () => void restoreMovements(backup) })
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <AccountBar />
      {compact ? (
        <Card className="grid grid-cols-3 gap-3 px-4 py-3">
          {(
            [
              ['Gastos', -t.expense, 'expense'],
              ['Ingresos', t.income, 'income'],
              ['Balance', t.net, 'auto'],
            ] as const
          ).map(([label, value, kind]) => (
            <div key={label} className="min-w-0">
              <div className="text-xs text-ink-muted">{label}</div>
              <Money value={value} kind={kind} className="block truncate text-[13px] font-semibold tracking-tight" />
            </div>
          ))}
        </Card>
      ) : (
        <Card className="grid grid-cols-5 gap-4 p-5">
          <Stat label="Movimientos">
            <span className="num">{t.count.toLocaleString('es-ES')}</span>
          </Stat>
          <Stat label="Ingresos">
            <Money value={t.income} kind="income" />
          </Stat>
          <Stat label="Gastos">
            <Money value={-t.expense} kind="expense" />
          </Stat>
          <Stat label="Balance" sub={t.savingsRate != null ? savingsPhrase(t.savingsRate, settings.locale) : undefined}>
            <Money value={t.net} kind="auto" signed />
          </Stat>
          <Stat label="Transferencias" sub={asidePhrase(aside, (v) => fmtMoney(v, { currency: settings.currency, locale: settings.locale }))}>
            <Money value={t.transfer} kind="transfer" signed />
          </Stat>
        </Card>
      )}

      {focus ? (
        <Button className="sticky top-0 z-20 self-start !bg-surface-solid shadow-lg" onClick={() => navigate(focus.from)}>
          <ArrowLeft size={15} /> Volver a {navItem(focus.from).label}
        </Button>
      ) : (
        <QuickChips fresh={fresh.size} />
      )}

      {(selected.size > 0 || selecting) && (
        <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-accent/40 bg-surface-solid px-3 py-2 shadow-lg">
          <button onClick={stopSelecting} className="flex items-center justify-center rounded p-1 text-ink-muted hover:text-ink" aria-label="Quitar selección">
            <X size={16} />
          </button>
          <span className="text-sm max-sm:basis-[calc(100%-4rem)]">
            {selected.size > 0 ? (
              <>
                {selected.size} seleccionados · <Money value={selTotal} kind="auto" />
              </>
            ) : (
              'Toca los que quieras cambiar'
            )}
          </span>
          <CategorySelect
            className="min-w-40 flex-1 sm:ml-auto sm:w-56 sm:flex-none"
            value=""
            disabled={!selected.size}
            onChange={(id) => void bulkRecategorize(id)}
            placeholder="Mover a categoría…"
            aria-label="Mover a categoría"
          />
          <Button size="sm" variant="danger" disabled={!selected.size} onClick={bulkDelete}>
            <Trash2 size={14} /> Borrar
          </Button>
        </div>
      )}

      {filtered.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 px-6 py-14 text-center">
          {elsewhere > 0 ? (
            <>
              <p className="text-ink-muted">
                Aquí no hay nada {fine ? 'con esos filtros' : `con «${filters.search.trim()}»`}, pero{' '}
                {elsewhere === 1 ? 'hay 1 movimiento' : `hay ${elsewhere} movimientos`} en el resto de tu historial.
              </p>
              <Button variant="primary" onClick={() => setFilters(searchEverywhere(filters))}>
                <Search size={15} /> {elsewhere === 1 ? 'Verlo' : `Ver los ${elsewhere}`}
              </Button>
            </>
          ) : fine ? (
            <>
              <p className="text-ink-muted">Ningún movimiento de tu historial cumple todos los filtros a la vez.</p>
              <Button onClick={resetFilters}>Quitar los filtros</Button>
            </>
          ) : filters.search.trim() ? (
            <>
              <p className="text-ink-muted">No hay nada con «{filters.search.trim()}» en todo tu historial.</p>
              <Button onClick={() => setFilters({ search: '' })}>Borrar la búsqueda</Button>
            </>
          ) : (
            <>
              <p className="text-ink-muted">Ningún movimiento coincide con los filtros.</p>
              <Button onClick={() => setFilters(searchEverywhere(filters))}>Ver todo el historial</Button>
            </>
          )}
        </Card>
      ) : (
        <>
          {elsewhere > 0 && (
            <button
              onClick={() => setFilters(searchEverywhere(filters))}
              className="flex items-center gap-1.5 self-start text-sm font-medium text-accent-2 hover:underline"
            >
              <Search size={14} /> Hay {elsewhere} más en el resto de tu historial: ver todos
            </button>
          )}
          {compact ? (
            <MovementCards
              rows={rows}
              sort={sort}
              onSort={setSort}
              fresh={fresh}
              selecting={selecting}
              onSelecting={() => (selecting ? stopSelecting() : setSelecting(true))}
              selected={selected}
              onToggle={toggle}
              onOpen={openMovement}
            />
          ) : (
            <MovementTable rows={rows} sort={sort} onSort={toggleSort} fresh={fresh} selected={selected} onToggle={toggle} onOpen={openMovement} />
          )}
        </>
      )}
    </div>
  )
}

/** Lo que suele traerte aquí: lo que acaba de llegar del banco y lo que falta por clasificar. Solo si hay algo. */
function QuickChips({ fresh }: { fresh: number }) {
  const setFilters = useUI((s) => s.setFilters)
  const navigate = useUI((s) => s.navigate)
  const origin = useUI((s) => s.filters.origin)
  const unclassified = useUnclassifiedCount()
  const showFresh = fresh > 0 && origin !== 'new'
  if (!showFresh && !unclassified) return null
  const chip = (icon: ReactNode, label: string, onClick: () => void) => (
    <button
      onClick={onClick}
      className="flex items-center gap-1.5 rounded-full border border-line bg-surface-2 px-3 py-1.5 text-xs font-medium text-ink transition hover:border-line-strong"
    >
      {icon}
      {label}
    </button>
  )
  return (
    <div className="flex flex-wrap gap-2">
      {showFresh &&
        chip(<Sparkles size={13} className="text-accent-2" />, `${fresh} ${fresh === 1 ? 'nuevo' : 'nuevos'} del banco`, () =>
          setFilters({ origin: 'new', fine: undefined, period: { preset: 'all' } }),
        )}
      {unclassified > 0 && chip(<ListChecks size={13} className="text-accent-2" />, `${unclassified} sin clasificar`, () => navigate('clasificar'))}
    </div>
  )
}

type Sort = { key: SortKey; dir: 1 | -1 }
const SORTS: { value: string; label: string; sort: Sort }[] = [
  { value: 'new', label: 'Más recientes', sort: { key: 'date', dir: -1 } },
  { value: 'old', label: 'Más antiguos', sort: { key: 'date', dir: 1 } },
  { value: 'spent', label: 'Gastos más altos', sort: { key: 'amount', dir: 1 } },
  { value: 'earned', label: 'Ingresos más altos', sort: { key: 'amount', dir: -1 } },
  { value: 'concept', label: 'Por concepto', sort: { key: 'concept', dir: 1 } },
  { value: 'category', label: 'Por categoría', sort: { key: 'category', dir: 1 } },
]

const DAY_HEIGHT = 40
const ROW_HEIGHT = 60

/**
 * Lista del móvil: el concepto entero en una línea y la categoría debajo, agrupada por días. Se desplaza con la página
 * (sin una caja con su propio desplazamiento dentro, que atrapa el dedo).
 */
function MovementCards({
  rows,
  sort,
  onSort,
  fresh,
  selecting,
  onSelecting,
  selected,
  onToggle,
  onOpen,
}: {
  rows: Movement[]
  sort: Sort
  onSort: (s: Sort) => void
  fresh: Set<string>
  selecting: boolean
  onSelecting: () => void
  selected: Set<string>
  onToggle: (id: string) => void
  onOpen: (id: string) => void
}) {
  const catMap = useCategoryMap()
  const whereOf = useWhere()
  const list = useRef<HTMLDivElement>(null)
  const byDay = sort.key === 'date'
  const items = useMemo<ListItem[]>(() => (byDay ? groupByDay(rows) : rows.map((movement) => ({ type: 'movement', movement }))), [rows, byDay])
  const now = today()
  const focusId = useUI((s) => s.focus?.id)

  // Dónde empieza la lista dentro de la página: cambia con lo que hay encima (avisos, selección…).
  const [offset, setOffset] = useState(0)
  useLayoutEffect(() => {
    const el = list.current
    const main = el?.closest('main')
    if (!el || !main) return
    const measure = () => setOffset(Math.round(el.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop))
    measure()
    const ro = new ResizeObserver(measure)
    for (const child of main.firstElementChild?.children ?? []) if (!child.contains(el)) ro.observe(child)
    return () => ro.disconnect()
  }, [selecting, rows])

  const v = useVirtualizer({
    count: items.length,
    getScrollElement: () => list.current?.closest('main') ?? null,
    estimateSize: (i) => (items[i].type === 'day' ? DAY_HEIGHT : ROW_HEIGHT),
    getItemKey: (i) => {
      const it = items[i]
      return it.type === 'day' ? `d:${it.date}` : it.movement.id
    },
    overscan: 10,
    scrollMargin: offset,
  })
  const at = focusId ? items.findIndex((it) => it.type === 'movement' && it.movement.id === focusId) : -1
  useScrollTo(v, at, offset > 0)

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <select
          className="field w-auto py-1"
          value={SORTS.find((s) => s.sort.key === sort.key && s.sort.dir === sort.dir)?.value ?? 'new'}
          onChange={(e) => onSort(SORTS.find((s) => s.value === e.target.value)!.sort)}
          aria-label="Ordenar"
        >
          {SORTS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        <Button variant="ghost" onClick={onSelecting}>
          {selecting ? (
            'Listo'
          ) : (
            <>
              <ListChecks size={16} /> Seleccionar
            </>
          )}
        </Button>
      </div>
      <div ref={list} className="relative" style={{ height: v.getTotalSize() }}>
        {v.getVirtualItems().map((item) => {
          const it = items[item.index]
          const style = { top: item.start - offset, height: item.size }
          if (it.type === 'day')
            return (
              <div key={item.key} className="absolute inset-x-0 flex items-end justify-between px-1 pb-1.5 text-xs" style={style}>
                <span className="font-semibold text-ink-muted">{dayLabel(it.date, now)}</span>
                {Math.abs(it.spent) >= 0.005 && <Money value={-it.spent} signed={it.spent < 0} className="text-ink-faint" />}
              </div>
            )
          const m = it.movement
          const cat = catMap.get(m.categoryId)
          const color = cat?.color ?? '#888888'
          const isSel = selected.has(m.id)
          const where = whereOf(m)
          return (
            <button
              key={item.key}
              onClick={() => (selecting ? onToggle(m.id) : onOpen(m.id))}
              aria-pressed={selecting ? isSel : undefined}
              className={clsx(
                'absolute inset-x-0 flex items-center gap-3 border-b border-line/60 px-1 text-left',
                isSel && 'bg-accent/10',
                m.id === focusId && FOCUSED,
              )}
              style={style}
            >
              <span
                className={clsx(
                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl',
                  selecting ? 'border-2 text-white' : 'chip-ink',
                  selecting && (isSel ? 'border-cta-1 bg-cta-1' : 'border-line-strong'),
                )}
                style={selecting ? undefined : ({ '--c': color, background: withAlpha(color, 0.15) } as CSSProperties)}
              >
                {selecting ? isSel && <Check size={18} /> : <CategoryIcon name={cat?.icon ?? 'CircleDashed'} size={17} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium">{displayName(m.concept)}</span>
                <span className="flex items-center gap-1.5 text-xs text-ink-muted">
                  {fresh.has(m.id) && <span className="shrink-0 font-semibold text-accent-2">Nuevo</span>}
                  <span className="truncate">
                    {!byDay && `${fmtDate(shownDate(m))} · `}
                    {cat?.name ?? 'Sin categoría'}
                    {where && ` · ${where}`}
                    {m.realDate && ` · cuenta en ${bookedMonth(m)}`}
                  </span>
                </span>
              </span>
              <Money value={m.amount} kind={m.kind} signed={m.kind !== 'expense'} className="shrink-0 text-sm font-medium" />
            </button>
          )
        })}
      </div>
    </div>
  )
}

/** El movimiento al que se ha venido desde otra pantalla. */
const FOCUSED = 'rounded-lg bg-accent/15 ring-2 ring-accent ring-inset'

/** Lleva la lista hasta una fila, una vez que se sabe dónde empieza la lista. */
function useScrollTo(v: { scrollToIndex: (i: number, o: { align: 'center' }) => void }, index: number, ready = true) {
  const list = useRef(v)
  useEffect(() => {
    list.current = v
  })
  useEffect(() => {
    if (index < 0 || !ready) return
    const f = requestAnimationFrame(() => list.current.scrollToIndex(index, { align: 'center' }))
    return () => cancelAnimationFrame(f)
  }, [index, ready])
}

const bookedMonth = (m: Movement) => fmtMonth(m.date.slice(0, 7), true).split(' ')[0]

function MovementTable({
  rows,
  sort,
  onSort,
  fresh,
  selected,
  onToggle,
  onOpen,
}: {
  rows: Movement[]
  sort: Sort
  onSort: (k: SortKey) => void
  fresh: Set<string>
  selected: Set<string>
  onToggle: (id: string) => void
  onOpen: (id: string) => void
}) {
  const catMap = useCategoryMap()
  const accounts = useAccountMap()
  const whereOf = useWhere()
  const parent = useRef<HTMLDivElement>(null)
  const v = useVirtualizer({ count: rows.length, getScrollElement: () => parent.current, estimateSize: () => 52, overscan: 12 })
  const focusId = useUI((s) => s.focus?.id)
  const at = focusId ? rows.findIndex((m) => m.id === focusId) : -1
  useScrollTo(v, at)

  const Head = ({ k, children, className }: { k: SortKey; children: string; className?: string }) => (
    <button
      onClick={() => onSort(k)}
      className={clsx(
        'flex items-center gap-1 text-[11px] font-medium tracking-wider uppercase hover:text-ink',
        className,
        sort.key === k ? 'text-ink' : 'text-ink-faint',
      )}
    >
      {children}
      {sort.key === k && (sort.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
    </button>
  )

  return (
    <Card className="overflow-hidden">
      <div className="grid grid-cols-[2rem_6.5rem_1fr_13rem_8rem] items-center gap-3 border-b border-line px-3 py-2.5">
        <span />
        <Head k="date">Fecha</Head>
        <Head k="concept">Concepto</Head>
        <Head k="category">Categoría</Head>
        <Head k="amount" className="justify-end">
          Importe
        </Head>
      </div>
      <div ref={parent} className="h-[calc(100dvh-19rem)] min-h-80 overflow-y-auto">
        <div style={{ height: v.getTotalSize(), position: 'relative' }}>
          {v.getVirtualItems().map((item) => {
            const m = rows[item.index]
            const cat = catMap.get(m.categoryId)
            const isSel = selected.has(m.id)
            // El texto del banco, que repite el concepto, se lee en la ficha.
            const below = [peerOf(m) && whereOf(m), userNote(m)].filter(Boolean).join(' · ')
            return (
              <div
                key={m.id}
                onClick={() => onOpen(m.id)}
                className={clsx(
                  'absolute inset-x-0 grid cursor-pointer grid-cols-[2rem_6.5rem_1fr_13rem_8rem] items-center gap-3 border-b border-line/60 px-3 text-sm transition hover:bg-surface-2',
                  isSel && 'bg-accent/10',
                  m.id === focusId && FOCUSED,
                )}
                style={{ top: item.start, height: item.size }}
              >
                <input
                  type="checkbox"
                  checked={isSel}
                  onClick={(e) => e.stopPropagation()}
                  onChange={() => onToggle(m.id)}
                  className="h-4 w-4 accent-[var(--accent)]"
                  aria-label={`Seleccionar ${m.concept}`}
                />
                <span className="num text-xs text-ink-muted">
                  {fmtDate(shownDate(m))}
                  {m.realDate && (
                    <span className="block font-sans text-[11px] text-accent-2" title="Nómina inteligente: este cobro paga el mes siguiente">
                      cuenta en {bookedMonth(m)}
                    </span>
                  )}
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5">
                    <SourceIcon m={m} account={accounts.get(m.accountId ?? peerOf(m) ?? '')} />
                    <span className="truncate" title={m.concept}>
                      {displayName(m.concept)}
                    </span>
                    {fresh.has(m.id) && (
                      <span className="shrink-0 rounded-full bg-accent-2/15 px-1.5 text-[11px] font-semibold text-accent-2 uppercase">nuevo</span>
                    )}
                  </span>
                  {below && <span className="block truncate text-xs text-ink-faint">{below}</span>}
                </span>
                <span className="min-w-0">
                  <CategoryChip category={cat} />
                </span>
                <Money value={m.amount} kind={m.kind} signed={m.kind !== 'expense'} className="text-right" />
              </div>
            )
          })}
        </div>
      </div>
    </Card>
  )
}

const ORIGIN_ICON = { bank: Landmark, manual: PenLine, import: FileSpreadsheet, sample: FileSpreadsheet } as const
const ORIGIN_TITLE = { bank: 'Del banco', manual: 'Apuntado a mano', import: 'Importado', sample: 'Ejemplo' } as const

/** De qué cuenta es, con su icono y su color; si no está en ninguna, de dónde viene: banco, a mano o importado. */
function SourceIcon({ m, account }: { m: Movement; account?: Account }) {
  const origin = ORIGIN_TITLE[m.source]
  if (account)
    return (
      <span title={`${account.name} · ${origin}`}>
        <AccountIcon account={account} className="h-6 w-6 !rounded-md" size={13} />
      </span>
    )
  const Icon = ORIGIN_ICON[m.source]
  return (
    <span title={origin} className="flex h-6 w-6 shrink-0 items-center justify-center text-ink-faint">
      <Icon size={13} />
    </span>
  )
}

function useAccountMap() {
  const accounts = useAccounts()
  return useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts])
}

/** En qué cuenta está cada uno («Banco», «Banco → Hucha»). Con una sola, o mirando solo la suya, no hace falta decirlo. */
function useWhere() {
  const accounts = useAccountMap()
  const one = useUI((s) => s.filters.accountIds?.length === 1)
  return (m: Movement) => (accounts.size < 2 || (one && !peerOf(m)) ? undefined : accountPhrase(m, (id) => accounts.get(id)?.name))
}
