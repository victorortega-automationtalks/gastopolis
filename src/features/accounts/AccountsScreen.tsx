import clsx from 'clsx'
import { AlertTriangle, Banknote, KeyRound, Landmark, Plus, RefreshCw, Gamepad2, Pencil, Trash2, Wallet, Wand2, type LucideIcon } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { bankEnabled, syncAccounts, syncAccount } from '../../bank/run'
import { consentState, manualSync, MIN_AUTO_HOURS } from '../../bank/sync'
import { useAccounts, useBankSecret, useRawMovements, useSettings } from '../../data/hooks'
import { createAccount, deleteAccount, deleteBankSecret, saveSettings, updateAccount, updateBankLink } from '../../data/repo'
import { fmtDate } from '../../model/format'
import type { Account, AccountKind } from '../../model/types'
import { useUI } from '../../store/ui'
import { Button, Card, Field, Modal, Money, Segmented } from '../../ui/components/primitives'
import { AutoAssign } from './AutoAssign'
import { BankSetup } from './BankSetup'
import { ConnectBank } from './ConnectBank'
import { PanelGuide } from './PanelGuide'

const KIND_ICON: Record<AccountKind, LucideIcon> = { cash: Banknote, bank: Landmark, other: Wallet }
const KIND_LABEL: Record<AccountKind, string> = { cash: 'Efectivo', bank: 'Banco', other: 'Otra' }

const ago = (ms: number) => {
  const min = Math.round((Date.now() - ms) / 60_000)
  if (min < 1) return 'ahora mismo'
  if (min < 60) return `hace ${min} min`
  const h = Math.round(min / 60)
  return h < 48 ? `hace ${h} h` : `hace ${Math.round(h / 24)} días`
}

const hour = (ms: number) => new Date(ms).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })

/** Cuándo se puede volver a sincronizar a mano: «mañana a las 10:30» u «hoy a las 22:00». */
const nextManual = (ms: number, now: number) => `${new Date(ms).toDateString() === new Date(now).toDateString() ? 'hoy' : 'mañana'} a las ${hour(ms)}`

/** La hora, al minuto: para que los botones de sincronizar se reactiven solos. */
function useNow(): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  return now
}

export function AccountsScreen() {
  const accounts = useAccounts()
  const { movements } = useRawMovements()
  const secret = useBankSecret()
  const settings = useSettings()
  const toast = useUI((s) => s.toast)
  const navigate = useUI((s) => s.navigate)
  const [setup, setSetup] = useState(false)
  const [connect, setConnect] = useState<{ renew?: { name: string; country: string } } | null>(null)
  const [adding, setAdding] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [autoAssign, setAutoAssign] = useState(false)
  const now = useNow()

  const stats = useMemo(() => {
    const m = new Map<string, { n: number; net: number; fresh: number; latest: number }>()
    for (const mv of movements) {
      if (!mv.accountId) continue
      const s = m.get(mv.accountId) ?? { n: 0, net: 0, fresh: 0, latest: 0 }
      s.n++
      s.net += mv.amount
      if (mv.source === 'bank' && mv.createdAt > s.latest) s.latest = mv.createdAt
      m.set(mv.accountId, s)
    }
    // Lo que trajo la última sincronización de cada cuenta (llegó en el mismo minuto que lo más reciente).
    for (const mv of movements) {
      const s = mv.accountId ? m.get(mv.accountId) : undefined
      if (s && mv.source === 'bank' && s.latest - mv.createdAt < 120_000) s.fresh++
    }
    return m
  }, [movements])
  const fromBank = useMemo(() => movements.some((m) => m.source === 'bank'), [movements])
  const unassigned = movements.length - [...stats.values()].reduce((n, s) => n + s.n, 0)
  const banks = accounts.filter((a) => a.bank)
  const others = accounts.filter((a) => !a.bank)
  // Forzar a mano: una vez al día por cuenta. El botón general vale mientras quede alguna por forzar hoy.
  const manual = banks.filter((a) => !a.archived).map((a) => manualSync(a.bank!, now))
  const canForce = manual.some((m) => m.ok)
  const forceAgain = manual.reduce<number | undefined>((t, m) => (m.nextAt && (!t || m.nextAt < t) ? m.nextAt : t), undefined)

  const syncAll = async () => {
    setSyncing(true)
    const out = await syncAccounts({ manual: true })
    setSyncing(false)
    const added = out.reduce((n, o) => n + o.added, 0)
    const failed = out.filter((o) => o.error)
    toast(
      failed.length ? `${failed.length} cuenta(s) con problemas: mira el aviso de cada una` : `Sincronizado: ${added} movimientos nuevos`,
      failed.length ? 'error' : 'ok',
    )
  }

  return (
    <div className="mx-auto grid max-w-4xl gap-4">
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold">Bancos</h2>
            <p className="mt-1 text-sm text-ink-muted">
              {bankEnabled
                ? 'Tus movimientos llegan solos, en modo solo lectura, a través de Enable Banking. Lo que apuntas a mano y el efectivo van aparte y nunca se tocan.'
                : 'La conexión con el banco funciona en la app de Windows. En el iPhone te llegan los movimientos con la copia cifrada (Ajustes → Restaurar copia).'}
            </p>
          </div>
          {bankEnabled && (
            <div className="flex flex-wrap gap-2">
              {secret && banks.length > 0 && (
                <Button
                  onClick={() => void syncAll()}
                  disabled={syncing || !canForce}
                  title={
                    canForce
                      ? 'Trae ya lo nuevo de tus bancos (una vez al día)'
                      : forceAgain
                        ? `Ya forzada hoy: otra vez ${nextManual(forceAgain, now)}`
                        : undefined
                  }
                >
                  <RefreshCw size={15} className={clsx(syncing && 'animate-spin')} />{' '}
                  {syncing
                    ? 'Sincronizando…'
                    : canForce
                      ? 'Forzar sincronización'
                      : forceAgain
                        ? `Otra vez ${nextManual(forceAgain, now)}`
                        : 'Forzar sincronización'}
                </Button>
              )}
              {secret ? (
                <Button variant="primary" onClick={() => setConnect({})}>
                  <Plus size={15} /> Conectar un banco
                </Button>
              ) : (
                <Button variant="primary" onClick={() => setSetup(true)}>
                  <KeyRound size={15} /> Configurar Enable Banking
                </Button>
              )}
            </div>
          )}
        </div>

        {bankEnabled && secret === undefined && (
          <div className="mt-4 rounded-xl border border-line bg-surface p-4 text-sm text-ink-muted">
            Primero hay que darse de alta en Enable Banking y cargar aquí tu credencial. Te guiamos paso a paso:{' '}
            <button className="font-medium text-accent-2 hover:underline" onClick={() => setSetup(true)}>
              abrir el tutorial
            </button>
            .
          </div>
        )}

        {bankEnabled && secret && !banks.length && (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-ink-muted">Aún no hay ningún banco conectado en Gastópolis.</p>
            <PanelGuide compact />
          </div>
        )}

        {banks.length > 0 && (
          <div className="mt-4 grid gap-2">
            {banks.map((a) => (
              <BankRow key={a.id} account={a} now={now} stats={stats.get(a.id)} onRenew={() => setConnect({ renew: a.bank!.aspsp })} />
            ))}
          </div>
        )}

        {fromBank && (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => setAutoAssign(true)} className="h-auto min-h-9 py-2 text-left">
              <Wand2 size={15} /> Asignar automáticamente las categorías a registros del banco
            </Button>
            <Button variant="ghost" onClick={() => navigate('clasificar')}>
              <Gamepad2 size={15} /> Clasificar jugando
            </Button>
          </div>
        )}

        {bankEnabled && secret && (
          <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-line pt-4">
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
              <Button size="sm" variant="ghost" onClick={() => setSetup(true)}>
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

      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold">Efectivo y otras cuentas</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Para lo que apuntas a mano: la cartera, una hucha, una cuenta sin conectar… Al apuntar un movimiento eliges en cuál.
            </p>
          </div>
          <Button onClick={() => setAdding(true)}>
            <Plus size={15} /> Añadir cuenta
          </Button>
        </div>
        <div className="mt-4 grid gap-2">
          {others.map((a) => (
            <AccountRow key={a.id} account={a} stats={stats.get(a.id)} />
          ))}
          {!others.length && <p className="text-sm text-ink-faint">Aún no hay ninguna. Por ejemplo: «Cartera» (efectivo).</p>}
          {unassigned > 0 && (
            <p className="text-xs text-ink-faint">
              {unassigned.toLocaleString('es-ES')} movimientos sin cuenta (los importados y apuntados antes de existir las cuentas).
            </p>
          )}
        </div>
      </Card>

      {setup && <BankSetup open onClose={() => setSetup(false)} onReady={() => setSetup(false)} />}
      {connect && <ConnectBank open onClose={() => setConnect(null)} renew={connect.renew} />}
      {adding && <AddAccount onClose={() => setAdding(false)} />}
      {autoAssign && <AutoAssign onClose={() => setAutoAssign(false)} />}
    </div>
  )
}

function BankRow({
  account: a,
  now,
  stats,
  onRenew,
}: {
  account: Account
  now: number
  stats?: { n: number; fresh: number; latest: number }
  onRenew: () => void
}) {
  const navigate = useUI((s) => s.navigate)
  const setFilters = useUI((s) => s.setFilters)
  const showNew = () => {
    setFilters({ accountIds: [a.id], origin: 'new', period: { preset: 'all' }, search: '', categoryIds: [] })
    navigate('movimientos')
  }
  const toast = useUI((s) => s.toast)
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
    <div className="rounded-xl border border-line bg-surface px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <Landmark size={18} className="shrink-0" style={{ color: a.color }} />
        <div className="min-w-0 flex-1">
          <AccountName account={a} />
          <div className="num text-xs text-ink-faint">
            {bank.aspsp.name}
            {bank.ibanMasked && ` · ${bank.ibanMasked}`} · {stats?.n ?? 0} movimientos
          </div>
        </div>
        {bank.balance && (
          <div className="text-right">
            <Money value={bank.balance.amount} className="font-semibold" />
            <div className="text-[11px] text-ink-faint">saldo en el banco</div>
          </div>
        )}
        {/* En el móvil, en su propia línea y con «Quitar» en la otra punta: lejos de «Sincronizar», que es lo que se pulsa. */}
        <div className="order-last flex w-full items-center gap-2 sm:order-none sm:w-auto">
          {consent.state !== 'expired' && (
            <Button
              size="sm"
              onClick={() => void sync()}
              disabled={busy || !manual.ok}
              aria-label={`Sincronizar ${a.name}`}
              title={
                manual.ok ? 'Sincronizar ahora (una vez al día)' : manual.nextAt ? `Ya forzada hoy: otra vez ${nextManual(manual.nextAt, now)}` : undefined
              }
            >
              <RefreshCw size={14} className={clsx(busy && 'animate-spin')} />
              <span className="sm:hidden">Sincronizar</span>
            </Button>
          )}
          {consent.state !== 'ok' && (
            <Button size="sm" variant="primary" onClick={onRenew}>
              Renovar permiso
            </Button>
          )}
          <span className="ml-auto sm:ml-3">
            <DeleteAccount account={a} />
          </span>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <span className="text-ink-muted">{bank.lastSyncAt ? `Sincronizado ${ago(bank.lastSyncAt)}` : 'Aún sin sincronizar'}</span>
        {stats && stats.fresh > 0 && (
          <button className="text-left font-medium text-accent-2 hover:underline" onClick={showNew}>
            Última llegada: {stats.fresh} {stats.fresh === 1 ? 'movimiento' : 'movimientos'} ({ago(stats.latest)}) · ver
          </button>
        )}
        <SyncFrom account={a} />
        <span className={clsx(consent.state === 'ok' ? 'text-ink-muted' : consent.state === 'expiring' ? 'text-warn' : 'text-danger')}>
          {consent.state === 'expired'
            ? 'El permiso del banco ha caducado'
            : `Permiso hasta el ${fmtDate(bank.validUntil.slice(0, 10))}${consent.state === 'expiring' ? ` (quedan ${consent.daysLeft} días)` : ''}`}
        </span>
        {bank.lastError && (
          <span className="flex items-center gap-1 text-danger">
            <AlertTriangle size={12} /> {bank.lastError}
          </span>
        )}
      </div>
    </div>
  )
}

/** Nombre de una cuenta, con un lápiz para renombrarla: Intro guarda, Esc cancela. */
function AccountName({ account: a }: { account: Account }) {
  const toast = useUI((s) => s.toast)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(a.name)
  const save = async () => {
    const next = name.trim()
    setEditing(false)
    if (!next || next === a.name) return setName(a.name)
    await updateAccount(a.id, { name: next })
    toast(`Cuenta renombrada: «${next}»`)
  }
  if (editing)
    return (
      <input
        autoFocus
        className="field h-8 max-w-72 py-0 font-medium"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            setName(a.name)
            setEditing(false)
          }
        }}
        aria-label="Nombre de la cuenta"
      />
    )
  return (
    <button
      className="group flex max-w-full items-center gap-1.5 rounded-md text-left font-medium text-ink"
      onClick={() => {
        setName(a.name)
        setEditing(true)
      }}
      title="Renombrar"
      aria-label={`Renombrar ${a.name}`}
    >
      <span className="truncate">{a.name}</span>
      <Pencil size={13} className="shrink-0 text-ink-faint transition group-hover:text-ink" />
    </button>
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
      <span className="flex items-center gap-1.5">
        <input type="date" className="field h-7 w-auto py-0 text-xs" value={value} onChange={(e) => setValue(e.target.value)} aria-label="Traer desde" />
        <Button size="sm" className="h-7" variant="primary" onClick={() => void save(value)}>
          Guardar
        </Button>
        <Button size="sm" className="h-7" variant="ghost" onClick={() => void save('')}>
          Todo
        </Button>
      </span>
    )
  return (
    <button
      className="group flex items-center gap-1 text-ink-muted hover:text-ink"
      onClick={() => {
        setValue(bank.syncFrom ?? '')
        setEditing(true)
      }}
      title="Lo anterior a esta fecha no se pide al banco (ya lo tienes importado o apuntado)"
    >
      {bank.syncFrom ? `Trae desde el ${fmtDate(bank.syncFrom)}` : 'Trae todo lo que dé el banco'}
      <Pencil size={11} className="text-ink-faint group-hover:text-ink" />
    </button>
  )
}

function AccountRow({ account: a, stats }: { account: Account; stats?: { n: number; net: number } }) {
  const Icon = KIND_ICON[a.kind]
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3">
      <Icon size={18} className="shrink-0" style={{ color: a.color }} />
      <div className="min-w-32 flex-1">
        <AccountName account={a} />
      </div>
      <span className="text-xs text-ink-faint">
        {KIND_LABEL[a.kind]} · {stats?.n ?? 0} movimientos
      </span>
      <Money value={stats?.net ?? 0} kind="auto" signed className="text-sm" />
      <DeleteAccount account={a} />
    </div>
  )
}

function DeleteAccount({ account: a }: { account: Account }) {
  const [open, setOpen] = useState(false)
  const toast = useUI((s) => s.toast)
  const remove = async (withMovements: boolean) => {
    await deleteAccount(a.id, withMovements)
    setOpen(false)
    toast(withMovements ? `${a.name} y sus movimientos borrados` : `${a.name} quitada; sus movimientos se quedan sin cuenta`)
  }
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)} aria-label={`Quitar ${a.name}`}>
        <Trash2 size={14} />
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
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
    </>
  )
}

function AddAccount({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('Cartera')
  const [kind, setKind] = useState<AccountKind>('cash')
  const toast = useUI((s) => s.toast)
  return (
    <Modal
      open
      onClose={onClose}
      title="Añadir cuenta"
      footer={
        <Button
          variant="primary"
          disabled={!name.trim()}
          onClick={async () => {
            await createAccount({ name, kind })
            toast(`Cuenta «${name.trim()}» creada`)
            onClose()
          }}
        >
          Añadir
        </Button>
      }
    >
      <div className="space-y-4">
        <Field label="Nombre">
          <input className="field" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="Tipo" group>
          <Segmented<AccountKind>
            value={kind}
            onChange={setKind}
            options={[
              { value: 'cash', label: 'Efectivo' },
              { value: 'other', label: 'Otra (manual)' },
            ]}
          />
        </Field>
      </div>
    </Modal>
  )
}
