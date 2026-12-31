import { ArrowUpRight, Pencil, StickyNote } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useAccounts, useRawMovements } from '../../data/hooks'
import { setNote } from '../../data/repo'
import { displayName, sameGroups, sameKey, type SameGroup } from '../../model/concept'
import { fmtDate } from '../../model/format'
import type { Movement } from '../../model/types'
import { useUI } from '../../store/ui'
import { Button, Money } from '../../ui/components/primitives'

const GROUPS = 4
const DATES = 12

/**
 * Los movimientos de una fila, juntos por nombre e importe: cada fecha lleva a su sitio en Movimientos, y la nota de un
 * grupo se pone de una vez a todos los iguales.
 */
export function Breakdown({ ids, title }: { ids: string[]; title: string }) {
  const { movements } = useRawMovements()
  const accounts = useAccounts()
  const showMovement = useUI((s) => s.showMovement)
  const [all, setAll] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const groups = useMemo(() => {
    const set = new Set(ids)
    return sameGroups(movements.filter((m) => set.has(m.id)))
  }, [ids, movements])
  const accountName = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts])
  const shown = all ? groups : groups.slice(0, GROUPS)

  return (
    <div className="grid gap-2 text-sm">
      {shown.map((g) => {
        const first = g.movements[0]
        const name = displayName(first.concept)
        const full = first.bankText ?? first.concept
        return (
          <div key={g.key} className="rounded-xl border border-line bg-surface px-3 py-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="flex items-baseline gap-1.5">
                <Money value={g.amount} kind={first.kind} className="text-sm font-medium" />
                {g.movements.length > 1 && <span className="text-xs text-ink-muted">× {g.movements.length}</span>}
              </span>
              <div className="flex min-w-0 flex-1 basis-52 flex-wrap gap-1.5">
                {g.movements.slice(0, all ? undefined : DATES).map((m) => {
                  const account = accountName.get(m.accountId ?? '')
                  return (
                    <button
                      key={m.id}
                      onClick={() => showMovement(m.id)}
                      title="Ver en Movimientos"
                      aria-label={`Ver en Movimientos el del ${fmtDate(m.date)}`}
                      className="group flex items-center gap-1 rounded-full border border-line bg-surface-2 px-2.5 py-1 text-xs text-ink transition hover:border-accent"
                    >
                      {fmtDate(m.date)}
                      {account && <span className="max-w-28 truncate text-ink-muted max-sm:hidden">· {account}</span>}
                      <ArrowUpRight size={12} className="shrink-0 text-ink-muted group-hover:text-ink" />
                    </button>
                  )
                })}
              </div>
              {editing !== g.key && !g.note && (
                <Button size="sm" variant="ghost" className="-mr-2 ml-auto" onClick={() => setEditing(g.key)}>
                  <StickyNote size={13} /> Añadir nota
                </Button>
              )}
            </div>
            {(name !== title || full !== name) && (
              <p className="mt-1 truncate text-xs text-ink-muted" title={full}>
                {full}
              </p>
            )}
            {editing === g.key ? (
              <NoteEditor group={g} name={name} others={groups.filter((x) => x !== g)} movements={movements} onClose={() => setEditing(null)} />
            ) : (
              g.note && (
                <button
                  onClick={() => setEditing(g.key)}
                  title="Cambiar la nota"
                  className="my-1 flex max-w-full items-center gap-2 rounded-lg bg-warn/10 px-2.5 py-1.5 text-left text-xs text-ink hover:bg-warn/20"
                >
                  <StickyNote size={13} className="shrink-0 text-warn" />
                  <span className="min-w-0 break-words">{g.note}</span>
                  <Pencil size={12} className="shrink-0 text-ink-muted" />
                </button>
              )
            )}
          </div>
        )
      })}
      {!all && (groups.length > GROUPS || shown.some((g) => g.movements.length > DATES)) && (
        <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setAll(true)}>
          Ver los {ids.length.toLocaleString('es-ES')} movimientos
        </Button>
      )}
    </div>
  )
}

/** La nota vale para todos los del mismo nombre e importe (también los ya clasificados) y, si se pide, para el resto de la fila. */
function NoteEditor({
  group,
  name,
  others,
  movements,
  onClose,
}: {
  group: SameGroup<Movement>
  name: string
  others: SameGroup<Movement>[]
  movements: Movement[]
  onClose: () => void
}) {
  const toast = useUI((s) => s.toast)
  const [text, setText] = useState(group.note ?? '')
  const [rest, setRest] = useState(false)
  const same = useMemo(() => movements.filter((m) => sameKey(m) === group.key).map((m) => m.id), [movements, group.key])
  const restIds = others.flatMap((g) => g.movements.map((m) => m.id))
  const n = same.length + (rest ? restIds.length : 0)
  const save = async () => {
    const note = text.trim()
    if (!note && !group.note) return onClose()
    await setNote(rest ? [...new Set([...same, ...restIds])] : same, note)
    toast(note ? `Nota puesta en ${n === 1 ? '1 movimiento' : `${n} movimientos`}` : 'Nota quitada')
    onClose()
  }
  return (
    <form
      className="fade-in my-1.5 grid gap-1.5"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div className="flex gap-2">
        <input
          autoFocus
          className="field h-9 min-w-0 flex-1"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && onClose()}
          placeholder="Escribe una nota…"
          aria-label={`Nota para ${name}`}
        />
        <Button type="submit" variant="primary">
          Guardar
        </Button>
      </div>
      <p className="text-xs text-ink-muted">
        {same.length > 1 ? (
          <>
            Se pone en los {same.length} de «{name}» con este mismo importe, y en los iguales que lleguen después.
          </>
        ) : (
          'Solo hay uno con este nombre e importe.'
        )}
      </p>
      {restIds.length > 0 && (
        <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-muted">
          <input type="checkbox" checked={rest} onChange={(e) => setRest(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
          También en {restIds.length === 1 ? 'el otro' : `los otros ${restIds.length}`} de esta fila, aunque cambie el importe
        </label>
      )}
    </form>
  )
}
