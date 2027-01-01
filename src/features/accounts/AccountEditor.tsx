import clsx from 'clsx'
import { ArrowLeft, ArrowRight, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useAccounts, useRawMovements } from '../../data/hooks'
import { deleteAccount, moveAccount, saveAccount, undoLinks, updateAccount } from '../../data/repo'
import { CATEGORY_PALETTE } from '../../lib/color'
import { draftOf, readDraft, withSign, type AccountDraft, type Sign } from '../../model/accountDraft'
import { ACCOUNT_ICONS, accountIcon, type AccountSummary } from '../../model/accounts'
import { today } from '../../model/period'
import type { Account, AccountKind } from '../../model/types'
import { useUI } from '../../store/ui'
import { Button, Field, Modal, Segmented } from '../../ui/components/primitives'
import { CategoryIcon } from '../../ui/icons'
import { AccountAutomatic } from './AccountAutomatic'
import { AccountSigns } from './AccountSigns'
import { AccountIcon } from './AccountTile'
import { BankPart } from './BankPart'

const FORM_ID = 'account-form'

/** Con qué empezar una cuenta nueva: la de unos traspasos que la app no ve. */
export interface AccountPreset extends Sign {
  name: string
}

const KIND_HINT: Record<Exclude<AccountKind, 'bank'>, string> = {
  other: 'Un banco que no se puede conectar (Monzo, B100…), una hucha, una inversión. Cuenta como las demás y su saldo cambia solo.',
  cash: 'La cartera o el sobre de casa: apuntas lo que gastas de ahí.',
}

/**
 * Todo lo de una cuenta en un sitio: cómo se llama y se ve, cuánto hay y, según sea, lo que gana o paga sola, con qué se
 * reconocen sus traspasos o su sincronización. Sin `account`, la crea.
 */
export function AccountEditor({
  account: a,
  summary,
  preset,
  onClose,
  onRenew,
  onSaved,
}: {
  account?: Account
  summary?: AccountSummary
  preset?: AccountPreset
  onClose: () => void
  onRenew?: () => void
  onSaved?: (id: string) => void
}) {
  const accounts = useAccounts()
  const toast = useUI((s) => s.toast)
  const [initial] = useState<AccountDraft>(() => {
    const d = draftOf(a, summary?.balance ?? null, '', today())
    return preset ? withSign({ ...d, name: preset.name }, preset) : d
  })
  const [draft, setDraft] = useState(initial)
  const change = (patch: Partial<AccountDraft>) => setDraft((d) => ({ ...d, ...patch }))
  const [error, setError] = useState<string | null>(null)
  const [removing, setRemoving] = useState(false)
  // En las que tienen más cosas, el aspecto espera detrás de su icono.
  const [look, setLook] = useState(!!a && a.kind !== 'other')
  const { name, kind, icon, balance } = draft
  // Una nueva lleva el primer color que no tenga otra.
  const color =
    draft.color || (CATEGORY_PALETTE.find((c) => !accounts.some((x) => x.color === c)) ?? CATEGORY_PALETTE[accounts.length % CATEGORY_PALETTE.length])
  const shown = { icon, kind, color }
  const index = accounts.findIndex((x) => x.id === a?.id)

  const save = async () => {
    if (a?.bank) {
      if (!name.trim()) return setError('Ponle un nombre')
      await updateAccount(a.id, { name: name.trim(), icon, color })
      toast(`«${name.trim()}» guardada`)
      return onClose()
    }
    const read = readDraft({ ...draft, color }, a)
    if ('error' in read) return setError(read.error)
    const { id, links } = await saveAccount(a?.id, { ...read.fields, balance: a && balance === initial.balance ? undefined : read.balance, mine: draft.links })
    const done = `«${read.fields.name}» ${a ? 'guardada' : 'creada'}`
    if (links.length)
      toast(`${done} · ${links.length === 1 ? '1 traspaso asociado' : `${links.length} traspasos asociados`}`, 'ok', {
        label: links.length === 1 ? 'Soltarlo' : 'Soltarlos',
        run: () => void undoLinks(links),
      })
    else toast(done)
    onSaved?.(id)
    onClose()
  }

  if (a && removing) return <RemoveAccount account={a} onBack={() => setRemoving(false)} onDone={onClose} />

  return (
    <Modal
      open
      onClose={onClose}
      dirty={JSON.stringify(draft) !== JSON.stringify(initial)}
      title={a ? 'Ajustes de la cuenta' : 'Nueva cuenta'}
      footer={
        <>
          {error && (
            <p role="alert" className="basis-full text-sm text-danger">
              {error}
            </p>
          )}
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
        onChange={() => setError(null)}
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        {!a && (
          <div>
            <Segmented<'other' | 'cash'>
              value={kind === 'cash' ? 'cash' : 'other'}
              onChange={(k) => change({ kind: k })}
              className="w-full [&>button]:flex-1"
              options={[
                { value: 'other', label: 'Cuenta virtual' },
                { value: 'cash', label: 'Efectivo' },
              ]}
            />
            <p className="mt-2 text-xs text-ink-muted">{KIND_HINT[kind === 'cash' ? 'cash' : 'other']}</p>
          </div>
        )}

        <div className="flex items-end gap-3">
          <button
            type="button"
            onClick={() => setLook(!look)}
            aria-expanded={look}
            aria-label="Cambiar el icono y el color"
            title="Cambiar el icono y el color"
            className="relative shrink-0 rounded-xl pointer-coarse:min-h-11"
          >
            <AccountIcon account={shown} className="h-10 w-10 pointer-coarse:h-11 pointer-coarse:w-11" size={21} />
            <span className="absolute -right-1 -bottom-1 flex h-[18px] w-[18px] items-center justify-center rounded-full border border-line-strong bg-surface-solid text-ink-muted">
              <Pencil size={10} />
            </span>
          </button>
          <div className="min-w-0 flex-1">
            <Field label="Nombre">
              <input
                className="field"
                value={name}
                onChange={(e) => change({ name: e.target.value })}
                placeholder={kind === 'cash' ? 'Cartera' : 'Monzo, B100, hucha del viaje…'}
                autoFocus={!a && !preset}
                maxLength={40}
              />
            </Field>
          </div>
        </div>

        {look && (
          <div className="fade-in space-y-4">
            <Look icon={accountIcon(shown)} color={color} onChange={change} />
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
          </div>
        )}

        {!a?.bank && (
          <Field
            label="Cuánto hay ahora"
            hint={
              kind === 'cash'
                ? 'Opcional. Desde aquí, el saldo cambia solo con lo que apuntes en esta cuenta.'
                : 'Mira la app de ese banco y pon la cifra. Desde hoy cambia sola; si algún día no cuadra, la corriges aquí.'
            }
          >
            <input
              className="field num text-xl font-semibold"
              inputMode="decimal"
              value={balance}
              onChange={(e) => change({ balance: e.target.value })}
              placeholder={kind === 'cash' ? '120,00' : '1.500,00'}
            />
          </Field>
        )}

        {kind === 'other' && (
          <>
            <AccountSigns draft={draft} onChange={setDraft} account={a} />
            <AccountAutomatic draft={draft} onChange={change} account={a} />
          </>
        )}
      </form>
      {a?.bank && <BankPart account={a} onRenew={onRenew} />}
    </Modal>
  )
}

/** Color e icono. */
function Look({ icon, color, onChange }: { icon: string; color: string; onChange: (patch: Partial<AccountDraft>) => void }) {
  return (
    <>
      <Field label="Color" group>
        <div className="flex flex-wrap items-center gap-2">
          {CATEGORY_PALETTE.map((c, i) => (
            <button
              type="button"
              key={c}
              onClick={() => onChange({ color: c })}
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
            onChange={(e) => onChange({ color: e.target.value })}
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
              onClick={() => onChange({ icon: n })}
              className={clsx(
                'flex h-9 items-center justify-center rounded-lg pointer-coarse:min-w-0',
                n === icon ? 'bg-accent/20 ring-1 ring-accent/50' : 'text-ink-muted hover:bg-surface-2 hover:text-ink',
              )}
              aria-label={`Icono ${n}`}
              aria-pressed={n === icon}
            >
              <CategoryIcon name={n} size={18} />
            </button>
          ))}
        </div>
      </Field>
    </>
  )
}

function RemoveAccount({ account: a, onBack, onDone }: { account: Account; onBack: () => void; onDone: () => void }) {
  const toast = useUI((s) => s.toast)
  const { movements } = useRawMovements()
  // Solo lo suyo: lo que llegó de un banco sigue en el banco.
  const own = movements.some((m) => m.accountId === a.id)
  const remove = async (withMovements: boolean) => {
    await deleteAccount(a.id, withMovements)
    toast(withMovements ? `${a.name} y sus movimientos borrados` : `${a.name} quitada${own ? '; sus movimientos se quedan sin cuenta' : ''}`)
    onDone()
  }
  return (
    <Modal
      open
      onClose={onBack}
      title={`Quitar ${a.name}`}
      footer={
        own ? (
          <>
            <Button variant="ghost" onClick={() => void remove(false)}>
              Quitar y dejar sus movimientos
            </Button>
            <Button variant="danger" onClick={() => void remove(true)}>
              Borrar también sus movimientos
            </Button>
          </>
        ) : (
          <Button variant="danger" onClick={() => void remove(false)}>
            Quitar la cuenta
          </Button>
        )
      }
    >
      <p className="text-sm text-ink-muted">
        {a.bank
          ? own
            ? 'Dejará de sincronizarse. Puedes conservar lo ya traído (queda sin cuenta) o borrarlo todo.'
            : 'Dejará de sincronizarse.'
          : own
            ? 'Puedes conservar lo que apuntaste en ella (queda sin cuenta) o borrarlo. Los traspasos que llegaron de tus bancos siguen en ellos.'
            : 'Su saldo deja de contar en el total. No se borra ningún movimiento.'}
      </p>
    </Modal>
  )
}
