import { Pencil, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useRawMovements, useSettings } from '../../data/hooks'
import { accountCurrency, accountLine } from '../../model/accounts'
import { fmtDate, fmtMoney } from '../../model/format'
import { today } from '../../model/period'
import { forecast, forecastPhrase } from '../../model/yield'
import { useUI } from '../../store/ui'
import { Button, Card, Fold, Money } from '../../ui/components/primitives'
import { AccountEditor } from './AccountEditor'
import { AccountIcon } from './AccountTile'
import { useOverview } from './useOverview'

/** Encima de los movimientos de una sola cuenta: cuánto hay, apuntar en ella (si no es de un banco) y sus ajustes. */
export function AccountBar() {
  const only = useUI((s) => (s.filters.accountIds?.length === 1 ? s.filters.accountIds[0] : undefined))
  const editMovement = useUI((s) => s.editMovement)
  const { accounts, byId } = useOverview()
  const { movements } = useRawMovements()
  const { currency: mine, locale } = useSettings()
  const [editing, setEditing] = useState(false)
  const account = accounts.find((a) => a.id === only)
  const now = today()
  const coming = useMemo(() => {
    if (!account || account.bank || (!account.interest && !account.fee)) return undefined
    return forecastPhrase(forecast(account, movements, now), (v) => fmtMoney(v, { currency: mine, locale }))
  }, [account, movements, now, mine, locale])
  if (!account) return null
  const currency = accountCurrency(account, mine)
  const { balance } = byId.get(account.id)!
  const pending = account.bank?.pending ?? []
  return (
    <Card className="px-4 py-3.5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <AccountIcon account={account} className="h-10 w-10" size={20} />
        <div className="min-w-0 flex-1">
          <div className="truncate font-semibold">{account.name}</div>
          <div className="truncate text-xs text-ink-muted">{accountLine(account, locale)}</div>
        </div>
        {balance === null ? (
          <button onClick={() => setEditing(true)} className="text-sm font-medium text-accent-2 hover:underline">
            {account.bank ? 'Saldo aún sin traer' : 'Di cuánto hay'}
          </button>
        ) : (
          <Money value={balance} currency={currency} className="text-xl font-semibold tracking-tight" />
        )}
        <div className="flex gap-2 max-sm:w-full">
          {!account.bank && (
            <Button className="max-sm:flex-1" onClick={() => editMovement('', { accountId: account.id })}>
              <Plus size={15} /> Apuntar
            </Button>
          )}
          <Button className="max-sm:flex-1" onClick={() => setEditing(true)}>
            <Pencil size={14} /> Ajustes
          </Button>
        </div>
      </div>
      {coming && <p className="mt-2 text-xs text-ink-muted">{coming}</p>}
      {pending.length > 0 && (
        <Fold
          className="mt-2"
          title={
            <span>
              {pending.length === 1 ? '1 pendiente' : `${pending.length} pendientes`} de asentar ·{' '}
              <Money value={pending.reduce((a, p) => a + p.amount, 0)} currency={currency} />
            </span>
          }
        >
          <ul className="divide-y divide-line text-sm">
            {pending.map((p, i) => (
              <li key={i} className="flex items-center gap-3 py-2">
                <span className="num w-20 shrink-0 text-xs text-ink-muted">{fmtDate(p.date)}</span>
                <span className="min-w-0 flex-1 truncate">{p.concept}</span>
                <Money value={p.amount} currency={currency} className="shrink-0" />
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-ink-muted">El banco aún puede cambiarlos: contarán cuando los dé por hechos.</p>
        </Fold>
      )}
      {editing && <AccountEditor key={account.id} account={account} summary={byId.get(account.id)!} onClose={() => setEditing(false)} />}
    </Card>
  )
}
