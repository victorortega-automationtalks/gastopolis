import clsx from 'clsx'
import { ArrowRight, Check, CircleCheck, Undo2, Wand2 } from 'lucide-react'
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { useAccounts, useCategories, useCategoryMap, useRawMovements } from '../../data/hooks'
import { classifyMany, markRefunds, reserveCategoryIds, undoClassify } from '../../data/repo'
import { withAlpha } from '../../lib/color'
import { autoContext } from '../../model/autocat'
import { classifyRows, type CategoryOption, type ClassifyRow } from '../../model/classify'
import { fmtDate } from '../../model/format'
import { REFUND_CATEGORY, refundPairs } from '../../model/refunds'
import type { Category, Movement } from '../../model/types'
import { useUI } from '../../store/ui'
import { Button, Card, Money } from '../../ui/components/primitives'
import { CategoryIcon } from '../../ui/icons'
import { CategorySelect } from '../categories/CategorySelect'

/** Filas que se pintan de entrada en cada bloque. */
const PAGE = 25
const count = (n: number, one: string, many: string) => `${n.toLocaleString('es-ES')} ${n === 1 ? one : many}`

interface Done {
  name: string
  before: Movement[]
  ruleId?: string
}

/**
 * Clasificar: una lista con lo que falta, agrupado por comercio. Arriba, lo que tiene una categoría segura: se acepta
 * todo con un botón. Debajo, lo que tienes que decir tú: un toque en cada uno. Todo se guarda al momento y se deshace en
 * la misma fila.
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
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<Record<string, Done>>({})

  // Las filas son una foto al entrar: lo clasificado se queda en su sitio, marcado, y nada se mueve bajo el dedo.
  const [{ rows, refunds }] = useState(() => {
    const refunds = refundPairs(movements)
    const paired = new Set(refunds.flat())
    const loose = paired.size ? movements.filter((m) => !paired.has(m.id)) : movements
    return { rows: classifyRows(loose, categories, reserveCategoryIds(categories), autoContext(movements)), refunds }
  })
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

  const undo = async (entries: Record<string, Done>) => {
    await undoClassify(
      Object.values(entries).flatMap((d) => d.before),
      Object.values(entries).map((d) => d.ruleId),
    )
    setDone((all) => Object.fromEntries(Object.entries(all).filter(([k]) => !(k in entries))))
  }

  /** Clasifica las filas, cada una en su opción. Devuelve lo necesario para deshacerlo. */
  const apply = async (picks: { row: ClassifyRow; option: CategoryOption }[], withRefunds = false) => {
    if (busy) return
    setBusy(true)
    try {
      const entries: Record<string, Done> = {}
      if (withRefunds) {
        const before = beforeOf(refunds.flat())
        await markRefunds(refunds)
        entries.refunds = { name: REFUND_CATEGORY, before }
      }
      const before = picks.map((p) => beforeOf(p.row.ids))
      const ruleIds = await classifyMany(
        picks.map(({ row, option }) => ({ ids: row.ids, categoryId: option.categoryId, auto: option.auto, rule: remember ? row.rule : undefined })),
      )
      picks.forEach(({ row, option }, i) => (entries[row.id] = { name: option.name, before: before[i], ruleId: ruleIds[i] }))
      setDone((all) => ({ ...all, ...entries }))
      return entries
    } catch (e) {
      toast(`No se ha podido clasificar: ${e instanceof Error ? e.message : String(e)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  const acceptAll = async () => {
    const entries = await apply(
      sureLeft.map((row) => ({ row, option: row.options[0] })),
      refundsLeft > 0,
    )
    if (entries) toast(`${count(sureCount, 'movimiento clasificado', 'movimientos clasificados')}`, 'ok', { label: 'Deshacer', run: () => void undo(entries) })
  }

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
    <Row
      key={r.id}
      row={r}
      from={[...new Set(beforeOf(r.ids).map((m) => accountName.get(m.accountId ?? '')))].filter(Boolean).join(', ')}
      done={done[r.id]}
      busy={busy}
      onPick={(option) => void apply([{ row: r, option }])}
      onUndo={() => void undo({ [r.id]: done[r.id] })}
    />
  )

  return (
    <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
        <span className="font-medium">{pending ? `${count(pending, 'movimiento', 'movimientos')} por clasificar` : 'Ya no queda nada por clasificar'}</span>
        <label className="flex cursor-pointer items-center gap-2 text-ink-muted">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
          Hacer lo mismo con los que lleguen después
        </label>
      </div>

      {(sure.length > 0 || refunds.length > 0) && (
        <Card className="p-4 sm:p-5">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold">Reconocidos</h2>
              <p className="text-sm text-ink-muted">Si alguno no te cuadra, cámbialo antes; el resto, de una vez.</p>
            </div>
            {sureCount > 0 && (
              <Button variant="primary" disabled={busy} onClick={() => void acceptAll()} className="max-sm:w-full">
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
                <DoneMark name={REFUND_CATEGORY} onUndo={() => void undo({ refunds: done.refunds })} />
              ) : (
                <Pick name={REFUND_CATEGORY} icon="Repeat" color="#888888" sure disabled={busy} onClick={() => void apply([], true)} />
              )}
            </div>
          )}
          <Paged rows={sure} render={row} />
        </Card>
      )}

      {open.length > 0 && (
        <Card className="p-4 sm:p-5">
          <h2 className="font-display text-lg font-semibold">Estos, dilo tú</h2>
          <p className="mb-2 text-sm text-ink-muted">Un toque en cada uno; primero los que más movimientos arreglan.</p>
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

function Row({
  row: r,
  from,
  done,
  busy,
  onPick,
  onUndo,
}: {
  row: ClassifyRow
  /** De qué cuentas viene. */
  from: string
  done?: Done
  busy: boolean
  onPick: (o: CategoryOption) => void
  onUndo: () => void
}) {
  const catMap = useCategoryMap()
  const [other, setOther] = useState(false)
  const when = r.from === r.to ? fmtDate(r.to) : `${fmtDate(r.from)} – ${fmtDate(r.to)}`
  const options = r.sure ? r.options.slice(0, 1) : r.options
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line py-3">
      <div className={clsx('min-w-0 flex-1 basis-60', done && 'opacity-60')}>
        <div className="flex items-baseline justify-between gap-3">
          <span className="truncate font-medium" title={r.samples.slice(0, 5).join('\n')}>
            {r.samples[0]}
          </span>
          <Money value={r.total} kind={r.kind} className="shrink-0 text-sm" />
        </div>
        <div className="truncate text-xs text-ink-muted">
          {r.ids.length > 1 && `${r.ids.length} movimientos · `}
          {when}
          {from && ` · ${from}`}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 sm:w-[20rem] sm:justify-end lg:w-[34rem]">
        {done ? (
          <DoneMark name={done.name} onUndo={onUndo} />
        ) : other ? (
          <CategorySelect
            className="w-full sm:w-64"
            value=""
            kinds={[r.kind, 'transfer']}
            placeholder="Elige categoría…"
            aria-label={`Categoría de ${r.samples[0]}`}
            onChange={(id) => id && onPick({ categoryId: id, name: catMap.get(id)?.name ?? 'su categoría' })}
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
                  sure={r.sure}
                  disabled={busy}
                  onClick={() => onPick(o)}
                />
              )
            })}
            <button onClick={() => setOther(true)} className="rounded-full px-2.5 py-1.5 text-xs font-medium text-ink-muted hover:bg-surface-2 hover:text-ink">
              {r.sure ? 'Cambiar' : 'Otra…'}
            </button>
          </>
        )}
      </div>
    </div>
  )
}

function Pick({
  name,
  icon,
  color,
  sure,
  disabled,
  onClick,
}: {
  name: string
  icon: string
  color: string
  sure?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="chip-ink inline-flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition hover:brightness-125 disabled:opacity-60"
      style={{ '--c': color, borderColor: withAlpha(color, 0.4), background: withAlpha(color, 0.12) } as CSSProperties}
      title={sure ? 'Clasificar solo este' : undefined}
    >
      <CategoryIcon name={icon} size={14} />
      <span className="truncate">{name}</span>
      {sure && <Check size={13} />}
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
