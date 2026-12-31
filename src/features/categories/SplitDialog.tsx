import clsx from 'clsx'
import { ArrowRight, ChevronDown, Search, Split } from 'lucide-react'
import { useDeferredValue, useMemo, useState } from 'react'
import { useCategories, useRawMovements } from '../../data/hooks'
import { canMoveTo, moveToCategory, splitCategory, undoCategoryChange } from '../../data/repo'
import { normalizeKey } from '../../lib/text'
import { splitGroups, type SplitGroup } from '../../model/categoryOps'
import type { CatStats } from '../../model/categoryStats'
import { userNote } from '../../model/concept'
import { fmtDate } from '../../model/format'
import type { Category, Kind, Movement } from '../../model/types'
import { useUI } from '../../store/ui'
import { Button, Modal, Money, Segmented } from '../../ui/components/primitives'
import { CategoryIcon } from '../../ui/icons'
import { CategoryPicker } from './CategoryPicker'
import { CategorySelect } from './CategorySelect'
import { flattenTree } from './tree'

const PAGE = 40

/** Pasar movimientos de una categoría a otra, nueva o de las que ya hay: se marcan los comercios (o los movimientos sueltos) que pasan; el resto se queda. */
export function SplitDialog({ kind, stats, onClose }: { kind: Kind; stats: Map<string, CatStats>; onClose: () => void }) {
  const categories = useCategories()
  const { movements } = useRawMovements()
  const toast = useUI((s) => s.toast)
  const [id, setId] = useState<string | null>(null)
  const [mode, setMode] = useState<'existing' | 'new'>('existing')
  const [to, setTo] = useState('')
  const [name, setName] = useState('')
  const [moving, setMoving] = useState<ReadonlySet<string>>(new Set())
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  const [limit, setLimit] = useState(PAGE)
  const [busy, setBusy] = useState(false)

  const options = useMemo(
    () => flattenTree(categories.filter((c) => c.kind === kind)).flatMap(({ category: c }) => ((stats.get(c.id)?.count ?? 0) > 0 ? [c] : [])),
    [categories, kind, stats],
  )
  const cat = categories.find((c) => c.id === id)
  const own = useMemo(() => (id ? movements.filter((m) => m.categoryId === id) : []), [movements, id])
  const search = useDeferredValue(normalizeKey(query))
  const found = useMemo(
    () => (search ? own.filter((m) => normalizeKey(m.concept).includes(search) || normalizeKey(userNote(m) ?? '').includes(search)) : own),
    [own, search],
  )
  const groups = useMemo(() => splitGroups(found), [found])

  const moved = own.filter((m) => moving.has(m.id))
  const sum = (ms: Movement[]) => ms.reduce((n, m) => n + m.amount, 0)
  const stay = own.length - moved.length
  const taken = categories.some((c) => c.kind === kind && normalizeKey(c.name) === normalizeKey(name))
  const target = categories.find((c) => c.id === to && c.id !== id)
  const isNew = mode === 'new'
  const missing = !moved.length
    ? 'Marca los movimientos que pasan.'
    : !isNew
      ? !target
        ? 'Elige a qué categoría pasan.'
        : moved.some((m) => !canMoveTo(target.kind, m.amount))
          ? 'A una categoría de ingreso solo puede pasar dinero que entra.'
          : ''
      : !stay
        ? `Deja algo en «${cat?.name}»: para llevártelo todo, basta con cambiarle el nombre.`
        : !name.trim()
          ? 'Ponle nombre a la nueva.'
          : taken
            ? `Ya tienes una categoría «${name.trim()}».`
            : ''

  // Lo que entra puede ir a cualquier tipo; lo que sale, nunca a un ingreso.
  const kinds = [kind, ...(['expense', 'income', 'transfer'] as const).filter((k) => k !== kind && (k !== 'income' || own.some((m) => m.amount > 0)))]
  const nets = !isNew && target?.kind === 'expense' && kind !== 'expense' && moved.some((m) => m.amount > 0)

  const set = (ms: Movement[], on: boolean) =>
    setMoving((old) => {
      const next = new Set(old)
      for (const m of ms)
        if (on) next.add(m.id)
        else next.delete(m.id)
      return next
    })
  const pick = (next: string | null) => {
    setId(next)
    setTo('')
    setMoving(new Set())
    setQuery('')
    setOpen(null)
    setLimit(PAGE)
  }

  const save = async () => {
    if (!cat || missing || busy) return
    setBusy(true)
    try {
      const ids = moved.map((m) => m.id)
      const change = isNew ? await splitCategory(cat.id, ids, name) : await moveToCategory(cat.id, ids, to)
      toast(isNew ? `«${name.trim()}» creada con ${count(ids.length)}` : `${count(ids.length)} a «${target!.name}»`, 'ok', {
        label: 'Deshacer',
        run: () => void undoCategoryChange(change).then(() => toast(`Todo vuelve a «${cat.name}»`)),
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
      title={cat ? `Mover desde «${cat.name}»` : 'Mover o dividir'}
      dirty={moved.length > 0}
      footer={
        <>
          {cat && (
            <span className="mr-auto text-xs text-ink-muted" aria-live="polite">
              {missing || (nets && `Lo que entró resta de lo gastado en «${target.name}».`)}
            </span>
          )}
          <Button variant="ghost" onClick={cat ? () => pick(null) : onClose}>
            {cat ? 'Elegir otra' : 'Cancelar'}
          </Button>
          {cat && (
            <Button variant="primary" disabled={!!missing || busy} onClick={() => void save()}>
              {isNew ? <Split size={15} /> : <ArrowRight size={15} />}{' '}
              {isNew ? 'Dividir' : moved.length ? `Mover ${moved.length.toLocaleString('es-ES')}` : 'Mover'}
            </Button>
          )}
        </>
      }
    >
      {!cat ? (
        <>
          <p className="mb-3 text-sm text-ink-muted">¿De qué categoría quieres sacar movimientos?</p>
          <CategoryPicker options={options} stats={stats} picked={[]} onToggle={pick} />
        </>
      ) : (
        <div className="grid gap-3">
          <Segmented<'existing' | 'new'>
            value={mode}
            onChange={setMode}
            className="mb-3 justify-self-start"
            options={[
              { value: 'existing', label: 'A otra categoría' },
              { value: 'new', label: 'A una nueva' },
            ]}
          />
          <div className="sticky -top-4 z-10 -mx-5 -mt-4 grid grid-cols-2 gap-2 bg-surface-solid px-5 py-3">
            <Side icon={cat.icon} title={<span className="block truncate py-1.5 text-sm font-medium">{cat.name}</span>} label="Se quedan" n={stay}>
              <Money value={sum(own) - sum(moved)} kind={kind} />
            </Side>
            <Side
              active
              icon={isNew ? 'Sparkles' : (target?.icon ?? 'CircleDashed')}
              title={
                !isNew ? (
                  <CategorySelect
                    value={to}
                    onChange={setTo}
                    kinds={kinds}
                    exclude={[cat.id]}
                    placeholder="Elige categoría…"
                    aria-label="Categoría a la que pasan"
                  />
                ) : (
                  <input
                    className="field h-9"
                    placeholder="Nombre nuevo"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    aria-label="Nombre de la categoría nueva"
                  />
                )
              }
              label="Pasan"
              n={moved.length}
            >
              <Money value={sum(moved)} kind={kind} />
            </Side>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-0 flex-1 basis-56">
              <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-muted" />
              <input
                className="field !pl-9"
                placeholder="Buscar comercio o nota"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Buscar en la categoría"
              />
            </label>
            {search && found.length > 0 && (
              <Button size="sm" onClick={() => set(found, !found.every((m) => moving.has(m.id)))}>
                {found.every((m) => moving.has(m.id)) ? 'Dejar' : 'Pasar'} {found.length === 1 ? 'el encontrado' : `los ${found.length} encontrados`}
              </Button>
            )}
          </div>

          <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line">
            {!groups.length && <p className="px-4 py-8 text-center text-sm text-ink-muted">Nada con ese texto en «{cat.name}».</p>}
            {groups.slice(0, limit).map((g) => (
              <GroupRow key={g.key} group={g} moving={moving} open={open === g.key} onOpen={() => setOpen(open === g.key ? null : g.key)} onSet={set} />
            ))}
          </div>
          {groups.length > limit && (
            <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setLimit(limit + PAGE * 2)}>
              Ver más ({(groups.length - limit).toLocaleString('es-ES')})
            </Button>
          )}
        </div>
      )}
    </Modal>
  )
}

const count = (n: number) => (n === 1 ? '1 movimiento' : `${n.toLocaleString('es-ES')} movimientos`)

function Side({
  icon,
  title,
  label,
  n,
  active,
  children,
}: {
  icon: Category['icon']
  title: React.ReactNode
  label: string
  n: number
  active?: boolean
  children: React.ReactNode
}) {
  return (
    <div className={clsx('grid gap-1 rounded-2xl border p-3', active ? 'border-accent/50 bg-accent/10' : 'border-line bg-surface')}>
      <div className="flex min-w-0 items-center gap-2">
        <CategoryIcon name={icon} size={17} className="shrink-0 text-ink-muted max-sm:hidden" />
        <div className="min-w-0 flex-1">{title}</div>
      </div>
      <p className="text-xs text-ink-muted">
        {label} <span className="num text-sm font-medium text-ink">{n.toLocaleString('es-ES')}</span> · {children}
      </p>
    </div>
  )
}

/** Un comercio: la casilla lo pasa entero; al abrirlo, se elige movimiento a movimiento. */
function GroupRow({
  group: g,
  moving,
  open,
  onOpen,
  onSet,
}: {
  group: SplitGroup<Movement>
  moving: ReadonlySet<string>
  open: boolean
  onOpen: () => void
  onSet: (ms: Movement[], on: boolean) => void
}) {
  const n = g.movements.filter((m) => moving.has(m.id)).length
  const all = n === g.movements.length
  const single = g.movements.length === 1
  return (
    <div className={clsx('transition-colors', n > 0 && 'bg-accent/10')}>
      <div className="flex items-center gap-2 px-3">
        <label className="flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-3 py-1.5">
          <input
            type="checkbox"
            checked={all}
            ref={(el) => {
              if (el) el.indeterminate = n > 0 && !all
            }}
            onChange={() => onSet(g.movements, !all)}
            className="h-5 w-5 shrink-0 accent-accent"
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{g.name}</span>
            <span className="block truncate text-xs text-ink-muted">
              {single ? fmtDate(g.movements[0].date) : n > 0 && !all ? `Pasan ${n} de ${g.movements.length}` : count(g.movements.length)}
            </span>
          </span>
          <Money value={g.total} kind={g.movements[0].kind} className="shrink-0 text-sm" />
        </label>
        {single ? (
          <span className="w-9 shrink-0" />
        ) : (
          <button
            type="button"
            onClick={onOpen}
            aria-expanded={open}
            aria-label={`Movimientos de ${g.name}`}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-2 hover:text-ink"
          >
            <ChevronDown size={16} className={clsx('transition-transform', open && 'rotate-180')} />
          </button>
        )}
      </div>
      {open && !single && (
        <ul className="fade-in grid gap-x-4 px-3 pb-3 pl-11 sm:grid-cols-2">
          {g.movements.map((m) => (
            <li key={m.id}>
              <label className="flex min-h-9 cursor-pointer items-center gap-2.5 text-xs pointer-coarse:min-h-11">
                <input type="checkbox" checked={moving.has(m.id)} onChange={(e) => onSet([m], e.target.checked)} className="h-4 w-4 shrink-0 accent-accent" />
                <span className="shrink-0">{fmtDate(m.date)}</span>
                <span className="min-w-0 flex-1 truncate text-ink-muted">{userNote(m)}</span>
                <Money value={m.amount} kind={m.kind} className="shrink-0" />
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
