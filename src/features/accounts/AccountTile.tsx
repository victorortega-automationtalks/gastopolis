import clsx from 'clsx'
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, Pencil } from 'lucide-react'
import type { CSSProperties } from 'react'
import { consentState } from '../../bank/sync'
import { useSettings } from '../../data/hooks'
import { withAlpha } from '../../lib/color'
import { accountCurrency, accountIcon, accountLine, type AccountSummary } from '../../model/accounts'
import { fmtMoney } from '../../model/format'
import { KINDS, type Account } from '../../model/types'
import { useUI } from '../../store/ui'
import { CategoryIcon } from '../../ui/icons'

export function AccountIcon({ account: a, className, size = 18 }: { account: Pick<Account, 'icon' | 'kind' | 'color'>; className?: string; size?: number }) {
  return (
    <span
      className={clsx('chip-ink flex shrink-0 items-center justify-center rounded-xl', className)}
      style={{ '--c': a.color, background: withAlpha(a.color, 0.16) } as CSSProperties}
    >
      <CategoryIcon name={accountIcon(a)} size={size} />
    </span>
  )
}

/** Una cuenta: cuánto hay y cómo va el mes. Pulsarla enseña sus movimientos; el lápiz la personaliza. */
export function AccountTile({ account: a, summary: s, now, onEdit }: { account: Account; summary: AccountSummary; now: number; onEdit: () => void }) {
  const { currency, locale } = useSettings()
  const setFilters = useUI((st) => st.setFilters)
  const navigate = useUI((st) => st.navigate)
  const money = (v: number) => fmtMoney(v, { currency: accountCurrency(a, currency), locale })
  const consent = a.bank && consentState(a.bank, now)
  const problem =
    consent?.state === 'expired'
      ? 'Permiso caducado: renuévalo'
      : consent?.state === 'expiring'
        ? `El permiso caduca en ${consent.daysLeft} ${consent.daysLeft === 1 ? 'día' : 'días'}`
        : a.bank?.lastError
  const open = () => {
    // Si este mes no se ha movido (lo normal en una de ahorro), todo lo suyo: una lista vacía no dice nada.
    const quiet = !s.in && !s.out
    setFilters({ accountIds: [a.id], kinds: KINDS, origin: 'all', search: '', fine: undefined, categoryIds: [], ...(quiet && { period: { preset: 'all' } }) })
    navigate('movimientos')
  }
  return (
    <div className="relative min-w-0 rounded-xl border border-line bg-surface transition hover:border-line-strong">
      <button onClick={open} className="flex h-full w-full flex-col items-start gap-2 rounded-xl p-3 text-left" title={`Ver los movimientos de ${a.name}`}>
        <span className="flex w-full min-w-0 items-center gap-2.5 pr-9 pointer-coarse:pr-11">
          <AccountIcon account={a} className="h-9 w-9" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold">{a.name}</span>
            <span className="block truncate text-xs text-ink-muted">{accountLine(a, locale)}</span>
          </span>
        </span>
        {s.balance !== null ? (
          <span className={clsx('num text-xl font-semibold tracking-tight', s.balance < 0 && 'text-expense')}>{money(s.balance)}</span>
        ) : (
          <span className="flex min-h-7 items-center text-sm text-ink-muted">{a.bank ? 'Saldo aún sin traer' : 'Pon cuánto hay con el lápiz'}</span>
        )}
        <span className="num flex flex-wrap gap-x-3 text-xs text-ink-muted" title="Lo que ha entrado y salido este mes, con traspasos">
          <span className="flex items-center gap-0.5">
            <ArrowDownLeft size={13} className="text-income" /> {money(s.in)}
          </span>
          <span className="flex items-center gap-0.5">
            <ArrowUpRight size={13} className="text-expense" /> {money(s.out)}
          </span>
        </span>
        {problem && (
          <span className="flex items-start gap-1 text-xs text-warn">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" /> <span className="line-clamp-2">{problem}</span>
          </span>
        )}
      </button>
      <button
        onClick={onEdit}
        className="absolute top-2 right-2 flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-2 hover:text-ink"
        aria-label={`Ajustes de ${a.name}`}
        title="Ajustes de la cuenta"
      >
        <Pencil size={15} />
      </button>
    </div>
  )
}
