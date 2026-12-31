import clsx from 'clsx'
import { ArrowRight, ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { applyReview, undoReview } from '../../data/repo'
import { kindsFor } from '../../model/classify'
import { displayName } from '../../model/concept'
import { namesPhrase } from '../../model/format'
import {
  REVIEW_REASONS,
  reviewCount,
  reviewLines,
  reviewPlan,
  type Effect,
  type Review,
  type ReviewChoices,
  type ReviewLine,
  type ReviewReason,
} from '../../model/review'
import type { Category } from '../../model/types'
import { useUI } from '../../store/ui'
import { Button, Card, Money } from '../../ui/components/primitives'
import { CategorySelect } from '../categories/CategorySelect'
import { Breakdown } from './Breakdown'
import { CategoryBadge } from './Row'
import { useClassify } from './store'
import { forgetReview, useReview, useReviewEffect } from './useReview'

const AUTO = '__auto'
/** Líneas y conceptos a la vista de una vez; el resto, si se pide. */
const LINES = 8
const COPY: Record<ReviewReason, { title: string; why: string }> = {
  returned: { title: 'Te lo han devuelto', why: 'Estaban como ingresos, pero no has ganado nada: restan de lo que gastaste.' },
  own: { title: 'Es tuyo y cambia de sitio', why: 'Ni lo has gastado ni lo has ganado: son traspasos.' },
  hidden: { title: 'Escondidos en traspasos', why: 'Son pagos y cobros de verdad, y no contaban en ningún sitio.' },
  rule: { title: 'Se los llevó una regla de más', why: 'Buscaba el nombre de un pueblo. Se queda con el del comercio.' },
  mixed: { title: 'Son otra cosa', why: 'Misma marca o misma categoría, pero un viaje no es comida ni una venta es una devolución.' },
  said: { title: 'Bizum que dicen en qué fueron', why: 'Están en una categoría que solo dice cómo se pagaron.' },
}
const count = (n: number) => `${n.toLocaleString('es-ES')} ${n === 1 ? 'movimiento' : 'movimientos'}`

/**
 * Lo que ya tiene categoría pero no cuenta como debería: se ve qué se movería, por qué y cómo quedan las cifras, y nada
 * cambia hasta aceptarlo. Lo que se deja como está se apunta en el historial y no se vuelve a preguntar.
 */
export function ReviewCard({ categories, onChange }: { categories: Category[]; onChange: () => void }) {
  const review = useReview()
  if (!review?.items.length) return null
  return <Proposal review={review} catMap={new Map(categories.map((c) => [c.id, c]))} onChange={onChange} />
}

function Proposal({ review, catMap, onChange }: { review: Review; catMap: Map<string, Category>; onChange: () => void }) {
  const toast = useUI((s) => s.toast)
  const called = useClassify((s) => s.review)
  const [open, setOpen] = useState(called)
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!called) return
    card.current?.scrollIntoView({ block: 'start' })
    useClassify.setState({ review: false })
  }, [called])
  const [chosen, setChosen] = useState<ReviewChoices>({})
  const [busy, setBusy] = useState(false)
  const { plan, effect } = useReviewEffect(review, chosen)!
  const n = reviewCount(plan)
  const total = review.items.reduce((a, it) => a + it.ids.length, 0)
  const onlyBizum = review.items.every((it) => it.reason === 'said')
  const put = (ids: string[], value?: string) =>
    setChosen((c) => ({
      ...Object.fromEntries(Object.entries(c).filter(([k]) => !ids.includes(k))),
      ...(value === undefined ? {} : Object.fromEntries(ids.map((id) => [id, value]))),
    }))

  const save = async (keepAll: boolean) => {
    setBusy(true)
    try {
      const receipt = await applyReview(keepAll ? reviewPlan(review, Object.fromEntries(review.items.map((it) => [it.id, '']))) : plan)
      forgetReview()
      onChange()
      const moved = keepAll ? 0 : n
      toast(moved ? `${count(moved)} en su sitio` : 'Se quedan como están', 'ok', {
        label: 'Deshacer',
        run: () => void undoReview(receipt).then(onChange),
      })
      setChosen({})
      setOpen(false)
    } catch (e) {
      toast(`No se ha podido guardar: ${e instanceof Error ? e.message : String(e)}`, 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div ref={card} className="scroll-mt-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="min-w-0 flex-1 basis-60">
            <h3 className="font-medium">
              {onlyBizum
                ? `${total.toLocaleString('es-ES')} ${total === 1 ? 'pago por Bizum ya dice en qué fue' : 'pagos por Bizum ya dicen en qué fueron'}`
                : `${count(total)} no ${total === 1 ? 'cuenta como debería' : 'cuentan como deberían'}`}
            </h3>
            <p className="text-sm text-ink-muted">{onlyBizum ? COPY.said.why : 'Mira dónde irían antes de moverlos: nada cambia hasta que lo aceptes.'}</p>
          </div>
          <div className="flex gap-2 max-sm:w-full">
            <Button variant="ghost" disabled={busy} onClick={() => void save(true)}>
              Dejarlos así
            </Button>
            <Button className="max-sm:flex-1" onClick={() => setOpen(!open)} aria-expanded={open}>
              Revisar <ChevronDown size={15} className={clsx('transition-transform', open && 'rotate-180')} />
            </Button>
          </div>
        </div>
        <Figures effect={effect} />
        {open && (
          <div className="fade-in mt-4 grid grid-cols-1 gap-5 border-t border-line pt-4">
            {REVIEW_REASONS.map((reason) => (
              <Section
                key={reason}
                reason={reason}
                lines={reviewLines(review.items.filter((it) => it.reason === reason))}
                rules={review.rules.filter((r) => review.items.some((it) => it.reason === reason && it.ruleId === r.id))}
                chosen={chosen}
                put={put}
                catMap={catMap}
              />
            ))}
            <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-3 border-t border-line pt-4">
              <p className="min-w-0 flex-1 basis-60 text-xs text-ink-muted">
                Lo que no marques se queda como está y no se vuelve a preguntar. Todo se puede deshacer.
              </p>
              <Button variant="primary" className="max-sm:w-full" disabled={busy} onClick={() => void save(false)}>
                {n ? `Poner ${n.toLocaleString('es-ES')} en su sitio` : 'Dejarlos así'}
              </Button>
            </div>
          </div>
        )}
      </Card>
    </div>
  )
}

/** Gastos e ingresos del último año, como están y como quedarían. Si no cambia ninguno, nada. */
function Figures({ effect: { before, after } }: { effect: Effect }) {
  const rows = (['expense', 'income'] as const).filter((k) => Math.abs(before[k] - after[k]) >= 1)
  if (!rows.length) return null
  return (
    <div className="mt-3 flex flex-wrap items-baseline gap-x-6 gap-y-1.5 rounded-xl bg-surface-2 px-3 py-2.5 text-sm">
      {rows.map((k) => (
        <span key={k} className="flex flex-wrap items-baseline gap-x-1.5">
          <span className="text-ink-muted">{k === 'expense' ? 'Gastos' : 'Ingresos'}</span>
          <Money value={before[k]} className="text-ink-muted" />
          <ArrowRight size={13} className="self-center text-ink-muted" aria-label="pasarían a" />
          <Money value={after[k]} className="font-semibold" />
        </span>
      ))}
      <span className="text-xs text-ink-muted">en los últimos 12 meses</span>
    </div>
  )
}

interface Choosing {
  chosen: ReviewChoices
  put: (ids: string[], value?: string) => void
  catMap: Map<string, Category>
}

function Section({ reason, lines, rules, ...rest }: { reason: ReviewReason; lines: ReviewLine[]; rules: Review['rules'] } & Choosing) {
  const [all, setAll] = useState(false)
  if (!lines.length) return null
  // Si solo sobra una, se enseña: un botón ocuparía lo mismo.
  const shown = all || lines.length <= LINES + 1 ? lines : lines.slice(0, LINES)
  return (
    <section>
      <h4 className="text-sm font-semibold">{COPY[reason].title}</h4>
      <p className="mb-1 text-sm text-ink-muted">
        {COPY[reason].why}
        {rules.map((r) => (
          <span key={r.id} className="block">
            Regla «{r.was}» → «{r.pattern}».
          </span>
        ))}
      </p>
      <ul className="divide-y divide-line">
        {shown.map((l) => (
          <Line key={l.id} line={l} {...rest} />
        ))}
      </ul>
      {shown.length < lines.length && (
        <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
          Ver las otras {lines.length - shown.length}
        </Button>
      )}
    </section>
  )
}

/** Detrás del número: «33 que estaban en Bizum recibidos». */
function why({ count: n, turn }: ReviewLine, on: boolean, from: string): string {
  if (!on) return n === 1 ? `se queda en ${from}` : `se quedan en ${from}`
  if (turn) return n === 1 ? 'se queda ahí, pero resta de los gastos' : 'se quedan ahí, pero restan de los gastos'
  return `que ${n === 1 ? 'estaba' : 'estaban'} en ${from}`
}

/** Lo que va a una categoría: se marca o se deja, y dentro están sus conceptos, cada uno con la suya. */
function Line({ line: l, chosen, put, catMap }: { line: ReviewLine } & Choosing) {
  const [open, setOpen] = useState(false)
  const ids = l.items.map((it) => it.id)
  const on = l.items.filter((it) => chosen[it.id] !== '' && chosen[it.id] !== it.from).length
  const nameOf = (id: string) => catMap.get(id)?.name ?? ''
  const from = namesPhrase(l.from.map(nameOf))
  return (
    <li>
      <div className="flex items-center gap-2 py-2">
        <label className="-ml-1 flex shrink-0 cursor-pointer items-center justify-center self-stretch p-1 pointer-coarse:min-w-11">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[var(--accent)]"
            checked={on > 0}
            ref={(el) => {
              if (el) el.indeterminate = on > 0 && on < ids.length
            }}
            onChange={() => put(ids, on === ids.length ? '' : undefined)}
            aria-label={`${l.option.name}, desde ${from}`}
          />
        </label>
        <button
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg py-0.5 text-left hover:bg-surface-2"
        >
          <CategoryBadge category={l.option.categoryId ? catMap.get(l.option.categoryId) : undefined} className={clsx('max-sm:hidden', !on && 'opacity-40')} />
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline gap-3">
              <span className={clsx('line-clamp-2 min-w-0 flex-1 text-sm font-medium', !on && 'text-ink-muted')}>
                {l.option.name}
                {l.option.auto && <span className="font-normal text-ink-muted"> (nueva)</span>}
              </span>
              <Money value={l.total} signed className="shrink-0 text-sm" />
            </span>
            <span className="line-clamp-2 text-xs text-ink-muted">
              {l.count.toLocaleString('es-ES')} {why(l, on > 0, from)}
            </span>
          </span>
          <ChevronDown size={16} className={clsx('mr-1 shrink-0 text-ink-muted transition-transform', open && 'rotate-180')} />
        </button>
      </div>
      {open && (
        <div className="fade-in pb-3 sm:pl-8">
          {l.turn ? <Breakdown ids={l.items[0].ids} title={from} /> : <Concepts line={l} nameOf={nameOf} chosen={chosen} put={put} />}
        </div>
      )}
    </li>
  )
}

/** Los conceptos de una línea, para mandar alguno a otra categoría o dejarlo donde está. */
function Concepts({ line: l, nameOf, chosen, put }: { line: ReviewLine; nameOf: (id: string) => string } & Omit<Choosing, 'catMap'>): ReactNode {
  const [all, setAll] = useState(false)
  const shown = all || l.items.length <= LINES + 1 ? l.items : l.items.slice(0, LINES)
  return (
    <>
      <ul className="grid grid-cols-1 gap-2">
        {shown.map((it) => {
          const name = displayName(it.concept)
          const own = it.option.categoryId ?? AUTO
          const value = chosen[it.id] ?? own
          return (
            <li key={it.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,1fr)_auto_15rem]">
              <span className="min-w-0 text-sm" title={it.concept}>
                <span className="block truncate">
                  {name}
                  {it.ids.length > 1 && <span className="text-xs text-ink-muted"> × {it.ids.length}</span>}
                </span>
                {l.from.length > 1 && <span className="block truncate text-xs text-ink-muted">en {nameOf(it.from)}</span>}
              </span>
              <Money value={it.total} signed className="text-sm" />
              <CategorySelect
                className="max-sm:col-span-2"
                value={value === it.from ? '' : value}
                onChange={(v) => put([it.id], v === own ? undefined : v)}
                kinds={kindsFor(it.total > 0 ? 'income' : 'expense')}
                exclude={[it.from]}
                extra={it.option.auto ? [{ value: AUTO, label: `${it.option.name} (nueva)` }] : []}
                placeholder={`Dejar en ${nameOf(it.from)}`}
                aria-label={`Categoría de ${name}`}
              />
            </li>
          )
        })}
      </ul>
      {shown.length < l.items.length && (
        <Button size="sm" variant="ghost" className="mt-1" onClick={() => setAll(true)}>
          Ver los otros {l.items.length - shown.length}
        </Button>
      )}
    </>
  )
}
