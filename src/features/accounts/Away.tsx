import clsx from 'clsx'
import { ChevronDown, ChevronRight, ListChecks, Plus } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useAccounts, useCategories, useRawMovements } from '../../data/hooks'
import { setPeer, undoPeer } from '../../data/repo'
import { AUTO_CATEGORIES, findCategory } from '../../model/autocat'
import { fmtDate } from '../../model/format'
import { resolvePeriod, today, type Filters } from '../../model/period'
import { awayTransfers } from '../../model/transfers'
import { KINDS, type Account } from '../../model/types'
import { destinations, placeName, type Destination } from '../../model/virtual'
import { useUI } from '../../store/ui'
import { Button, Modal, Money } from '../../ui/components/primitives'
import { AccountEditor } from './AccountEditor'
import { AccountIcon } from './AccountTile'

/** Menos de esto no merece una línea. */
const MIN = 50
const LINES = 6

/**
 * Traspasos de los que solo se ve un lado: dinero que ni se ha gastado ni está en las cuentas de aquí. Juntos por destino, y
 * cada uno se resuelve de una vez: o es una cuenta tuya que falta, o no era un traspaso.
 */
export function Away() {
  const { movements } = useRawMovements()
  const categories = useCategories()
  const accounts = useAccounts()
  const [open, setOpen] = useState(false)
  const [asking, setAsking] = useState<Destination | null>(null)
  const [adding, setAdding] = useState<Destination | null>(null)
  const since = resolvePeriod({ preset: 'last12' }, today())!.from
  const net = useMemo(() => awayTransfers(movements, findCategory(AUTO_CATEGORIES.ownTransfer, categories), since).net, [movements, categories, since])
  const places = useMemo(
    () =>
      destinations(movements, accounts, categories)
        .filter((p) => p.last >= since && Math.abs(p.net) >= 1)
        .sort((a, b) => Math.abs(b.net) - Math.abs(a.net)),
    [movements, accounts, categories, since],
  )
  const out = net < 0
  return (
    <>
      {Math.abs(net) >= MIN && places.length > 0 && (
        <div className="mt-4 border-t border-line pt-3 text-sm">
          <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-3 rounded-lg py-1 text-left">
            <span className="min-w-0 flex-1 text-ink-muted">
              En 12 meses {out ? 'han salido' : 'han entrado'} <Money value={Math.abs(net)} className="font-semibold text-ink" />{' '}
              {out ? 'a cuentas que no están aquí' : 'de cuentas que no están aquí'}
            </span>
            <ChevronDown size={16} className={clsx('shrink-0 text-ink-muted transition-transform', open && 'rotate-180')} />
          </button>
          {open && (
            <div className="fade-in">
              <p className="mb-1 text-xs text-ink-muted">Pulsa un destino y di qué es: una cuenta tuya, y su saldo contará con las demás, o un pago.</p>
              <ul className="-mx-2">
                {places.slice(0, LINES).map((p) => (
                  <li key={p.key}>
                    <button onClick={() => setAsking(p)} className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-surface-2">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{p.label}</span>
                        <span className="block truncate text-xs text-ink-muted">{times(p)}</span>
                      </span>
                      <Money value={p.net} signed className="shrink-0" />
                      <ChevronRight size={15} className="shrink-0 text-ink-faint" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {asking && (
        <WhoseIs
          place={asking}
          accounts={accounts.filter((a) => !a.bank && !a.archived)}
          onAdd={() => {
            setAdding(asking)
            setAsking(null)
          }}
          onClose={() => setAsking(null)}
        />
      )}
      {adding && <AccountEditor preset={{ ...adding, name: placeName(adding) }} onClose={() => setAdding(null)} />}
    </>
  )
}

const times = (p: Destination) =>
  [p.ids.length === 1 ? 'Una vez' : `${p.ids.length} veces`, `${p.ids.length === 1 ? 'el' : 'la última, el'} ${fmtDate(p.last)}`, p.holder]
    .filter(Boolean)
    .join(' · ')

/** «¿Qué es esto?»: una cuenta que falta, una de las que ya hay, o un pago. */
function WhoseIs({ place: p, accounts, onAdd, onClose }: { place: Destination; accounts: Account[]; onAdd: () => void; onClose: () => void }) {
  const toast = useUI((s) => s.toast)
  const setFilters = useUI((s) => s.setFilters)
  const navigate = useUI((s) => s.navigate)
  const isMine = async (a: Account) => {
    const receipt = await setPeer(p.ids, a.id, p)
    const n = receipt.links.length
    toast(`${n === 1 ? '1 traspaso' : `${n} traspasos`} en «${a.name}»`, 'ok', { label: 'Deshacer', run: () => void undoPeer(receipt) })
    onClose()
  }
  const look = () => {
    const found: Pick<Filters, 'search' | 'fine'> = p.iban ? { search: p.iban, fine: undefined } : { search: '', fine: { text: p.words } }
    setFilters({ period: { preset: 'all' }, kinds: KINDS, origin: 'all', accountIds: [], categoryIds: [], ...found })
    navigate('movimientos')
  }
  const row = 'flex w-full items-center gap-3 rounded-xl border border-line px-3.5 py-3 text-left transition hover:border-line-strong hover:bg-surface-2'
  return (
    <Modal open onClose={onClose} title={p.label}>
      <p className="text-sm text-ink-muted">
        {times(p)}. En total, <Money value={Math.abs(p.net)} className="text-ink" /> {p.net < 0 ? 'que han ido allí' : 'que han venido de allí'}. ¿Qué es?
      </p>
      <div className="mt-4 grid gap-2 text-sm">
        {accounts.map((a) => (
          <button key={a.id} onClick={() => void isMine(a)} className={row}>
            <AccountIcon account={a} className="h-9 w-9" />
            <span>
              Mi cuenta <b>{a.name}</b>
            </span>
          </button>
        ))}
        <button onClick={onAdd} className={row}>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent/20 text-accent-2">
            <Plus size={18} />
          </span>
          <span>
            <span className="block font-medium">{accounts.length ? 'Otra cuenta mía' : 'Una cuenta mía'} que no está aquí</span>
            <span className="block text-xs text-ink-muted">Se añade como cuenta virtual y su saldo se suma a los demás.</span>
          </span>
        </button>
        <button onClick={look} className={row}>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface-2 text-ink-muted">
            <ListChecks size={18} />
          </span>
          <span>
            <span className="block font-medium">No es mía: era un pago</span>
            <span className="block text-xs text-ink-muted">Te enseño los movimientos para que les pongas su categoría.</span>
          </span>
        </button>
      </div>
      <div className="mt-3 flex justify-end">
        <Button variant="ghost" onClick={onClose}>
          Ahora no
        </Button>
      </div>
    </Modal>
  )
}
