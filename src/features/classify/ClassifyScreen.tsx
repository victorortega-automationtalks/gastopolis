import clsx from 'clsx'
import { ArrowRight, Check, CircleCheck, Minus, Plus, Undo2, Wand2 } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { useAccounts, useCategories, useRawMovements } from '../../data/hooks'
import { classifyMany, markRefunds, reserveCategoryIds, undoClassify, type Classified } from '../../data/repo'
import { withAlpha } from '../../lib/color'
import { autoContext, findCategory } from '../../model/autocat'
import { classifyRows, fitOptions, popularCategories, type CategoryOption, type ClassifyRow } from '../../model/classify'
import { fmtDate } from '../../model/format'
import { REFUND_CATEGORY, refundPairs } from '../../model/refunds'
import type { Category, Movement } from '../../model/types'
import { useUI } from '../../store/ui'
import { Button, Card, Money } from '../../ui/components/primitives'
import { CategoryIcon } from '../../ui/icons'
import { useWidth } from '../../ui/useWidth'
import { CategorySelect } from '../categories/CategorySelect'
import { CONCEPT_W, optionGrid, type OptionGrid } from './grid'
import { useClassify } from './store'

/** Filas que se pintan de entrada en cada bloque. */
const PAGE = 25
interface WideRow {
  grid: OptionGrid
  /** Las categorías que caben. */
  options: CategoryOption[]
  /** Nombres de las que son propias de ese comercio. */
  hints: string[]
}

/** Lo que se llevan los bordes y el margen de la tarjeta. */
const CARD_PAD = 42
const count = (n: number, one: string, many: string) => `${n.toLocaleString('es-ES')} ${n === 1 ? one : many}`

/**
 * Clasificar: una lista con lo que falta, agrupado por comercio. Arriba, lo que tiene una categoría segura: se acepta
 * todo con un botón. Debajo, lo que tienes que decir tú: un toque en cada uno. Todo se guarda al momento y se deshace en
 * la misma fila. Con «＋ Más categorías» cada fila enseña todas las que quepan, de más a menos populares.
 */
export function ClassifyScreen() {
  const { movements, loading } = useRawMovements()
  const categories = useCategories()
  if (loading || (!categories.length && movements.length)) return null
  // Las categorías, ya cargadas: una consulta nueva dentro de la lista empezaría vacía y la foto saldría mal.
  return <ClassifyList movements={movements} categories={categories} />
}

function ClassifyList({ movements, categories }: { movements: Movement[]; categories: Category[] }) {
  const toast = useUI((s) => s.toast)
  const navigate = useUI((s) => s.navigate)
  const [remember, setRemember] = useState(true)
  const [done, setDone] = useState<Record<string, string>>({})

  // Las filas son una foto al entrar: lo clasificado se queda en su sitio, marcado, y nada se mueve bajo el dedo.
  const [{ rows, refunds, popular }] = useState(() => {
    const refunds = refundPairs(movements)
    const paired = new Set(refunds.flat())
    const loose = paired.size ? movements.filter((m) => !paired.has(m.id)) : movements
    const reserve = reserveCategoryIds(categories)
    const popular = popularCategories(loose, categories, reserve)
    return { rows: classifyRows(loose, categories, reserve, autoContext(movements), popular), refunds, popular }
  })
  const { wide, toggle } = useClassify()
  const [ref, width] = useWidth()
  // Ampliadas: las mismas categorías y en el mismo sitio en todas las filas. Las creadas desde que entraste, al final.
  const choices = useMemo(() => {
    const live = new Map(categories.map((c) => [c.id, c]))
    const known = new Set([...popular.expense, ...popular.income, ...reserveCategoryIds(categories)])
    const option = (c: Category): CategoryOption => ({ categoryId: c.id, name: c.name })
    const side = (kind: ClassifyRow['kind']) => ({
      popular: popular[kind].flatMap((id) => live.get(id) ?? []).map(option),
      fresh: categories.filter((c) => !known.has(c.id) && (c.kind === kind || c.kind === 'transfer')).map(option),
    })
    return { expense: side('expense'), income: side('income') }
  }, [categories, popular])
  const accounts = useAccounts()
  const accountName = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts])
  const byId = useMemo(() => new Map(movements.map((m) => [m.id, m])), [movements])
  const beforeOf = (ids: string[]) => ids.map((id) => byId.get(id)).filter((m): m is Movement => !!m)

  const sure = rows.filter((r) => r.sure)
  const open = rows.filter((r) => !r.sure)
  const left = (list: ClassifyRow[]) => list.filter((r) => !done[r.id])
  const sureLeft = left(sure)
  const refundsLeft = refunds.length && !done.refunds ? refunds.length * 2 : 0
  const sureCount = sureLeft.reduce((n, r) => n + r.ids.length, 0) + refundsLeft
  const pending = left(rows).reduce((n, r) => n + r.ids.length, 0) + refundsLeft

  /** Lo que se enseña en cada fila ampliada: las populares y, si no están, lo propio de ese comercio y lo recién creado. */
  const wideRows = useMemo(() => {
    const out = new Map<string, WideRow>()
    if (!wide || !width) return out
    const grid = (kind: ClassifyRow['kind']) => optionGrid(width - CARD_PAD, choices[kind].popular.length + choices[kind].fresh.length)
    const grids = { expense: grid('expense'), income: grid('income') }
    for (const r of rows) {
      const own = r.options.slice(0, r.hints).map((o) => {
        const id = o.auto && findCategory(o.auto, categories)
        return id ? { categoryId: id, name: categories.find((c) => c.id === id)!.name } : o
      })
      const { popular, fresh } = choices[r.kind]
      out.set(r.id, { grid: grids[r.kind], options: fitOptions(popular, [...own, ...fresh], grids[r.kind].slots), hints: own.map((o) => o.name) })
    }
    return out
  }, [wide, width, rows, choices, categories])
  const fromOf = useMemo(
    () => new Map(rows.map((r) => [r.id, [...new Set(r.ids.map((id) => accountName.get(byId.get(id)?.accountId ?? '')))].filter(Boolean).join(', ')])),
    [rows, byId, accountName],
  )
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories])

  // Se marca al instante y se guarda detrás, en orden: se puede ir tocando fila tras fila sin esperar.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const saved = useRef(new Map<string, Classified>())
  const enqueue = (job: () => Promise<void>) => {
    queue.current = queue.current.then(job).catch((e) => toast(`No se ha podido guardar: ${e instanceof Error ? e.message : String(e)}`, 'error'))
  }
  const unmark = (keys: string[]) => setDone((all) => Object.fromEntries(Object.entries(all).filter(([k]) => !keys.includes(k))))

  const undo = (keys: string[]) => {
    unmark(keys)
    enqueue(async () => {
      const items = keys.map((k) => saved.current.get(k)).filter((x): x is Classified => !!x)
      keys.forEach((k) => saved.current.delete(k))
      await undoClassify(
        items.flatMap((x) => x.before),
        items.map((x) => x.ruleId),
      )
    })
  }

  /** Clasifica las filas, cada una en su opción. */
  const apply = (picks: { row: ClassifyRow; option: CategoryOption }[], withRefunds = false) => {
    const keys = [...picks.map((p) => p.row.id), ...(withRefunds ? ['refunds'] : [])]
    setDone((all) => ({ ...all, ...Object.fromEntries(picks.map((p) => [p.row.id, p.option.name])), ...(withRefunds && { refunds: REFUND_CATEGORY }) }))
    enqueue(async () => {
      try {
        if (withRefunds) {
          const before = beforeOf(refunds.flat())
          await markRefunds(refunds)
          saved.current.set('refunds', { before })
        }
        const out = await classifyMany(
          picks.map(({ row, option }) => ({ ids: row.ids, categoryId: option.categoryId, auto: option.auto, rule: remember ? row.rule : undefined })),
        )
        out.forEach((x, i) => saved.current.set(picks[i].row.id, x))
      } catch (e) {
        unmark(keys.filter((k) => !saved.current.has(k)))
        throw e
      }
    })
    return keys
  }

  const acceptAll = () => {
    const keys = apply(
      sureLeft.map((row) => ({ row, option: row.options[0] })),
      refundsLeft > 0,
    )
    toast(count(sureCount, 'movimiento clasificado', 'movimientos clasificados'), 'ok', { label: 'Deshacer', run: () => undo(keys) })
  }

  // Al tocar una fila solo se repinta esa: con todas las categorías a la vista hay cientos de botones.
  const latest = useRef({ apply, undo })
  useEffect(() => {
    latest.current = { apply, undo }
  })
  const pick = useCallback((row: ClassifyRow, option: CategoryOption) => void latest.current.apply([{ row, option }]), [])
  const unpick = useCallback((row: ClassifyRow) => latest.current.undo([row.id]), [])

  if (!rows.length && !refunds.length)
    return (
      <Card className="mx-auto flex max-w-xl flex-col items-center gap-3 px-6 py-14 text-center">
        <CircleCheck size={40} className="text-income" />
        <h2 className="font-display text-lg font-semibold">Todo clasificado</h2>
        <p className="text-sm text-ink-muted">Cuando llegue algo que no se reconozca, aparecerá aquí.</p>
        <Button onClick={() => navigate('movimientos')}>Ver movimientos</Button>
      </Card>
    )

  const row = (r: ClassifyRow) => (
    <Row key={r.id} row={r} wide={wideRows.get(r.id)} from={fromOf.get(r.id) ?? ''} done={done[r.id]} catMap={catMap} onPick={pick} onUndo={unpick} />
  )

  return (
    <div ref={ref} className={clsx('mx-auto grid w-full grid-cols-1 gap-4', !wide && 'max-w-5xl')}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="mr-auto font-medium">
          {pending ? `${count(pending, 'movimiento', 'movimientos')} por clasificar` : 'Ya no queda nada por clasificar'}
        </span>
        <label className="flex cursor-pointer items-center gap-2 text-ink-muted">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
          Hacer lo mismo con los que lleguen después
        </label>
        <Button size="sm" onClick={toggle} aria-pressed={wide} title={wide ? 'Volver a las tres más probables' : 'Todas las que quepan, en todas las filas'}>
          {wide ? <Minus size={14} /> : <Plus size={14} />} {wide ? 'Menos categorías' : 'Más categorías'}
        </Button>
      </div>

      {(sure.length > 0 || refunds.length > 0) && (
        <Card className="p-4 sm:p-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold">Reconocidos</h2>
              <p className="text-sm text-ink-muted">Si alguno no te cuadra, cámbialo antes; el resto, de una vez.</p>
            </div>
            {sureCount > 0 && (
              <Button variant="primary" onClick={acceptAll} className="max-sm:w-full">
                <Wand2 size={16} /> Clasificar {sureCount === 1 ? 'el que hay' : `los ${sureCount.toLocaleString('es-ES')}`}
              </Button>
            )}
          </div>
          {refunds.length > 0 && (
            <div className={clsx('flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line py-3', done.refunds && 'text-ink-muted')}>
              <div className="min-w-0 flex-1 basis-60">
                <div className="truncate font-medium">{count(refunds.length, 'compra devuelta', 'compras devueltas')}</div>
                <div className="truncate text-xs text-ink-muted">
                  La compra y su devolución se anulan · {[...new Set(refunds.map(([e]) => byId.get(e)?.concept))].slice(0, 3).join(', ')}
                </div>
              </div>
              {done.refunds ? (
                <DoneMark name={REFUND_CATEGORY} onUndo={() => undo(['refunds'])} />
              ) : (
                <Pick name={REFUND_CATEGORY} icon="Repeat" color="#888888" sure onClick={() => apply([], true)} />
              )}
            </div>
          )}
          <Paged rows={sure} render={row} />
        </Card>
      )}

      {open.length > 0 && (
        <Card className="p-4 sm:p-5">
          <h2 className="font-display text-lg font-semibold">Estos, dilo tú</h2>
          <p className="mb-2 text-sm text-ink-muted">
            {wide
              ? 'Un toque en cada uno. Las categorías van de más a menos usadas, siempre en el mismo sitio.'
              : 'Un toque en cada uno; primero los que más movimientos arreglan.'}
          </p>
          <Paged rows={open} render={row} />
        </Card>
      )}
    </div>
  )
}

function Paged({ rows, render }: { rows: ClassifyRow[]; render: (r: ClassifyRow) => ReactNode }) {
  const [shown, setShown] = useState(PAGE)
  return (
    <>
      <div>{rows.slice(0, shown).map(render)}</div>
      {rows.length > shown && (
        <Button variant="ghost" className="mt-2 w-full" onClick={() => setShown((n) => n + PAGE * 2)}>
          Ver más ({(rows.length - shown).toLocaleString('es-ES')})
        </Button>
      )}
    </>
  )
}

const Row = memo(function Row({
  row: r,
  wide,
  from,
  done,
  catMap,
  onPick,
  onUndo,
}: {
  row: ClassifyRow
  /** Fila ampliada: el reparto, las categorías que caben y cuáles son propias de este comercio. */
  wide?: WideRow
  /** De qué cuentas viene. */
  from: string
  /** La categoría que se le ha puesto. */
  done?: string
  catMap: Map<string, Category>
  onPick: (r: ClassifyRow, o: CategoryOption) => void
  onUndo: (r: ClassifyRow) => void
}) {
  const [other, setOther] = useState(false)
  const when = r.from === r.to ? fmtDate(r.to) : `${fmtDate(r.from)} – ${fmtDate(r.to)}`
  const options = wide ? wide.options : r.sure ? r.options.slice(0, 1) : r.options
  const grid = wide?.grid
  const amount = <Money value={r.total} kind={r.kind} className="shrink-0 text-sm" />
  const concept = (
    <span className={clsx('min-w-0 font-medium', grid?.side ? 'line-clamp-2 leading-snug break-words' : 'truncate')} title={r.samples.slice(0, 5).join('\n')}>
      {r.samples[0]}
    </span>
  )
  return (
    <div
      className={clsx(
        'border-t border-line',
        grid ? 'py-2' : 'py-3',
        !grid || grid.side ? 'flex items-center gap-x-4 gap-y-2' : 'grid gap-2',
        !grid && 'flex-wrap',
      )}
    >
      <div
        className={clsx('min-w-0', done && 'opacity-60', grid?.side ? 'shrink-0' : !grid && 'flex-1 basis-60')}
        style={grid?.side ? { width: CONCEPT_W } : undefined}
      >
        {grid?.side ? (
          concept
        ) : (
          <div className="flex items-baseline justify-between gap-3">
            {concept}
            {amount}
          </div>
        )}
        <div className="flex items-baseline justify-between gap-3">
          <span className="truncate text-xs text-ink-muted">
            {r.ids.length > 1 && `${r.ids.length} movimientos · `}
            {when}
            {from && ` · ${from}`}
          </span>
          {grid?.side && amount}
        </div>
      </div>
      <div
        className={grid ? 'option-grid min-w-0 flex-1' : 'flex flex-wrap items-center gap-1.5 sm:w-[20rem] sm:justify-end lg:w-[36rem]'}
        style={grid ? ({ '--cols': grid.cols, '--lines': grid.lines } as CSSProperties) : undefined}
      >
        {done ? (
          <DoneMark name={done} onUndo={() => onUndo(r)} />
        ) : other ? (
          <CategorySelect
            className="w-full sm:w-64"
            value=""
            kinds={[r.kind, 'transfer']}
            placeholder="Elige categoría…"
            aria-label={`Categoría de ${r.samples[0]}`}
            onChange={(id) => id && onPick(r, { categoryId: id, name: catMap.get(id)?.name ?? 'su categoría' })}
          />
        ) : (
          <>
            {options.map((o) => {
              const c = o.categoryId ? catMap.get(o.categoryId) : undefined
              return (
                <Pick
                  key={o.categoryId ?? o.auto!.key}
                  name={o.name}
                  icon={c?.icon ?? 'Tag'}
                  color={c?.color ?? '#888888'}
                  sure={r.sure && o.name === r.options[0].name}
                  cell={!!grid}
                  hint={wide?.hints.includes(o.name)}
                  onClick={() => onPick(r, o)}
                />
              )
            })}
            <button onClick={() => setOther(true)} className="rounded-full px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-2 hover:text-ink">
              {r.sure && !grid ? 'Cambiar' : 'Otra…'}
            </button>
          </>
        )}
      </div>
    </div>
  )
})

function Pick({
  name,
  icon,
  color,
  sure,
  cell,
  hint,
  onClick,
}: {
  name: string
  icon: string
  color: string
  sure?: boolean
  /** Dentro de la rejilla de una fila ampliada. */
  cell?: boolean
  /** Lo que se sabe de este comercio: destaca entre las demás. */
  hint?: boolean
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      className={clsx(
        'chip-ink items-center border text-xs font-medium transition hover:brightness-125',
        cell ? 'relative flex min-w-0 gap-1.5 rounded-lg px-2 text-left leading-tight' : 'inline-flex max-w-full gap-1.5 rounded-full px-3 py-1.5',
      )}
      style={{ '--c': color, borderColor: withAlpha(color, hint ? 1 : 0.4), background: withAlpha(color, hint ? 0.3 : 0.12) } as CSSProperties}
      title={sure ? 'Clasificar solo este' : cell ? name : undefined}
    >
      <CategoryIcon name={icon} size={14} className={clsx('shrink-0', cell && 'max-sm:hidden')} />
      <span className={cell ? 'line-clamp-2 min-w-0 flex-1 break-words hyphens-auto' : 'truncate'}>{name}</span>
      {sure && <Check size={cell ? 11 : 13} className={cell ? 'absolute top-0.5 right-0.5' : 'shrink-0'} />}
    </button>
  )
}

function DoneMark({ name, onUndo }: { name: string; onUndo: () => void }) {
  return (
    <span className="flex min-w-0 items-center gap-1 text-xs">
      <ArrowRight size={13} className="shrink-0 text-income" />
      <span className="truncate font-medium text-income">{name}</span>
      <button onClick={onUndo} className="ml-1 flex items-center gap-1 rounded-full px-2 py-1.5 text-ink-muted hover:bg-surface-2 hover:text-ink">
        <Undo2 size={13} /> Deshacer
      </button>
    </span>
  )
}
