import clsx from 'clsx'
import { ChevronDown, KeyRound, Landmark, Plus, RefreshCw, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { bankEnabled, syncAccounts } from '../../bank/run'
import { manualSync, MIN_AUTO_HOURS, syncPhrase } from '../../bank/sync'
import { useBankSecret, useSettings } from '../../data/hooks'
import { assignAccount, deleteBankSecret, saveSettings, undoAssign } from '../../data/repo'
import { accountCurrency } from '../../model/accounts'
import type { Account } from '../../model/types'
import { useUI } from '../../store/ui'
import { Button, Card, Field, Money, Segmented } from '../../ui/components/primitives'
import { AccountEditor } from './AccountEditor'
import { AccountTile } from './AccountTile'
import { nextManual, useNow } from './bankTime'
import { Away } from './Away'
import { BankSetup } from './BankSetup'
import { ConnectBank } from './ConnectBank'
import { PanelGuide } from './PanelGuide'
import { useOverview } from './useOverview'

/** Cuentas: cuánto tienes y dónde. Cada una se personaliza con su lápiz; lo técnico del banco va plegado debajo. */
export function AccountsScreen() {
  const { accounts, byId, total, uncounted, loose } = useOverview()
  const { currency } = useSettings()
  const secret = useBankSecret()
  const toast = useUI((s) => s.toast)
  const setFilters = useUI((s) => s.setFilters)
  const navigate = useUI((s) => s.navigate)
  const now = useNow()
  const [setup, setSetup] = useState(false)
  const [connect, setConnect] = useState<{ renew?: { name: string; country: string } } | null>(null)
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [syncing, setSyncing] = useState(false)

  const banks = accounts.filter((a) => a.bank)
  const account = accounts.find((a) => a.id === editing)
  // Forzar a mano: una vez al día por cuenta. El botón general vale mientras quede alguna por forzar hoy.
  const manual = banks.filter((a) => !a.archived).map((a) => manualSync(a.bank!, now))
  const canForce = manual.some((m) => m.ok)
  const forceAgain = manual.reduce<number | undefined>((t, m) => (m.nextAt && (!t || m.nextAt < t) ? m.nextAt : t), undefined)
  const fresh = accounts.reduce((n, a) => n + byId.get(a.id)!.fresh, 0)

  const syncAll = async () => {
    setSyncing(true)
    const out = await syncAccounts({ manual: true })
    setSyncing(false)
    const failed = out.filter((o) => o.error)
    toast(
      failed.length ? `${failed.length} cuenta(s) con problemas: mira el aviso de cada una` : `Sincronizado: ${syncPhrase(out)}`,
      failed.length ? 'error' : 'ok',
    )
  }
  const showNew = () => {
    setFilters({ accountIds: [], origin: 'new', period: { preset: 'all' }, search: '', fine: undefined, categoryIds: [] })
    navigate('movimientos')
  }

  return (
    <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4">
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            {accounts.length ? (
              <>
                <div className="text-sm text-ink-muted">Tienes en total</div>
                {uncounted.length < accounts.length ? (
                  <Money value={total} className="text-3xl font-semibold tracking-tight" />
                ) : (
                  <div className="text-xl font-semibold">Aún no se sabe</div>
                )}
                {uncounted.length > 0 && (
                  <div className="mt-0.5 text-xs text-ink-muted">
                    Sin contar{' '}
                    {uncounted
                      .map((a) => `${a.name} (${byId.get(a.id)!.balance === null ? 'falta el saldo' : `en ${accountCurrency(a, currency)}`})`)
                      .join(', ')}
                  </div>
                )}
              </>
            ) : (
              <>
                <h2 className="font-display text-lg font-semibold">Tus cuentas, juntas</h2>
                <p className="mt-1 text-sm text-ink-muted">Añade el efectivo, la cuenta del banco, una hucha… y verás cuánto hay en cada una.</p>
              </>
            )}
          </div>
          <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:*:flex-auto max-sm:*:px-2.5">
            {bankEnabled && secret && banks.length > 0 && (
              <Button
                onClick={() => void syncAll()}
                disabled={syncing || !canForce}
                title={canForce || !forceAgain ? 'Trae ya lo nuevo de tus bancos (una vez al día)' : `Ya forzada hoy: otra vez ${nextManual(forceAgain, now)}`}
              >
                <RefreshCw size={15} className={clsx(syncing && 'animate-spin')} />{' '}
                {syncing ? 'Sincronizando…' : canForce || !forceAgain ? 'Sincronizar' : `Otra vez ${nextManual(forceAgain, now)}`}
              </Button>
            )}
            {bankEnabled && secret && (
              <Button onClick={() => setConnect({})}>
                <Landmark size={15} /> Conectar banco
              </Button>
            )}
            <Button variant={accounts.length ? 'subtle' : 'primary'} onClick={() => setEditing('new')}>
              <Plus size={15} /> {bankEnabled && secret ? 'Añadir a mano' : 'Añadir cuenta'}
            </Button>
          </div>
        </div>
        {accounts.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {accounts.map((a) => (
              <AccountTile key={a.id} account={a} summary={byId.get(a.id)!} now={now} onEdit={() => setEditing(a.id)} />
            ))}
          </div>
        )}
        {fresh > 0 && (
          <button onClick={showNew} className="mt-3 flex items-center gap-1.5 text-sm font-medium text-accent-2 hover:underline pointer-coarse:min-h-11">
            <Sparkles size={14} /> Ver lo último que ha llegado del banco
          </button>
        )}
        {loose > 0 && accounts.length > 0 && <Loose count={loose} accounts={accounts} />}
        {accounts.length > 0 && <Away />}
      </Card>

      {bankEnabled && <BankSettings connected={banks.length > 0} secret={secret} onSetup={() => setSetup(true)} />}
      {!bankEnabled && (
        <p className="px-1 text-sm text-ink-muted">
          La conexión con el banco funciona en la app de Windows. En el iPhone te llegan los movimientos con la copia cifrada (Ajustes → Restaurar copia).
        </p>
      )}

      {setup && <BankSetup open onClose={() => setSetup(false)} onReady={() => setSetup(false)} />}
      {connect && <ConnectBank open onClose={() => setConnect(null)} renew={connect.renew} />}
      {editing === 'new' && <AccountEditor onClose={() => setEditing(null)} />}
      {account && (
        <AccountEditor
          key={account.id}
          account={account}
          summary={byId.get(account.id)!}
          onClose={() => setEditing(null)}
          onRenew={() => {
            setEditing(null)
            setConnect({ renew: account.bank!.aspsp })
          }}
        />
      )}
    </div>
  )
}

/** Lo importado de un Excel llega sin cuenta: de una vez se pone en la suya. */
function Loose({ count, accounts }: { count: number; accounts: Account[] }) {
  const toast = useUI((s) => s.toast)
  const put = async (id: string) => {
    const receipt = await assignAccount(id)
    const n = receipt.ids.length
    toast(`${n === 1 ? '1 movimiento' : `${n.toLocaleString('es-ES')} movimientos`} en «${accounts.find((a) => a.id === id)?.name}»`, 'ok', {
      label: 'Deshacer',
      run: () => void undoAssign(receipt),
    })
  }
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-4 text-sm text-ink-muted">
      <span className="min-w-0 flex-1 basis-60">
        {count === 1 ? 'Hay 1 movimiento' : `Hay ${count.toLocaleString('es-ES')} movimientos`} sin cuenta (lo importado de un Excel llega así).
      </span>
      <select className="field w-full sm:w-56" value="" onChange={(e) => e.target.value && void put(e.target.value)} aria-label="Ponerlos en una cuenta">
        <option value="">Ponerlos todos en…</option>
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
    </div>
  )
}

/** Alta en Enable Banking y ajustes de la sincronización. Con todo en marcha va plegado: se toca una vez. */
function BankSettings({ connected, secret, onSetup }: { connected: boolean; secret: ReturnType<typeof useBankSecret>; onSetup: () => void }) {
  const settings = useSettings()
  const [open, setOpen] = useState(false)
  if (secret === null) return null
  const expanded = open || !connected
  return (
    <Card className="p-5">
      <button
        className="flex w-full items-center justify-between gap-3 text-left"
        onClick={() => setOpen(!open)}
        aria-expanded={expanded}
        disabled={!connected}
      >
        <span>
          <span className="block font-display text-lg font-semibold">Conexión con los bancos</span>
          <span className="text-sm text-ink-muted">Solo lectura, a través de Enable Banking. Lo que apuntas a mano nunca se toca.</span>
        </span>
        {connected && <ChevronDown size={18} className={clsx('shrink-0 text-ink-muted transition', expanded && 'rotate-180')} />}
      </button>
      {expanded && !secret && (
        <div className="mt-4 space-y-3 text-sm text-ink-muted">
          <p>Primero hay que darse de alta en Enable Banking y cargar aquí tu credencial. Te guiamos paso a paso.</p>
          <Button variant="primary" onClick={onSetup}>
            <KeyRound size={15} /> Configurar Enable Banking
          </Button>
        </div>
      )}
      {expanded && secret && !connected && (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-ink-muted">Aún no hay ningún banco conectado en Gastópolis.</p>
          <PanelGuide compact />
        </div>
      )}
      {expanded && secret && (
        <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
          <Field
            label="Sincronizar solo"
            group
            hint="Al abrir la app y cada cierto tiempo. Los bancos permiten 4 lecturas al día sin ti delante; además puedes forzarla a mano una vez al día."
          >
            <Segmented<string>
              value={String(Math.max(MIN_AUTO_HOURS, settings.bankSyncHours ?? 6))}
              onChange={(v) => void saveSettings({ bankSyncHours: Number(v) })}
              options={[
                { value: '6', label: 'Cada 6 h' },
                { value: '12', label: 'Cada 12 h' },
                { value: '24', label: 'Una vez al día' },
              ]}
            />
          </Field>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={onSetup}>
              <KeyRound size={14} /> Credencial de Enable Banking
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                if (confirm('¿Quitar la credencial de Enable Banking de este equipo? Las cuentas y sus movimientos se quedan.')) void deleteBankSecret()
              }}
            >
              Quitar
            </Button>
          </div>
        </div>
      )}
    </Card>
  )
}
