import clsx from 'clsx'
import { ArrowLeft, ArrowRight, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { syncAccount } from '../../bank/run'
import { consentState, manualSync } from '../../bank/sync'
import { useAccounts } from '../../data/hooks'
import { createAccount, deleteAccount, moveAccount, setAccountBalance, updateAccount, updateBankLink } from '../../data/repo'
import { parseAmount } from '../../import/values'
import { CATEGORY_PALETTE } from '../../lib/color'
import { ACCOUNT_ICONS, accountIcon, type AccountSummary } from '../../model/accounts'
import { fmtDate } from '../../model/format'
import type { Account, AccountKind } from '../../model/types'
import { useUI } from '../../store/ui'
import { Button, Field, Modal, Segmented } from '../../ui/components/primitives'
import { CategoryIcon } from '../../ui/icons'
import { AccountIcon } from './AccountTile'
import { ago, nextManual, useNow } from './bankTime'

const FORM_ID = 'account-form'
const asText = (n: number | null | undefined) => (n == null ? '' : String(n).replace('.', ','))

/**
 * Todo lo de una cuenta en un sitio: cómo se llama y se ve, cuánto hay y, si es de un banco, su sincronización. Sin
 * `account`, la crea.
 */
export function AccountEditor({
  account: a,
  summary,
  onClose,
  onRenew,
}: {
  account?: Account
  summary?: AccountSummary
  onClose: () => void
  onRenew?: () => void
}) {
  const accounts = useAccounts()
  const toast = useUI((s) => s.toast)
  const [name, setName] = useState(a?.name ?? '')
  const [kind, setKind] = useState<AccountKind>(a?.kind ?? 'cash')
  const [icon, setIcon] = useState(a?.icon)
  const [color, setColor] = useState(a?.color ?? CATEGORY_PALETTE[accounts.length % CATEGORY_PALETTE.length])
  const [initialBalance] = useState(() => asText(a ? summary?.balance : null))
  const [balance, setBalance] = useState(initialBalance)
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  const dirty = a ? name !== a.name || icon !== a.icon || color !== a.color || balance !== initialBalance : !!name.trim() || !!balance
  const shown = { icon, kind, color }
  const index = accounts.findIndex((x) => x.id === a?.id)

  const save = async () => {
    const n = name.trim()
    if (!n) return setError('Ponle un nombre')
    const amount = balance.trim() ? parseAmount(balance) : undefined
    if (amount === null) return setError('Ese importe no se entiende')
    if (a) {
      await updateAccount(a.id, { name: n, icon, color })
      if (!a.bank && balance !== initialBalance) await setAccountBalance(a.id, amount)
    } else await createAccount({ name: n, kind, icon, color, opening: amount })
    toast(a ? `«${n}» guardada` : `Cuenta «${n}» creada`)
    onClose()
  }

  if (a && removing) return <RemoveAccount account={a} onBack={() => setRemoving(false)} onDone={onClose} />

  return (
    <Modal
      open
      onClose={onClose}
      dirty={dirty}
      title={a ? 'Personalizar cuenta' : 'Nueva cuenta'}
      footer={
        <>
          {a && (
            <Button variant="danger" className="mr-auto" onClick={() => setRemoving(true)}>
              <Trash2 size={15} /> Quitar
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" type="submit" form={FORM_ID}>
            {a ? 'Guardar' : 'Crear'}
          </Button>
        </>
      }
    >
      <form
        id={FORM_ID}
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="flex items-end gap-3">
          <AccountIcon account={shown} className="mb-0.5 h-11 w-11" size={22} />
          <div className="min-w-0 flex-1">
            <Field label="Nombre">
              <input
                className="field"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={kind === 'cash' ? 'Cartera' : 'Cuenta común'}
                autoFocus={!a}
                maxLength={40}
              />
            </Field>
          </div>
        </div>

        {!a && (
          <Field label="Tipo" group>
            <Segmented<AccountKind>
              value={kind}
              onChange={setKind}
              options={[
                { value: 'cash', label: 'Efectivo' },
                { value: 'other', label: 'Otra cuenta' },
              ]}
            />
          </Field>
        )}

        <Field label="Color" group>
          <div className="flex flex-wrap items-center gap-2">
            {CATEGORY_PALETTE.map((c, i) => (
              <button
                type="button"
                key={c}
                onClick={() => setColor(c)}
                className={clsx(
                  'h-8 w-8 rounded-full transition pointer-coarse:h-11 pointer-coarse:w-11',
                  c === color && 'ring-2 ring-ink ring-offset-2 ring-offset-surface-solid',
                )}
                style={{ background: c }}
                aria-label={`Color ${i + 1}`}
                aria-pressed={c === color}
              />
            ))}
            <input
              type="color"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="h-8 w-10 cursor-pointer rounded bg-transparent"
              aria-label="Otro color"
              title="Otro color"
            />
          </div>
        </Field>

        <Field label="Icono" group>
          <div className="grid grid-cols-8 gap-1">
            {ACCOUNT_ICONS.map((n) => (
              <button
                type="button"
                key={n}
                onClick={() => setIcon(n)}
                className={clsx(
                  'flex h-9 items-center justify-center rounded-lg pointer-coarse:min-w-0',
                  n === accountIcon(shown) ? 'bg-accent/20 ring-1 ring-accent/50' : 'text-ink-muted hover:bg-surface-2 hover:text-ink',
                )}
                aria-label={`Icono ${n}`}
                aria-pressed={n === accountIcon(shown)}
              >
                <CategoryIcon name={n} size={18} />
              </button>
            ))}
          </div>
        </Field>

        {!a?.bank && (
          <Field label="Cuánto hay ahora" hint="Opcional. Desde aquí, el saldo cambia solo con lo que apuntes en esta cuenta.">
            <input className="field num" inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} placeholder="120,00" />
          </Field>
        )}

        {a && accounts.length > 1 && (
          <Field label="Orden" group>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" disabled={index <= 0} onClick={() => void moveAccount(a.id, -1)}>
                <ArrowLeft size={14} /> Antes
              </Button>
              <Button type="button" size="sm" disabled={index >= accounts.length - 1} onClick={() => void moveAccount(a.id, 1)}>
                Después <ArrowRight size={14} />
              </Button>
              <span className="text-xs text-ink-muted">
                {index + 1} de {accounts.length}
              </span>
            </div>
          </Field>
        )}

        {error && <p className="text-sm text-danger">{error}</p>}
      </form>
      {a?.bank && <BankPart account={a} onRenew={onRenew} />}
    </Modal>
  )
}

/** La parte del banco: cuándo se sincronizó, hasta cuándo hay permiso y desde qué día trae. */
function BankPart({ account: a, onRenew }: { account: Account; onRenew?: () => void }) {
  const now = useNow()
  const toast = useUI((s) => s.toast)
  const navigate = useUI((s) => s.navigate)
  const [busy, setBusy] = useState(false)
  const bank = a.bank!
  const consent = consentState(bank, now)
  const manual = manualSync(bank, now)
  const sync = async () => {
    setBusy(true)
    const r = await syncAccount(a.id, { manual: true })
    setBusy(false)
    toast(r.error ?? `${a.name}: ${r.added} movimientos nuevos`, r.error ? 'error' : 'ok')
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

function RemoveAccount({ account: a, onBack, onDone }: { account: Account; onBack: () => void; onDone: () => void }) {
  const toast = useUI((s) => s.toast)
  const remove = async (withMovements: boolean) => {
    await deleteAccount(a.id, withMovements)
    toast(withMovements ? `${a.name} y sus movimientos borrados` : `${a.name} quitada; sus movimientos se quedan sin cuenta`)
    onDone()
  }
  return (
    <Modal
      open
      onClose={onBack}
      title={`Quitar ${a.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={() => void remove(false)}>
            Quitar y dejar sus movimientos
          </Button>
          <Button variant="danger" onClick={() => void remove(true)}>
            Borrar también sus movimientos
          </Button>
        </>
      }
    >
      <p className="text-sm text-ink-muted">
        {a.bank
          ? 'Dejará de sincronizarse. Puedes conservar lo ya traído (queda sin cuenta) o borrarlo todo.'
          : 'Puedes conservar sus movimientos (quedan sin cuenta) o borrarlos.'}
      </p>
    </Modal>
  )
}
