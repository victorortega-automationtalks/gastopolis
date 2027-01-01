import { ChevronRight, Pencil, StickyNote, Trash2 } from 'lucide-react'
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { useAccounts, useBatches, useCategoryMap, useMovements, useSettings } from '../../data/hooks'
import { deleteMovements, recategorize, restoreMovements, setNote } from '../../data/repo'
import { withAlpha } from '../../lib/color'
import { accountCurrency, accountPhrase, natural, peerOf } from '../../model/accounts'
import { isFromBank } from '../../model/aggregate'
import { alikeOf } from '../../model/alike'
import { displayName, userNote } from '../../model/concept'
import { alikeSum, alikeTitle, autoPhrase, mayBeOwn, movementFacts, originPhrase } from '../../model/facts'
import { fmtDate, fmtMoney, fmtMonth, longDate } from '../../model/format'
import { shownDate } from '../../model/payday'
import { isRefundCategory, refundOf } from '../../model/refunds'
import { otherSide } from '../../model/transfers'
import { KINDS, type Kind, type Movement } from '../../model/types'
import { useUI } from '../../store/ui'
import { Facts } from '../../ui/Facts'
import { Button, Fold, Modal, Money } from '../../ui/components/primitives'
import { CategoryIcon } from '../../ui/icons'
import { AccountIcon } from '../accounts/AccountTile'
import { CategorySelect } from '../categories/CategorySelect'
import { useOfferRule } from '../categories/useOfferRule'
import { PeerSelect } from './PeerSelect'

/**
 * La ficha de un movimiento: todo lo que se sabe de él de un vistazo, y lo que más se cambia (la categoría, la nota, a qué
 * cuenta va) sin abrir el formulario.
 */
export function MovementSheet() {
  const id = useUI((s) => s.viewing)
  const editing = useUI((s) => s.editing)
  const { movements } = useMovements()
  const m = useMemo(() => {
    const seen = id ? movements.find((x) => x.id === id) : undefined
    return seen && natural(seen)
  }, [movements, id])
  // Mientras se edita, el formulario ocupa su sitio; al guardar se vuelve aquí.
  return m && editing === null ? <Sheet key={m.id} m={m} movements={movements} /> : null
}

function Sheet({ m, movements }: { m: Movement; movements: Movement[] }) {
  const accounts = useAccounts()
  const categories = useCategoryMap()
  const settings = useSettings()
  const batches = useBatches()
  const { toast, openMovement, editMovement, setFilters, navigate } = useUI.getState()
  const offerRule = useOfferRule()
  const note = userNote(m)
  const [typing, setTyping] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)

  const { locale } = settings
  const account = accounts.find((a) => a.id === m.accountId)
  const currency = account ? accountCurrency(account, settings.currency) : settings.currency
  const money = (v: number) => fmtMoney(v, { locale, currency })
  const category = categories.get(m.categoryId)
  const color = category?.color ?? '#888888'
  const name = displayName(m.concept)
  const out = m.amount < 0

  const other = useMemo(() => otherSide(m, movements), [m, movements])
  const refunded = isRefundCategory(category)
  const refund = useMemo(() => refundOf(m, movements), [m, movements])
  const where = accountPhrase({ ...m, peerAccountId: other?.accountId ?? m.peerAccountId }, (id) => accounts.find((a) => a.id === id)?.name)
  const facts = useMemo(() => movementFacts(m, { locale, currency }), [m, locale, currency])
  const more = [
    ...facts.filter((f) => f.extra),
    { key: 'origin', label: 'Origen', value: originPhrase(m, batches.find((b) => b.id === m.importBatchId)?.fileName) },
  ]
  const alike = useMemo(() => alikeOf(m, movements), [m, movements])
  const auto = autoPhrase(m, money, locale)

  const close = () => openMovement(null)
  // Lo que trae el banco no cambia de sentido: de lo que sale no se ofrecen ingresos. Lo apuntado a mano, lo que sea.
  const kinds: Kind[] = !isFromBank(m) ? KINDS : out ? ['expense', 'transfer'] : ['income', 'expense', 'transfer']
  const recategorizeTo = async (id: string) => {
    if (!id || id === m.categoryId) return
    const to = await recategorize([m.id], id)
    offerRule(`Ahora en «${to.name}»`, m, to)
  }
  const saveNote = async () => {
    await setNote([m.id], typing ?? '')
    setTyping(null)
  }
  const remove = async () => {
    await deleteMovements([m.id])
    close()
    toast('Movimiento borrado', 'info', { label: 'Deshacer', run: () => void restoreMovements([m]) })
  }
  const showAlike = () => {
    setFilters({ period: { preset: 'all' }, kinds: KINDS, origin: 'all', accountIds: [], categoryIds: [], ...alike!.filters })
    navigate('movimientos')
  }

  // Un traspaso a una cuenta tuya: de las dos que se ven, la otra; si no se ve, cuál es.
  const transfer = m.kind === 'transfer' && !refunded
  const direction = out ? 'Va a' : 'Viene de'

  return (
    <Modal
      open
      onClose={close}
      dirty={typing !== null && typing.trim() !== (note ?? '')}
      title={name}
      footer={
        <>
          <Button variant="danger" className="mr-auto" onClick={() => void remove()}>
            <Trash2 size={15} /> Borrar
          </Button>
          <Button onClick={() => editMovement(m.id)}>
            <Pencil size={15} /> Editar
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex items-start gap-4">
          <span
            className="chip-ink mt-1 flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
            style={{ '--c': color, background: withAlpha(color, 0.15) } as CSSProperties}
          >
            <CategoryIcon name={category?.icon ?? 'CircleDashed'} size={24} />
          </span>
          <div className="min-w-0 text-sm text-ink-muted">
            <Money
              // Entre dos cuentas tuyas no sale ni entra: se mueve.
              value={transfer && (peerOf(m) || other) ? Math.abs(m.amount) : m.amount}
              kind={m.kind}
              currency={currency}
              signed={m.kind === 'income'}
              className="block text-3xl leading-tight font-semibold"
            />
            <p className="mt-1 first-letter:uppercase">{longDate(shownDate(m))}</p>
            {(where || m.realDate) && (
              <p>{[where, m.realDate && `cuenta en ${fmtMonth(m.date.slice(0, 7), true).split(' ')[0]}`].filter(Boolean).join(' · ')}</p>
            )}
            {m.concept !== name && <p className="mt-1 text-xs break-words">{m.concept}</p>}
          </div>
        </div>

        {auto && <p className="rounded-xl bg-surface-2 px-3.5 py-2.5 text-sm text-ink-muted">{auto}</p>}

        <div className="grid grid-cols-[5.5rem_1fr] items-center gap-x-3 gap-y-3 text-sm">
          <span className="text-ink-muted">Categoría</span>
          <CategorySelect value={m.categoryId} onChange={(id) => void recategorizeTo(id)} kinds={[...new Set([...kinds, m.kind])]} aria-label="Categoría" />
          {transfer && (
            <>
              <span className="text-ink-muted">{direction}</span>
              {other ? (
                <Linked onClick={() => openMovement(other.id)}>
                  {accounts.some((a) => a.id === other.accountId) && (
                    <AccountIcon account={accounts.find((a) => a.id === other.accountId)!} className="h-7 w-7" size={15} />
                  )}
                  <span className="min-w-0 flex-1 truncate">
                    {accounts.find((a) => a.id === other.accountId)?.name ?? displayName(other.concept)}
                    <span className="text-ink-muted"> · {fmtDate(other.date)}</span>
                  </span>
                </Linked>
              ) : (
                <PeerSelect m={m} />
              )}
            </>
          )}
          {refunded && refund && (
            <>
              <span className="text-ink-muted">{out ? 'Devuelta' : 'La compra'}</span>
              <Linked onClick={() => openMovement(refund.id)}>
                <span className="min-w-0 flex-1 truncate">
                  {displayName(refund.concept)}
                  <span className="text-ink-muted"> · {fmtDate(refund.date)}</span>
                </span>
              </Linked>
            </>
          )}
          <span className="self-start pt-2 text-ink-muted">Nota</span>
          {typing !== null ? (
            <div className="grid gap-2">
              <textarea
                className="field min-h-16"
                value={typing}
                onChange={(e) => setTyping(e.target.value)}
                placeholder="Para acordarte de qué fue"
                aria-label="Nota"
                autoFocus
              />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="ghost" onClick={() => setTyping(null)}>
                  Cancelar
                </Button>
                <Button size="sm" variant="primary" onClick={() => void saveNote()}>
                  Guardar nota
                </Button>
              </div>
            </div>
          ) : note ? (
            <button
              type="button"
              onClick={() => setTyping(note)}
              title="Cambiar la nota"
              className="flex items-start gap-2 rounded-lg bg-warn/10 px-3 py-2 text-left hover:bg-warn/20"
            >
              <StickyNote size={15} className="mt-0.5 shrink-0 text-warn" />
              <span className="min-w-0 break-words whitespace-pre-wrap">{note}</span>
            </button>
          ) : (
            <button type="button" onClick={() => setTyping('')} className="justify-self-start py-2 font-medium text-accent-2 hover:underline">
              ＋ Añadir una nota
            </button>
          )}
        </div>

        {facts.some((f) => !f.extra) && <Facts facts={facts.filter((f) => !f.extra)} />}

        {mayBeOwn(m) &&
          (asking ? (
            <div className="grid grid-cols-[5.5rem_1fr] items-center gap-x-3 text-sm">
              <span className="text-ink-muted">{direction}</span>
              <PeerSelect m={m} />
            </div>
          ) : (
            <button type="button" onClick={() => setAsking(true)} className="text-sm font-medium text-accent-2 hover:underline">
              {out ? '¿Va a una cuenta tuya?' : '¿Viene de una cuenta tuya?'}
            </button>
          ))}

        {alike && (
          <button
            type="button"
            onClick={showAlike}
            className="flex w-full items-center gap-3 rounded-xl border border-line px-3.5 py-3 text-left transition hover:border-line-strong hover:bg-surface-2"
          >
            <span className="min-w-0 flex-1 text-sm">
              <span className="block font-medium">{alikeTitle(m, alike)}</span>
              <span className="block text-ink-muted">
                {alikeSum(alike, money)} · desde {fmtMonth(alike.first.slice(0, 7))}
              </span>
            </span>
            <ChevronRight size={16} className="shrink-0 text-ink-faint" />
          </button>
        )}

        <Fold title="Más datos">
          <Facts facts={more} />
        </Fold>
      </div>
    </Modal>
  )
}

function Linked({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title="Ver su ficha"
      className="flex min-w-0 items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-left transition hover:border-line-strong hover:bg-surface-2"
    >
      {children}
      <ChevronRight size={15} className="shrink-0 text-ink-faint" />
    </button>
  )
}
