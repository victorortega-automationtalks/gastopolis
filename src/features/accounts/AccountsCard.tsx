import { useState } from 'react'
import { useUI } from '../../store/ui'
import { Card, Money } from '../../ui/components/primitives'
import { AccountEditor } from './AccountEditor'
import { AccountTile } from './AccountTile'
import { useNow } from './bankTime'
import { useOverview } from './useOverview'

/** «Tus cuentas» en el Inicio: cuánto tienes y dónde. Se personalizan desde aquí mismo. */
export function AccountsCard() {
  const { accounts, byId, total, uncounted } = useOverview()
  const navigate = useUI((s) => s.navigate)
  const now = useNow()
  const [editing, setEditing] = useState<string | null>(null)
  const account = accounts.find((a) => a.id === editing)
  return (
    <Card className="h-full p-5">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium text-ink-muted">
          Tus cuentas
          {uncounted.length < accounts.length && (
            <>
              {' '}
              · <Money value={total} className="font-semibold text-ink" />
            </>
          )}
        </h2>
        <button onClick={() => navigate('cuentas')} className="text-xs font-medium text-accent-2 hover:underline">
          Ver todo
        </button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {accounts.map((a) => (
          <AccountTile key={a.id} account={a} summary={byId.get(a.id)!} now={now} onEdit={() => setEditing(a.id)} />
        ))}
      </div>
      {account && <AccountEditor key={account.id} account={account} summary={byId.get(account.id)!} onClose={() => setEditing(null)} />}
    </Card>
  )
}
