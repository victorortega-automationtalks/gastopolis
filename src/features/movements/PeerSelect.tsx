import { useState } from 'react'
import { useAccounts } from '../../data/hooks'
import { clearPeer, setPeer, undoPeer } from '../../data/repo'
import { peerOf } from '../../model/accounts'
import type { Movement } from '../../model/types'
import { bankIbans, placeName, placeOf } from '../../model/virtual'
import { useUI } from '../../store/ui'
import { AccountEditor } from '../accounts/AccountEditor'

const NEW = '__new'

/** A cuál de tus cuentas va un traspaso (o de cuál viene), de las que no traen sus movimientos. La que falte se añade ahí mismo. */
export function PeerSelect({ m, className }: { m: Movement; className?: string }) {
  const accounts = useAccounts()
  const toast = useUI((s) => s.toast)
  const [adding, setAdding] = useState(false)
  const peer = peerOf(m)
  const place = placeOf(m, bankIbans(accounts))
  const options = accounts.filter((a) => !a.bank && a.id !== m.accountId && (!a.archived || a.id === peer))

  const choose = async (id: string) => {
    if (id === NEW) return setAdding(true)
    const name = accounts.find((a) => a.id === (id || peer))?.name
    if (!id) {
      await clearPeer(m.id)
      return toast(`Ya no cuenta en «${name}»`, 'ok', { label: 'Deshacer', run: () => void setPeer([m.id], peer!) })
    }
    const receipt = await setPeer([m.id], id, place)
    const more = receipt.links.filter((l) => l.id !== m.id).length
    toast(more > 0 ? `En «${name}», con ${more === 1 ? 'otro igual' : `otros ${more} iguales`}` : `En «${name}»`, 'ok', {
      label: 'Deshacer',
      run: () => void undoPeer(receipt),
    })
  }

  return (
    <div className={className}>
      <select
        className="field h-9"
        value={peer ?? ''}
        onChange={(e) => void choose(e.target.value)}
        aria-label={m.amount < 0 ? 'A qué cuenta va' : 'De qué cuenta viene'}
      >
        <option value="">Una que no está aquí</option>
        {options.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
        <option value={NEW}>＋ Añadir esa cuenta…</option>
      </select>
      {adding && <AccountEditor preset={{ ...place, name: placeName(place), ids: [m.id] }} onClose={() => setAdding(false)} />}
    </div>
  )
}
