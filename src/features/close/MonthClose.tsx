import clsx from 'clsx'
import { ArrowDown, ArrowUp, CalendarCheck, Check, ChevronLeft, Eye, Sparkles, Target, X } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { useCategories, useMovements, useSettings } from '../../data/hooks'
import { saveSettings, setBudgets } from '../../data/repo'
import { withAlpha } from '../../lib/color'
import { fmtMoney, fmtMonth, fmtPercent, monthName } from '../../model/format'
import { dataAsOf, monthEndOf } from '../../model/insights'
import { monthToClose, type CloseGoal, type MonthClose } from '../../model/monthClose'
import { today } from '../../model/period'
import { useUI } from '../../store/ui'
import { Button, Modal } from '../../ui/components/primitives'
import { CategoryIcon } from '../../ui/icons'

type MoneyFn = (v: number, o?: { signed?: boolean; compact?: boolean }) => string

const nameOf = (month: string) => monthName(+month.slice(5, 7))
const capital = (s: string) => s[0].toUpperCase() + s.slice(1)

/** Los primeros días del mes propone repasar el anterior. Se va al verlo o al descartarlo, y no insiste. */
export function MonthCloseInvite({ onOpen }: { onOpen: (month: string) => void }) {
  const { movements } = useMovements()
  const settings = useSettings()
  const toast = useUI((s) => s.toast)
  const month = useMemo(() => {
    const now = today()
    return dataAsOf(movements, now).stale ? null : monthToClose(movements, now, settings.lastClosedMonth)
  }, [movements, settings.lastClosedMonth])
  if (!month) return null
  const name = nameOf(month)
  const dismiss = async () => {
    const previous = settings.lastClosedMonth
    await saveSettings({ lastClosedMonth: month })
    toast(`Lo tienes en Inicio, volviendo a ${name}.`, 'info', { label: 'Deshacer', run: () => void saveSettings({ lastClosedMonth: previous }) })
  }
  return (
    <div className="glass flex items-center gap-3 rounded-2xl py-2 pr-2 pl-4">
      <CalendarCheck size={20} className="shrink-0 text-accent-2" />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium">{capital(name)} ya ha terminado</div>
        <div className="text-xs text-ink-muted">Repásalo en un minuto</div>
      </div>
      <Button size="sm" variant="primary" onClick={() => onOpen(month)}>
        Ver cómo fue
      </Button>
      <button
        onClick={dismiss}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-2 hover:text-ink"
        aria-label="Ahora no"
      >
        <X size={16} />
      </button>
    </div>
  )
}

/**
 * El repaso del mes en cuatro pasos, una idea en cada uno. Informa y ofrece; no puntúa ni riñe. `close` es una foto hecha
 * al abrirlo: si aquí mismo se pone un presupuesto, el repaso no cambia bajo los pies.
 */
export function MonthCloseDialog({ close: c, onClose }: { close: MonthClose; onClose: () => void }) {
  const { month } = c
  const settings = useSettings()
  const [step, setStep] = useState(0)
  const money: MoneyFn = (v, o = {}) => fmtMoney(v, { currency: settings.currency, locale: settings.locale, ...o })

  const steps: { label: string; body: ReactNode }[] = [
    { label: 'Cómo fue', body: <HowStep c={c} money={money} /> },
    { label: 'Lo mejor', body: <BestStep c={c} money={money} /> },
    { label: 'Una cosa que mirar', body: <LookStep c={c} money={money} onLeave={onClose} /> },
    { label: 'Tu objetivo', body: <GoalStep c={c} money={money} locale={settings.locale} onLeave={onClose} /> },
  ]
  const last = step === steps.length - 1
  const finish = async () => {
    // Repasar un mes antiguo no adelanta ni retrasa la siguiente propuesta.
    if (!settings.lastClosedMonth || month > settings.lastClosedMonth) await saveSettings({ lastClosedMonth: month })
    onClose()
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={capital(fmtMonth(month, true))}
      footer={
        <>
          {step > 0 && (
            <Button variant="ghost" className="mr-auto" onClick={() => setStep(step - 1)}>
              <ChevronLeft size={15} /> Atrás
            </Button>
          )}
          <Button variant="primary" onClick={() => (last ? void finish() : setStep(step + 1))}>
            {last ? (
              <>
                <Check size={15} /> Listo
              </>
            ) : (
              'Siguiente'
            )}
          </Button>
        </>
      }
    >
      <div className="mb-5 flex gap-1.5" aria-hidden>
        {steps.map((s, i) => (
          <span key={s.label} className={clsx('h-1 flex-1 rounded-full', i <= step ? 'bg-accent-2' : 'bg-surface-2')} />
        ))}
      </div>
      <div className="min-h-72" aria-live="polite">
        <h3 className="mb-3 text-sm font-medium text-ink-muted">
          {steps[step].label}
          <span className="sr-only">
            , paso {step + 1} de {steps.length}
          </span>
        </h3>
        {steps[step].body}
      </div>
    </Modal>
  )
}

function Headline({ children }: { children: ReactNode }) {
  return <p className="text-2xl leading-snug font-semibold">{children}</p>
}

function HowStep({ c, money }: { c: MonthClose; money: MoneyFn }) {
  const diff = c.usual == null ? null : c.expense - c.usual
  const calm = diff != null && Math.abs(diff) < Math.max(5, c.usual! * 0.03)
  return (
    <>
      <p className="text-sm text-ink-muted">Gastaste</p>
      <p className="text-5xl font-semibold tracking-tight">{money(c.expense)}</p>
      {diff != null && (
        <p className="mt-3 flex items-center gap-1.5 text-sm">
          {!calm && (diff < 0 ? <ArrowDown size={15} className="text-income" /> : <ArrowUp size={15} className="text-ink-muted" />)}
          {calm ? 'Lo mismo que en un mes normal' : `${money(Math.abs(diff))} ${diff < 0 ? 'menos' : 'más'} que en un mes normal`}
        </p>
      )}
      <div className="mt-6 grid grid-cols-2 gap-3 border-t border-line pt-4">
        <div>
          <div className="text-xs text-ink-muted">Entró</div>
          <div className="text-lg font-semibold">{money(c.income)}</div>
        </div>
        <div>
          <div className="text-xs text-ink-muted">{c.net >= 0 ? 'Te quedó' : 'Salió de más'}</div>
          <div className={clsx('text-lg font-semibold', c.net >= 0 && 'text-income')}>{money(Math.abs(c.net))}</div>
        </div>
      </div>
    </>
  )
}

function BestStep({ c, money }: { c: MonthClose; money: MoneyFn }) {
  const b = c.best
  const name = nameOf(c.month)
  return (
    <>
      <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-income/12 text-income">
        <Sparkles size={22} />
      </span>
      {b.type === 'category' && (
        <>
          <Headline>
            En {b.name} gastaste {money(b.less)} menos
          </Headline>
          <p className="mt-2 text-sm text-ink-muted">que en un mes normal. Es la categoría que más bajó.</p>
        </>
      )}
      {b.type === 'saved' && (
        <>
          <Headline>Te quedaron {money(b.net)}</Headline>
          <p className="mt-2 text-sm text-ink-muted">En {name} entró más de lo que salió.</p>
        </>
      )}
      {b.type === 'quiet' && (
        <>
          <Headline>{b.days} días sin gastar nada</Headline>
          <p className="mt-2 text-sm text-ink-muted">Son los días en los que no salió ni un euro en {name}.</p>
        </>
      )}
      {b.type === 'tracked' && (
        <>
          <Headline>Sabes en qué se fue</Headline>
          <p className="mt-2 text-sm text-ink-muted">
            Tienes {b.count} movimientos de {name}. Con eso ya se puede decidir.
          </p>
        </>
      )}
    </>
  )
}

function LookStep({ c, money, onLeave }: { c: MonthClose; money: MoneyFn; onLeave: () => void }) {
  const toast = useUI((s) => s.toast)
  const navigate = useUI((s) => s.navigate)
  const setFilters = useUI((s) => s.setFilters)
  const categories = useCategories()
  const l = c.look
  const budgeted = !!l && !!categories.find((x) => x.id === l.categoryId)?.budgetMonthly
  if (!l)
    return (
      <>
        <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-income/12 text-income">
          <Check size={22} />
        </span>
        <Headline>Nada que señalar</Headline>
        <p className="mt-2 text-sm text-ink-muted">
          {c.usual == null ? 'Es el primer mes con datos. Con otro más se podrá comparar.' : 'Ninguna categoría se alejó mucho de lo que sueles gastar.'}
        </p>
      </>
    )
  const see = () => {
    setFilters({ categoryIds: [l.categoryId], search: '', fine: undefined, period: { preset: 'custom', from: `${c.month}-01`, to: monthEndOf(c.month) } })
    navigate('movimientos')
    onLeave()
  }
  const putBudget = async () => {
    await setBudgets([{ id: l.categoryId, budget: l.suggestBudget }])
    toast(`Presupuesto de ${l.name}: ${money(l.suggestBudget!)} al mes`, 'ok', {
      label: 'Deshacer',
      run: () => void setBudgets([{ id: l.categoryId, budget: undefined }]),
    })
  }
  return (
    <>
      <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/12 text-accent-2">
        <Eye size={22} />
      </span>
      <Headline>
        {l.name}: {money(l.spent - l.reference)} más {l.type === 'budget' ? 'que su presupuesto' : 'que en un mes normal'}
      </Headline>
      <p className="mt-2 text-sm text-ink-muted">
        Fueron {money(l.spent)}
        {l.concept && <>, sobre todo en {l.concept}</>}. Si fue algo puntual, no hay nada que cambiar.
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        {l.suggestBudget != null && (
          <Button onClick={putBudget} disabled={budgeted}>
            {budgeted ? <Check size={15} /> : <Target size={15} />}
            {budgeted ? 'Presupuesto puesto' : `Ponerle un presupuesto de ${money(l.suggestBudget)}`}
          </Button>
        )}
        <Button onClick={see}>Ver sus movimientos</Button>
      </div>
    </>
  )
}

function GoalStep({ c, money, locale, onLeave }: { c: MonthClose; money: MoneyFn; locale: string; onLeave: () => void }) {
  const navigate = useUI((s) => s.navigate)
  if (!c.goals.length)
    return (
      <>
        <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent/12 text-accent-2">
          <Target size={22} />
        </span>
        <Headline>¿Para qué ahorras?</Headline>
        <p className="mt-2 text-sm text-ink-muted">Un viaje, un colchón, la entrada de una casa. Con una meta puesta, aquí verás cada mes cuánto te acercas.</p>
        <Button
          className="mt-5"
          onClick={() => {
            navigate('objetivos')
            onLeave()
          }}
        >
          Crear un objetivo
        </Button>
      </>
    )
  return (
    <ul className="space-y-6">
      {c.goals.map((g) => (
        <li key={g.id}>
          <div className="flex items-center gap-2">
            <CategoryIcon name={g.icon} size={16} className="shrink-0 text-ink-muted" />
            <span className="min-w-0 flex-1 truncate font-semibold">{g.name}</span>
            {g.added !== 0 && <span className={clsx('shrink-0 font-semibold', g.added > 0 && 'text-income')}>{money(g.added, { signed: true })}</span>}
          </div>
          <div className="mt-2 h-2.5 overflow-hidden rounded-full" style={{ background: withAlpha(g.color, 0.18) }}>
            <div className="h-full rounded-full" style={{ width: `${Math.min(100, g.ratio * 100)}%`, background: g.color }} />
          </div>
          <p className="mt-1.5 text-sm">
            {money(g.saved)} de {money(g.target)} ({fmtPercent(Math.min(g.ratio, 1), locale)})
          </p>
          <p className="text-sm text-ink-muted">{goalPhrase(g, money)}</p>
        </li>
      ))}
    </ul>
  )
}

/** Si llegas, y si no a tiempo, qué haría falta: un dato con el que decidir, no una regañina. */
function goalPhrase(g: CloseGoal, money: MoneyFn): string {
  if (g.status === 'done') return 'Conseguido.'
  if (g.status === 'new') return 'Acaba de empezar: en un par de meses se verá el ritmo.'
  if (!g.eta) return g.monthlyNeeded ? `Para llegar a tiempo harían falta ${money(g.monthlyNeeded)} al mes.` : 'Sin aportaciones en los últimos meses.'
  const when = fmtMonth(g.eta.slice(0, 7), true)
  if (g.status === 'behind' && g.monthlyNeeded)
    return `A este ritmo llegas en ${when}. Para la fecha que pusiste harían falta ${money(g.monthlyNeeded)} al mes.`
  return g.deadline ? `A este ritmo llegas en ${when}, a tiempo.` : `A este ritmo llegas en ${when}.`
}
