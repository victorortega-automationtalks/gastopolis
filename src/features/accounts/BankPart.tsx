import clsx from 'clsx'
import { Pencil, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { syncAccount } from '../../bank/run'
import { consentState, manualSync, syncPhrase } from '../../bank/sync'
import { useSettings } from '../../data/hooks'
import { updateBankLink } from '../../data/repo'
import { accountCurrency } from '../../model/accounts'
import { accountFacts } from '../../model/facts'
import { fmtDate } from '../../model/format'
import type { Account } from '../../model/types'
import { useUI } from '../../store/ui'
import { Facts } from '../../ui/Facts'
import { Button, Fold } from '../../ui/components/primitives'
import { ago, nextManual, useNow } from './bankTime'

/** La parte del banco: cuándo se sincronizó, hasta cuándo hay permiso, desde qué día trae y lo que dice de la cuenta. */
export function BankPart({ account: a, onRenew }: { account: Account; onRenew?: () => void }) {
  const now = useNow()
  const { currency, locale } = useSettings()
  const toast = useUI((s) => s.toast)
  const navigate = useUI((s) => s.navigate)
  const [busy, setBusy] = useState(false)
  const bank = a.bank!
  const consent = consentState(bank, now)
  const manual = manualSync(bank, now)
  const facts = accountFacts(bank, { locale, currency: accountCurrency(a, currency) })
  const sync = async () => {
    setBusy(true)
    const r = await syncAccount(a.id, { manual: true })
    setBusy(false)
    toast(r.error ?? `${a.name}: ${syncPhrase([r])}`, r.error ? 'error' : 'ok')
  }
  return (
    <div className="mt-5 space-y-2 border-t border-line pt-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-ink-muted">
          {bank.aspsp.name} · {bank.lastSyncAt ? `sincronizado ${ago(bank.lastSyncAt)}` : 'aún sin sincronizar'}
        </span>
        {consent.state !== 'expired' && (
          <Button
            type="button"
            size="sm"
            onClick={() => void sync()}
            disabled={busy || !manual.ok}
            title={manual.nextAt ? `Ya forzada hoy: otra vez ${nextManual(manual.nextAt, now)}` : 'Una vez al día'}
          >
            <RefreshCw size={14} className={clsx(busy && 'animate-spin')} /> Sincronizar
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={consent.state === 'ok' ? 'text-ink-muted' : consent.state === 'expiring' ? 'text-warn' : 'text-danger'}>
          {consent.state === 'expired' ? 'El permiso del banco ha caducado' : `Permiso hasta el ${fmtDate(bank.validUntil.slice(0, 10))}`}
        </span>
        {consent.state !== 'ok' && (
          <Button type="button" size="sm" variant="primary" onClick={onRenew ?? (() => navigate('cuentas'))}>
            Renovar permiso
          </Button>
        )}
      </div>
      <SyncFrom account={a} />
      {bank.lastError && <p className="text-danger">{bank.lastError}</p>}
      {facts.length > 0 && (
        <Fold title="Lo que dice el banco de esta cuenta">
          <Facts facts={facts} />
        </Fold>
      )}
    </div>
  )
}

/** «Trae desde»: lo anterior ya lo tienes (p. ej. importado del Excel). Adelantarla vuelve a pedir desde esa fecha. */
function SyncFrom({ account: a }: { account: Account }) {
  const toast = useUI((s) => s.toast)
  const [editing, setEditing] = useState(false)
  const bank = a.bank!
  const [value, setValue] = useState(bank.syncFrom ?? '')
  const save = async (next: string) => {
    setEditing(false)
    const from = next || undefined
    if (from === bank.syncFrom) return
    // Si la fecha se adelanta (o se quita), hay que volver a pedir desde ella; lo ya traído no se duplica.
    const earlier = !from || (bank.syncFrom !== undefined && from < bank.syncFrom)
    await updateBankLink(a.id, { syncFrom: from, ...(earlier ? { syncedThrough: undefined } : {}) })
    toast(from ? `${a.name}: se traerá desde el ${fmtDate(from)}` : `${a.name}: se traerá todo lo que dé el banco`)
  }
  if (editing)
    return (
      <span className="flex flex-wrap items-center gap-1.5">
        <input type="date" className="field h-8 w-auto py-0" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Traer desde" />
        <Button type="button" size="sm" variant="primary" onClick={() => void save(value)}>
          Guardar
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => void save('')}>
          Todo
        </Button>
      </span>
    )
  return (
    <button
      type="button"
      className="group flex items-center gap-1.5 text-ink-muted hover:text-ink"
      onClick={() => {
        setValue(bank.syncFrom ?? '')
        setEditing(true)
      }}
      title="Lo anterior a esta fecha no se pide al banco (ya lo tienes importado o apuntado)"
    >
      {bank.syncFrom ? `Trae desde el ${fmtDate(bank.syncFrom)}` : 'Trae todo lo que dé el banco'}
      <Pencil size={13} />
    </button>
  )
}
