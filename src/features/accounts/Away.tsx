import clsx from 'clsx'
import { ChevronDown } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useAccounts, useCategories, useRawMovements } from '../../data/hooks'
import { AUTO_CATEGORIES, findCategory } from '../../model/autocat'
import { displayName } from '../../model/concept'
import { fmtDate } from '../../model/format'
import { resolvePeriod, today } from '../../model/period'
import { awayTransfers } from '../../model/transfers'
import { useUI } from '../../store/ui'
import { Money } from '../../ui/components/primitives'

/** Menos de esto no merece una línea. */
const MIN = 50
const LINES = 6

/**
 * Traspasos de los que solo se ve un lado: dinero que ni se ha gastado ni está en las cuentas de aquí. O falta añadir esa
 * cuenta, o no era un traspaso. Los más grandes, para mirarlos uno a uno.
 */
export function Away() {
  const { movements } = useRawMovements()
  const categories = useCategories()
  const accounts = useAccounts()
  const showMovement = useUI((s) => s.showMovement)
  const [open, setOpen] = useState(false)
  const { net, items } = useMemo(
    () => awayTransfers(movements, findCategory(AUTO_CATEGORIES.ownTransfer, categories), resolvePeriod({ preset: 'last12' }, today())!.from),
    [movements, categories],
  )
  if (Math.abs(net) < MIN) return null
  const out = net < 0
  const account = new Map(accounts.map((a) => [a.id, a.name]))
  return (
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
          <p className="mb-1 text-xs text-ink-muted">
            {out
              ? 'Son traspasos tuyos de los que solo se ve la salida. Si la otra cuenta es tuya, añádela y lo tendrás todo a la vista; si era un pago, ponle su categoría y contará como gasto.'
              : 'Son traspasos tuyos de los que solo se ve la entrada. Si la otra cuenta es tuya, añádela y lo tendrás todo a la vista; si te lo dio alguien, ponle su categoría.'}
          </p>
          <ul className="-mx-2">
            {items
              .filter((m) => m.amount < 0 === out)
              .slice(0, LINES)
              .map((m) => (
                <li key={m.id}>
                  <button
                    onClick={() => showMovement(m.id)}
                    title="Ver en Movimientos"
                    className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-surface-2"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{displayName(m.concept)}</span>
                      <span className="block truncate text-xs text-ink-muted">
                        {[fmtDate(m.date), account.get(m.accountId ?? '')].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    <Money value={m.amount} className="shrink-0" />
                  </button>
                </li>
              ))}
          </ul>
        </div>
      )}
    </div>
  )
}
