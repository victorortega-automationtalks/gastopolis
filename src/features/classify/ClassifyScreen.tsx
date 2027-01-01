import clsx from 'clsx'
import { ArrowRight, Check, ChevronDown, CircleCheck, History as HistoryIcon, Minus, Plus, Undo2, Wand2 } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCategories, useClassified, useLoadedAccounts, useRawMovements } from '../../data/hooks'
import { queries } from '../../data/queries'
import { classifyMany, classifyRefunds, reserveCategoryIds, undoClassified } from '../../data/repo'
import { autoContext } from '../../model/autocat'
import { classifyRows, popularCategories, type CategoryOption, type ClassifyRow } from '../../model/classify'
import { displayName } from '../../model/concept'
import { isoOf, today } from '../../model/period'
import { REFUND_CATEGORY, refundPairs } from '../../model/refunds'
import type { Account, Category, ClassifiedEntry, Movement } from '../../model/types'
import { useUI } from '../../store/ui'
import { Button, Card, Segmented } from '../../ui/components/primitives'
import { useWidth } from '../../ui/useWidth'
import { ClassifyHistory } from './History'
import { ReviewCard } from './ReviewCard'
import { Row } from './Row'
import { useClassify } from './store'
import { useChoices } from './useChoices'

/** Filas a la vista: según se van haciendo entran las siguientes, así que nunca hay una lista interminable. */
const PAGE = 12
/** Lo que se llevan los bordes de la tarjeta y de la fila. */
const ROW_PAD = 42
/** Lo que tarda en irse una fila hecha, y el rato en que un segundo clic sin querer no cuenta. */
const LEAVE_MS = 340
const GUARD_MS = 300
const REFUNDS = 'refunds'
const count = (n: number, one: string, many: string) => `${n.toLocaleString('es-ES')} ${n === 1 ? one : many}`
const size = (list: ClassifyRow[]) => list.reduce((n, r) => n + r.ids.length, 0)

/**
 * Clasificar: lo que falta, agrupado por comercio. Se abre una fila cada vez; al tocar una categoría la fila se va y se
 * abre la siguiente en el mismo sitio, con los botones donde estaban. Lo reconocido se acepta de golpe y todo queda en
 * el historial, donde se cambia o se deshace.
 */
export function ClassifyScreen() {
  const { movements, loading } = useRawMovements()
  const categories = useCategories()
  const accounts = useLoadedAccounts()
  if (loading || !accounts || (!categories.length && movements.length)) return null
  // Las categorías y las cuentas, ya cargadas: una consulta nueva dentro de la lista empezaría vacía y la foto saldría mal.
  return <Classify movements={movements} categories={categories} accounts={accounts} />
}

/** Foto de lo que falta: mientras clasificas, nada cambia de sitio ni de propuesta. */
function snapshot(movements: Movement[], categories: Category[], accounts: Account[]) {
  const refunds = refundPairs(movements)
  const paired = new Set(refunds.flat())
  const loose = paired.size ? movements.filter((m) => !paired.has(m.id)) : movements
  const reserve = reserveCategoryIds(categories)
  const popular = popularCategories(loose, categories, reserve)
  return { rows: classifyRows(loose, categories, reserve, autoContext(movements, accounts), popular), refunds, popular }
}

function Classify({ movements, categories, accounts }: { movements: Movement[]; categories: Category[]; accounts: Account[] }) {
  const toast = useUI((s) => s.toast)
  const navigate = useUI((s) => s.navigate)
  const { wide, toggle, open, setOpen } = useClassify()
  const history = useClassified()
  const [tab, setTab] = useState<'pending' | 'history'>('pending')
  const [remember, setRemember] = useState(true)
  const [reviewing, setReviewing] = useState(false)
  const [shown, setShown] = useState(PAGE)
  const [{ rows, refunds, popular }, setSnap] = useState(() => snapshot(movements, categories, accounts))
  /** Lo hecho desde la foto: primero se marca y se va; luego ya no está. */
  const [done, setDone] = useState<Record<string, { name: string; gone?: boolean }>>({})
  const [later, setLater] = useState<string[]>([])
  const [last, setLast] = useState<{ keys: string[]; what: string; category?: string } | null>(null)
  const [ref, width] = useWidth()

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories])
  const fromOf = useMemo(() => {
    const names = new Map(accounts.map((a) => [a.id, a.name]))
    const account = new Map(movements.map((m) => [m.id, m.accountId]))
    return new Map(rows.map((r) => [r.id, [...new Set(r.ids.map((id) => names.get(account.get(id) ?? '')))].filter(Boolean).join(', ')]))
  }, [rows, movements, accounts])

  const pending = rows.filter((r) => !done[r.id])
  const sure = rows.filter((r) => r.sure && !done[r.id]?.gone)
  const ask = useMemo(() => {
    const list = rows.filter((r) => !r.sure && !done[r.id]?.gone)
    return [...list.filter((r) => !later.includes(r.id)), ...later.flatMap((id) => list.find((r) => r.id === id) ?? [])]
  }, [rows, done, later])
  const askLeft = ask.filter((r) => !done[r.id])
  const sureLeft = sure.filter((r) => !done[r.id])
  const refundsLeft = refunds.length && !done[REFUNDS] ? refunds.length * 2 : 0
  const sureCount = size(sureLeft) + refundsLeft
  const left = size(pending) + refundsLeft
  // Una abierta cada vez: la que se ha pulsado o, si no se ha dicho nada, la primera.
  const openId = open === undefined || (open && !pending.some((r) => r.id === open)) ? (wide ? null : askLeft[0]?.id) : open

  const choices = useChoices({ rows, popular, categories, width: width - ROW_PAD, wide, openId })

  // Se marca al instante y se guarda detrás, en orden: se puede ir tocando una tras otra sin esperar.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const saved = useRef(new Map<string, string>())
  const enqueue = (job: () => Promise<void>) => {
    queue.current = queue.current.then(job).catch((e) => toast(`No se ha podido guardar: ${e instanceof Error ? e.message : String(e)}`, 'error'))
  }
  const unmark = (keys: string[]) => setDone((all) => Object.fromEntries(Object.entries(all).filter(([k]) => !keys.includes(k))))

  const apply = (picks: { row: ClassifyRow; option: CategoryOption }[], withRefunds = false) => {
    const keys = [...picks.map((p) => p.row.id), ...(withRefunds ? [REFUNDS] : [])]
    const marks = Object.fromEntries([...picks.map((p) => [p.row.id, p.option.name]), ...(withRefunds ? [[REFUNDS, REFUND_CATEGORY]] : [])])
    setDone((all) => ({ ...all, ...Object.fromEntries(keys.map((k) => [k, { name: marks[k] }])) }))
    setTimeout(() => setDone((all) => ({ ...all, ...Object.fromEntries(keys.filter((k) => all[k]).map((k) => [k, { ...all[k], gone: true }])) })), LEAVE_MS)
    const one = picks.length === 1 && !withRefunds ? picks[0] : undefined
    setLast({
      keys,
      what: one ? displayName(one.row.samples[0]) : count(size(picks.map((p) => p.row)) + (withRefunds ? refundsLeft : 0), 'movimiento', 'movimientos'),
      category: one?.option.name,
    })
    enqueue(async () => {
      try {
        if (withRefunds) saved.current.set(REFUNDS, await classifyRefunds(refunds, count(refunds.length, 'compra devuelta', 'compras devueltas')))
        const ids = await classifyMany(
          picks.map(({ row, option }) => ({
            name: displayName(row.samples[0]),
            ids: row.ids,
            categoryId: option.categoryId,
            auto: option.auto,
            rule: remember ? row.rule : undefined,
          })),
        )
        ids.forEach((id, i) => saved.current.set(picks[i].row.id, id))
      } catch (e) {
        unmark(keys.filter((k) => !saved.current.has(k)))
        throw e
      }
    })
  }

  const undoLast = () => {
    if (!last) return
    const { keys } = last
    setLast(null)
    unmark(keys)
    setOpen(keys.length === 1 && keys[0] !== REFUNDS ? keys[0] : undefined)
    enqueue(async () => {
      const ids = keys.flatMap((k) => saved.current.get(k) ?? [])
      keys.forEach((k) => saved.current.delete(k))
      await undoClassified(ids)
    })
  }

  /** Hace la foto otra vez con lo que hay guardado: desde el historial o la revisión puede volver algo de otro día. */
  const refresh = async () => {
    const [ms, cats, accs] = await Promise.all([queries.movementsByDateDesc(), queries.categoriesInOrder(), queries.accountsInOrder()])
    setSnap(snapshot(ms, cats, accs))
    setDone({})
    setLast(null)
    saved.current.clear()
  }
  const undoEntry = (e: ClassifiedEntry) =>
    enqueue(async () => {
      const n = await undoClassified([e.id])
      await refresh()
      const kept = e.items.length - n
      const pendingAgain = e.items.some((x) => reserveCategoryIds(categories).includes(x.categoryId))
      const back = pendingAgain
        ? `${e.name} vuelve a estar pendiente`
        : `Deshecho: ${count(n, 'movimiento', 'movimientos')} como ${n === 1 ? 'estaba' : 'estaban'}`
      toast(
        n
          ? `${back}${kept > 0 ? ` (${count(kept, 'ya lo habías cambiado', 'ya los habías cambiado')})` : ''}`
          : `${e.name}: ya lo habías cambiado después, se queda como está`,
        'info',
      )
    })

  /** La que se abre al quitar esta: la siguiente o, si era la última, la primera que quede. */
  const nextOf = (id: string) => {
    const list = askLeft.some((r) => r.id === id) ? askLeft : sureLeft
    const i = list.findIndex((r) => r.id === id)
    return (list[i + 1] ?? list.find((r) => r.id !== id))?.id
  }
  const [moved, setMoved] = useState(false)
  const pick = (row: ClassifyRow, option: CategoryOption) => {
    setMoved(true)
    // Si se resuelve otra con su atajo, la abierta sigue abierta.
    if (!wide && row.id === openId) setOpen(nextOf(row.id))
    else if (row.id === openId) setOpen(null)
    apply([{ row, option }])
  }
  const skip = (row: ClassifyRow) => {
    setMoved(true)
    setOpen(nextOf(row.id))
    setLater((l) => [...l.filter((x) => x !== row.id), row.id])
  }
  // Funciones fijas: con todas abiertas hay cientos de botones y solo debe repintarse la fila que cambia.
  const latest = useRef({ pick, skip })
  useEffect(() => {
    latest.current = { pick, skip }
  })
  const lastPick = useRef(0)
  const onPick = useCallback((r: ClassifyRow, o: CategoryOption) => {
    const now = performance.now()
    if (now - lastPick.current < GUARD_MS) return
    lastPick.current = now
    latest.current.pick(r, o)
  }, [])
  const onSkip = useCallback((r: ClassifyRow) => latest.current.skip(r), [])
  const onOpen = useCallback(
    (id: string | null) => {
      if (performance.now() - lastPick.current < GUARD_MS) return
      setMoved(false)
      setOpen(id)
    },
    [setOpen],
  )

  const render = (list: ClassifyRow[], skippable: boolean) =>
    list.map((r) => (
      <Row
        key={r.id}
        row={r}
        open={r.id === openId}
        focus={moved}
        choices={choices.get(r.id)}
        from={fromOf.get(r.id) ?? ''}
        done={done[r.id]?.name}
        catMap={catMap}
        onOpen={onOpen}
        onPick={onPick}
        onSkip={skippable ? onSkip : undefined}
      />
    ))

  return (
    <div ref={ref} className={clsx('mx-auto grid w-full grid-cols-1 gap-4', !(wide && tab === 'pending') && 'max-w-4xl')}>
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 className="font-display text-xl font-semibold" aria-live="polite">
            {left ? (
              <>
                {left === 1 ? 'Queda' : 'Quedan'} {left.toLocaleString('es-ES')}{' '}
                <span className="max-sm:hidden">{left === 1 ? 'movimiento' : 'movimientos'}</span>
              </>
            ) : (
              'Todo clasificado'
            )}
          </h2>
          <Segmented
            value={tab}
            onChange={setTab}
            options={[
              { value: 'pending', label: 'Pendientes' },
              { value: 'history', label: 'Historial' },
            ]}
          />
        </div>
        <Progress history={history} left={left} catMap={catMap} />
      </div>

      {tab === 'history' ? (
        <ClassifyHistory onUndo={undoEntry} />
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {/* Alto fijo: al clasificar cambia el texto, no el sitio de lo de abajo. */}
          <div className="flex min-h-9 items-center justify-between gap-x-4 text-sm">
            {last ? (
              <div key={last.keys.join()} className="fade-in flex min-w-0 items-center gap-1.5">
                <Check size={15} className="shrink-0 text-income" />
                <span className="truncate text-ink-muted">{last.what}</span>
                <ArrowRight size={13} className="shrink-0 text-ink-muted" />
                <span className="shrink-0 font-medium">{last.category ?? 'clasificados'}</span>
                <Button size="sm" variant="ghost" onClick={undoLast} aria-label="Deshacer">
                  <Undo2 size={13} /> <span className="max-sm:hidden">Deshacer</span>
                </Button>
              </div>
            ) : (
              <p className="text-ink-muted">{!left ? '' : wide ? 'Toca la categoría de cada uno.' : 'Toca una categoría y pasa sola a la siguiente.'}</p>
            )}
            {pending.length > 0 && (
              <Button
                size="sm"
                variant="ghost"
                onClick={toggle}
                aria-pressed={wide}
                title={wide ? 'Abrir solo una fila cada vez' : 'Enseñar las categorías en todas las filas a la vez'}
              >
                {wide ? <Minus size={14} /> : <Plus size={14} />} {wide ? 'De una en una' : 'Abrir todas'}
              </Button>
            )}
          </div>

          {sureCount > 0 && (
            <Card className="p-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <div className="min-w-0 flex-1 basis-60">
                  <h3 className="font-medium">{sureCount === 1 ? 'Este ya sé dónde va' : `Estos ${sureCount.toLocaleString('es-ES')} ya sé dónde van`}</h3>
                  <p className="line-clamp-2 text-sm text-ink-muted">{summary(sureLeft, refundsLeft)}</p>
                </div>
                <div className="flex gap-2 max-sm:w-full">
                  {sureLeft.length > 0 && (
                    <Button variant="ghost" onClick={() => setReviewing(!reviewing)} aria-expanded={reviewing}>
                      Revisar <ChevronDown size={15} className={clsx('transition-transform', reviewing && 'rotate-180')} />
                    </Button>
                  )}
                  <Button
                    variant="primary"
                    className="max-sm:flex-1"
                    onClick={() =>
                      apply(
                        sureLeft.map((row) => ({ row, option: row.options[0] })),
                        refundsLeft > 0,
                      )
                    }
                  >
                    <Wand2 size={16} /> {sureCount === 1 ? 'Aceptar' : 'Aceptar todos'}
                  </Button>
                </div>
              </div>
              {reviewing && <div className="fade-in -mx-2 mt-3 grid grid-cols-1 gap-1 border-t border-line pt-2">{render(sure, false)}</div>}
            </Card>
          )}

          {ask.length > 0 && (
            <Card className="p-2">
              <div className="grid grid-cols-1 gap-1">{render(ask.slice(0, shown), askLeft.length > 1)}</div>
              {ask.length > shown && (
                <Button variant="ghost" className="mt-1 w-full" onClick={() => setShown((n) => n + PAGE * 2)}>
                  Y {count(ask.length - shown, 'comercio más', 'comercios más')}
                </Button>
              )}
            </Card>
          )}

          <ReviewCard categories={categories} onChange={() => enqueue(refresh)} />

          {left > 0 ? (
            <label className="flex cursor-pointer items-center gap-2 px-1 text-sm text-ink-muted">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
              Clasificar igual los que lleguen después del mismo comercio
            </label>
          ) : (
            <Card className="flex flex-col items-center gap-3 px-6 py-12 text-center">
              <CircleCheck size={44} className="pop text-income" />
              <p className="text-sm text-ink-muted">Cuando llegue algo que no se reconozca, aparecerá aquí.</p>
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => navigate('movimientos')}>Ver movimientos</Button>
                {history.length > 0 && (
                  <Button variant="ghost" onClick={() => setTab('history')}>
                    <HistoryIcon size={15} /> Ver el historial
                  </Button>
                )}
              </div>
            </Card>
          )}
        </div>
      )}
    </div>
  )
}

/** «Supermercado 12 · Gasolina 5 · …», lo que más hay primero. */
function summary(rows: ClassifyRow[], refunds: number): string {
  const by = new Map<string, number>(refunds ? [[REFUND_CATEGORY, refunds]] : [])
  for (const r of rows) by.set(r.options[0].name, (by.get(r.options[0].name) ?? 0) + r.ids.length)
  return [...by]
    .sort((a, b) => b[1] - a[1])
    .map(([name, n]) => `${name} ${n}`)
    .join(' · ')
}

/** Lo clasificado hoy, con el color de cada categoría, frente a lo que queda. */
function Progress({ history, left, catMap }: { history: ClassifiedEntry[]; left: number; catMap: Map<string, Category> }) {
  const day = today()
  const by = new Map<string, number>()
  // En el orden en que se han ido usando: la barra crece sin que los colores cambien de sitio.
  for (const e of history.filter((x) => isoOf(new Date(x.at)) === day && !x.turned && x.items.some((it) => it.categoryId !== x.categoryId)).reverse()) {
    by.set(e.categoryId, (by.get(e.categoryId) ?? 0) + e.items.length)
  }
  const n = [...by.values()].reduce((a, b) => a + b, 0)
  if (!n && !left) return null
  return (
    <div>
      <div
        className="flex h-2.5 gap-px overflow-hidden rounded-full bg-line"
        role="progressbar"
        aria-label="Clasificado hoy"
        aria-valuemin={0}
        aria-valuemax={n + left}
        aria-valuenow={n}
      >
        {[...by].map(([id, k]) => (
          <span
            key={id}
            className="transition-[flex-grow] duration-500 ease-out"
            style={{ flexGrow: k, flexBasis: 0, background: catMap.get(id)?.color ?? '#888888' }}
            title={`${catMap.get(id)?.name ?? ''}: ${k}`}
          />
        ))}
        <span className="transition-[flex-grow] duration-500 ease-out" style={{ flexGrow: left, flexBasis: 0 }} />
      </div>
      <p className="mt-1.5 text-xs text-ink-muted">{n > 0 ? `${count(n, 'clasificado', 'clasificados')} hoy` : 'Hoy aún no has clasificado ninguno'}</p>
    </div>
  )
}
