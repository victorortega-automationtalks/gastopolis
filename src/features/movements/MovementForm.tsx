import { shownDate } from '../../model/payday'
import clsx from 'clsx'
import { ArrowUpDown, Trash2, Undo2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useAccounts, useCategories, useMovements, useRules } from '../../data/hooks'
import {
  addMovement,
  deleteMovements,
  ensureAutoCategory,
  recategorize,
  reserveCategoryIds,
  restoreMovements,
  setNote,
  setPeer,
  updateMovement,
} from '../../data/repo'
import { parseAmount } from '../../import/values'
import { normalizeKey } from '../../lib/text'
import { accountPhrase, endsOf, isSaving, natural, peerOf, sidesOf } from '../../model/accounts'
import { isFromBank, signFor } from '../../model/aggregate'
import { AUTO_CATEGORIES, findCategory } from '../../model/autocat'
import { userNote } from '../../model/concept'
import { KIND_LABEL } from '../../model/defaults'
import { compileRules } from '../../model/rules'
import { today } from '../../model/period'
import { otherSide } from '../../model/transfers'
import { KINDS, type Account, type Kind, type Movement } from '../../model/types'
import { alreadyBrought } from '../../model/virtual'
import { useUI } from '../../store/ui'
import { Button, Field, Modal, Segmented } from '../../ui/components/primitives'
import { CategoryIcon } from '../../ui/icons'
import { CategorySelect } from '../categories/CategorySelect'
import { categoryLabel } from '../categories/tree'
import { useOfferRule } from '../categories/useOfferRule'

const FORM_ID = 'movement-form'

export function MovementForm() {
  const editing = useUI((s) => s.editing)
  const editMovement = useUI((s) => s.editMovement)
  const openMovement = useUI((s) => s.openMovement)
  const toast = useUI((s) => s.toast)
  const { movements } = useMovements()
  const current = useMemo(() => {
    const seen = editing ? movements.find((m) => m.id === editing) : undefined
    return seen && natural(seen)
  }, [movements, editing])
  // Lo escrito y sin guardar: la ventana pregunta antes de perderlo.
  const [dirty, setDirty] = useState(false)
  const close = () => {
    setDirty(false)
    editMovement(null)
  }

  const remove = async () => {
    if (!current) return
    const backup = current
    await deleteMovements([current.id])
    openMovement(null)
    close()
    toast('Movimiento borrado', 'info', { label: 'Deshacer', run: () => void restoreMovements([backup]) })
  }

  return (
    <Modal
      open={editing !== null}
      onClose={close}
      dirty={dirty}
      title={current ? 'Editar movimiento' : 'Nuevo movimiento'}
      footer={
        <>
          {current && (
            <Button variant="danger" className="mr-auto" onClick={remove}>
              <Trash2 size={15} /> Borrar
            </Button>
          )}
          <Button variant="ghost" onClick={close}>
            Cancelar
          </Button>
          {!current && (
            <Button type="submit" form={FORM_ID} name="another" title="Guarda y deja el formulario listo para el siguiente">
              Guardar y otro
            </Button>
          )}
          <Button variant="primary" type="submit" form={FORM_ID}>
            Guardar
          </Button>
        </>
      }
    >
      {/* key: cada apertura empieza con el estado del movimiento que se edita (o vacío). */}
      <FormBody key={editing ?? 'closed'} current={current} movements={movements} onDone={close} onDirty={setDirty} />
    </Modal>
  )
}

function FormBody({
  current,
  movements,
  onDone,
  onDirty,
}: {
  current?: Movement
  movements: Movement[]
  onDone: () => void
  onDirty: (dirty: boolean) => void
}) {
  const categories = useCategories()
  const rules = useRules()
  const toast = useUI((s) => s.toast)
  const offerRule = useOfferRule()
  const draft = useUI((s) => s.draft)
  const [kind, setKind] = useState<Kind>(current?.kind ?? 'expense')
  const transfer = kind === 'transfer'
  const [date, setDate] = useState(current ? shownDate(current) : (draft.date ?? today()))
  const [amount, setAmount] = useState(current ? String(Math.abs(current.amount)).replace('.', ',') : '')
  const [concept, setConcept] = useState(current?.concept ?? '')
  const [pickedCategory, setPickedCategory] = useState(current?.categoryId ?? '')
  const [notes, setNotes] = useState((current && userNote(current)) ?? '')
  // Dinero que vuelve: un gasto que te devuelven, un ingreso que devuelves tú o un traspaso de vuelta. Del banco no se elige:
  // es lo que pasó.
  const fromBank = !!current && isFromBank(current)
  const [returned, setReturned] = useState(!!current && current.amount !== signFor(current.kind, -Math.abs(current.amount)))
  const back = fromBank ? current.amount !== signFor(kind, -Math.abs(current.amount)) : returned
  const way = (kind === 'income') === back ? -1 : 1
  const accounts = useAccounts()
  const [accountId, setAccountId] = useState(current ? (current.accountId ?? '') : (draft.accountId ?? lastAccount()))
  const accountOf = accounts.find((a) => a.id === accountId)
  // En un traspaso, de qué cuenta a cuál. La del banco que lo trajo no se discute, y puede tener su otro lado apuntado ya.
  const [ends] = useState(() => {
    if (current?.kind !== 'transfer') return { to: current ? undefined : draft.accountId }
    const other = fromBank ? otherSide(current, movements) : undefined
    return endsOf(other && !isFromBank(other) ? { ...current, peerAccountId: other.accountId } : current)
  })
  const [from, setFrom] = useState(ends.from ?? '')
  const [to, setTo] = useState(ends.to ?? '')
  const [fromAccount, toAccount] = [from, to].map((id) => accounts.find((a) => a.id === id))
  const between = transfer && !!(fromAccount || toAccount)
  const [error, setError] = useState<string | null>(null)
  const state = [amount, concept, notes, returned, from, to].join('\n')
  const [initial, setInitial] = useState(state)
  useEffect(() => onDirty(state !== initial), [state, initial, onDirty])

  const ofKind = useMemo(() => categories.filter((c) => c.kind === kind), [categories, kind])

  // Al escribir un concepto se propone categoría: primero por reglas, luego la última que tuvo; hasta que se elija a mano.
  const compiled = useMemo(() => compileRules(rules, categories), [rules, categories])
  // Un traspaso a una cuenta de ahorro es ahorro; entre las demás, mover dinero de sitio.
  const auto = between ? AUTO_CATEGORIES[isSaving(fromAccount, toAccount) ? 'savings' : 'ownTransfer'] : undefined
  const suggested = useMemo(() => {
    if (auto) return findCategory(auto, categories) ?? ''
    const key = normalizeKey(concept)
    if (!key) return ''
    const byRule = compiled.categoryFor(concept, kind, way)
    if (byRule && categories.find((c) => c.id === byRule)?.kind === kind) return byRule
    return movements.find((m) => m.conceptKey === key && m.kind === kind)?.categoryId ?? ''
  }, [auto, concept, movements, kind, way, compiled, categories])
  const categoryId = pickedCategory || suggested
  // Con las cuentas ya se sabe qué es: el concepto es opcional.
  const proposed = !between
    ? ''
    : toAccount && !(toAccount.bank && fromAccount && !fromAccount.bank)
      ? `Traspaso a ${toAccount.name}`
      : `Traspaso desde ${fromAccount!.name}`

  const conceptOptions = useMemo(() => [...new Set(movements.filter((m) => m.kind === kind).map((m) => m.concept))].slice(0, 400), [movements, kind])
  // Atajos para el alta rápida: los conceptos más usados últimamente, con su categoría.
  const recents = useMemo(() => {
    if (current) return []
    const seen = new Map<string, { concept: string; categoryId: string; n: number }>()
    for (const m of movements.slice(0, 300)) {
      if (m.kind !== kind) continue
      const r = seen.get(m.conceptKey)
      if (r) r.n++
      else seen.set(m.conceptKey, { concept: m.concept, categoryId: m.categoryId, n: 1 })
    }
    return [...seen.values()].sort((a, b) => b.n - a.n).slice(0, 8)
  }, [movements, kind, current])

  // Las categorías que más usas para este tipo: las primeras a mano; el resto, en «Otra categoría…».
  const topCategories = useMemo(() => {
    const n = new Map<string, number>()
    for (const m of movements) if (m.kind === kind) n.set(m.categoryId, (n.get(m.categoryId) ?? 0) + 1)
    const ranked = ofKind.filter((c) => n.has(c.id)).sort((a, b) => (n.get(b.id) ?? 0) - (n.get(a.id) ?? 0))
    const rest = ofKind.filter((c) => !n.has(c.id))
    return [...ranked, ...rest].slice(0, 8)
  }, [movements, kind, ofKind])
  const chosen = categories.find((c) => c.id === categoryId)
  const [showNotes, setShowNotes] = useState(Boolean(notes))
  const yesterday = new Date(Date.parse(today()) - 86_400_000).toISOString().slice(0, 10)
  const amountRef = useRef<HTMLInputElement>(null)

  const save = async (another: boolean) => {
    const n = parseAmount(amount)
    if (!n) return setError('Pon un importe distinto de cero')
    const said = concept.trim() || proposed
    if (!said) return setError('Escribe un concepto')
    if (between && from === to) return setError('Elige dos cuentas distintas')
    if (!auto && !ofKind.some((c) => c.id === categoryId)) return setError('Elige una categoría')
    if (!transfer && !accountOf?.bank) rememberAccount(accountId)
    try {
      // Entre tus cuentas, el signo lo dice de cuál sale; sin ninguna, si se aparta o vuelve; en el resto, la categoría. Lo
      // del banco sigue en su cuenta y en su sentido.
      const sides = fromBank
        ? { amount: way * Math.abs(n), accountId: current.accountId, peerAccountId: (transfer && (way < 0 ? to : from)) || undefined }
        : between
          ? sidesOf(n, fromAccount, toAccount)
          : { amount: way * Math.abs(n), accountId: transfer ? undefined : accountOf?.id }
      const input = { ...sides, date, back, concept: said, categoryId: categoryId || (await ensureAutoCategory(auto!)), notes }
      const brought =
        between && !fromBank
          ? alreadyBrought(
              input,
              movements.filter((m) => m.id !== current?.id),
              reserveCategoryIds(categories),
            )
          : undefined
      if (brought) {
        // Repetirlo sería contarlo dos veces: lo que has dicho va al que trajo el banco.
        if (current) await deleteMovements([current.id])
        // Si venías de su ficha, se vuelve a la del que queda.
        if (useUI.getState().viewing) useUI.getState().openMovement(brought.id)
        if (input.peerAccountId && !peerOf(brought)) await setPeer([brought.id], input.peerAccountId)
        if (pickedCategory) await recategorize([brought.id], pickedCategory)
        if (notes.trim()) await setNote([brought.id], notes)
      } else if (current) await updateMovement(current.id, input)
      else await addMovement(input)
      const cat = categories.find((c) => c.id === categoryId)
      // Si se corrigió a mano la categoría de un concepto, ofrecer que sea siempre así.
      const recategorized = current ? current.categoryId !== categoryId : Boolean(pickedCategory && suggested && pickedCategory !== suggested)
      const message = current ? 'Movimiento actualizado' : 'Movimiento añadido'
      if (brought) {
        const where = accountPhrase({ kind: 'transfer', ...sides }, (id) => accounts.find((a) => a.id === id)?.name)
        const before = current ? [brought, current] : [brought]
        toast(`Ya lo había traído tu banco: ${where}`, 'ok', { label: 'Deshacer', run: () => void restoreMovements(before) })
      } else if (recategorized && cat && !between) offerRule(message, { concept: said, amount: way }, cat)
      else toast(message)
      if (!another) return onDone()
      // «Guardar y otro»: se queda el tipo, la fecha y la cuenta; lo demás, en blanco y el cursor en el importe.
      setAmount('')
      setReturned(false)
      setConcept('')
      setPickedCategory('')
      setNotes('')
      setShowNotes(false)
      setError(null)
      setInitial(['', '', '', false, from, to].join('\n'))
      amountRef.current?.focus()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const chip = (on: boolean) =>
    clsx(
      'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition',
      on ? 'border-accent-2 bg-accent-2/10 text-ink' : 'border-line text-ink-muted hover:text-ink',
    )

  return (
    <form
      id={FORM_ID}
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
        void save(submitter?.name === 'another')
      }}
    >
      <Segmented<Kind>
        value={kind}
        onChange={(k) => {
          setKind(k)
          setReturned(false)
          setPickedCategory('')
          // Lo que estabas apuntando en una cuenta sigue siendo de ella.
          if (k === 'transfer' && !from && !to) (way > 0 ? setTo : setFrom)(accountOf?.id ?? '')
        }}
        options={KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))}
        className="w-full [&>button]:flex-1"
      />

      <Field label="Importe">
        <input
          ref={amountRef}
          autoFocus
          inputMode="decimal"
          className={clsx('field num h-14 text-3xl', transfer ? 'text-transfer' : way > 0 ? 'text-income' : 'text-expense')}
          placeholder="0,00 €"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </Field>
      {transfer && accounts.length > 0 && (
        <Sides
          accounts={accounts}
          from={from}
          to={to}
          fixed={fromBank ? (current.amount < 0 ? 'from' : 'to') : undefined}
          onChange={(f, t) => {
            setFrom(f)
            setTo(t)
            // Ahorrar o solo cambiar de sitio: lo dicen las cuentas, mientras no elijas otra categoría.
            const plain = [AUTO_CATEGORIES.savings, AUTO_CATEGORIES.ownTransfer].map((a) => findCategory(a, categories))
            if (plain.includes(pickedCategory)) setPickedCategory('')
          }}
        />
      )}
      {transfer && !between && !fromBank && (
        <div className="-mt-1 flex flex-wrap gap-2">
          <button type="button" aria-pressed={!returned} className={chip(!returned)} onClick={() => setReturned(false)}>
            Lo aparto
          </button>
          <button type="button" aria-pressed={returned} className={chip(returned)} onClick={() => setReturned(true)}>
            <Undo2 size={13} className="shrink-0" /> Vuelve
          </button>
        </div>
      )}
      {!transfer && (!fromBank || back) && (
        <div className="-mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          {!fromBank && (
            <button type="button" aria-pressed={back} className={chip(back)} onClick={() => setReturned(!back)}>
              <Undo2 size={13} className="shrink-0" /> {kind === 'expense' ? 'Me lo han devuelto' : 'Lo he devuelto yo'}
            </button>
          )}
          {back && (
            <span className="text-xs text-ink-muted">
              {fromBank && (kind === 'expense' ? 'Este dinero entró en tu cuenta: ' : 'Este dinero salió de tu cuenta: ')}
              {fromBank ? 'aquí resta' : 'Resta'} de lo {kind === 'expense' ? 'gastado' : 'ingresado'}
              {chosen ? ` en ${chosen.name}` : ''}.
            </span>
          )}
        </div>
      )}

      <Field
        label={proposed ? 'Concepto (opcional)' : 'Concepto'}
        hint={recents.length > 0 || transfer ? undefined : 'Lo que pone el ticket: Mercadona, gasolina, cena con…'}
      >
        <input className="field" list="concepts" value={concept} onChange={(e) => setConcept(e.target.value)} placeholder={proposed || '¿En qué ha sido?'} />
        <datalist id="concepts">
          {conceptOptions.map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
      </Field>
      {recents.length > 0 && !between && (
        <div className="-mt-2 flex flex-wrap gap-1.5" aria-label="Recientes">
          {recents.slice(0, 6).map((r) => (
            <button
              type="button"
              key={r.concept}
              onClick={() => {
                setConcept(r.concept)
                setPickedCategory(r.categoryId)
              }}
              className={chip(normalizeKey(concept) === normalizeKey(r.concept))}
            >
              {r.concept}
            </button>
          ))}
        </div>
      )}

      <Field
        group
        label="Categoría"
        hint={
          auto && !categoryId
            ? `Irá a «${auto.name}», que se crea al guardar.`
            : chosen && !pickedCategory && suggested
              ? `Propuesta: ${chosen.name}. Pulsa otra para cambiarla.`
              : undefined
        }
      >
        <div className="flex flex-wrap gap-1.5">
          {chosen && !topCategories.some((c) => c.id === chosen.id) && (
            <span className={chip(true)} style={{ borderColor: chosen.color, background: chosen.color + '26' }}>
              <CategoryIcon name={chosen.icon} size={13} className="shrink-0" />
              {categoryLabel(chosen, categories)}
            </span>
          )}
          {topCategories.map((c) => (
            <button
              type="button"
              key={c.id}
              onClick={() => setPickedCategory(c.id)}
              className={chip(c.id === categoryId)}
              style={c.id === categoryId ? { borderColor: c.color, background: c.color + '26' } : undefined}
            >
              <CategoryIcon name={c.icon} size={13} className="shrink-0" />
              {categoryLabel(c, categories)}
            </button>
          ))}
        </div>
        <CategorySelect className="mt-2" value="" onChange={setPickedCategory} kinds={[kind]} placeholder="Otra categoría…" aria-label="Otra categoría" />
      </Field>
      <Field group label="Fecha">
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" className={chip(date === today())} onClick={() => setDate(today())}>
            Hoy
          </button>
          <button type="button" className={chip(date === yesterday)} onClick={() => setDate(yesterday)}>
            Ayer
          </button>
          <input
            type="date"
            className="field h-8 w-auto py-0 text-xs"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
            aria-label="Otra fecha"
          />
        </div>
      </Field>

      {!transfer &&
        accounts.length > 0 &&
        (accountOf?.bank ? (
          <p className="text-xs text-ink-muted">
            Viene de <b className="text-ink">{accountOf.name}</b> (sincronizado con el banco).
          </p>
        ) : (
          <Field group label="Cuenta" hint="Los bancos conectados traen sus movimientos solos: aquí, los de las demás.">
            <div className="flex flex-wrap gap-1.5">
              <button type="button" className={chip(!accountId)} onClick={() => setAccountId('')}>
                Sin cuenta
              </button>
              {accounts
                .filter((a) => !a.bank && !a.archived)
                .map((a) => (
                  <button type="button" key={a.id} className={chip(accountId === a.id)} onClick={() => setAccountId(a.id)}>
                    <span className="h-2 w-2 rounded-full" style={{ background: a.color }} />
                    {a.name}
                  </button>
                ))}
            </div>
          </Field>
        ))}

      {showNotes ? (
        <Field label="Nota">
          <textarea className="field min-h-16" value={notes} onChange={(e) => setNotes(e.target.value)} autoFocus={!current} />
        </Field>
      ) : (
        <button type="button" className="text-xs font-medium text-accent-2 hover:underline" onClick={() => setShowNotes(true)}>
          ＋ Añadir una nota
        </button>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
    </form>
  )
}

/** «De esta cuenta → a esta otra». Una de las dos puede no estar aquí («otra cuenta»); la del banco que trajo el movimiento (`fixed`) no se cambia. */
function Sides({
  accounts,
  from,
  to,
  fixed,
  onChange,
}: {
  accounts: Account[]
  from: string
  to: string
  fixed?: 'from' | 'to'
  onChange: (from: string, to: string) => void
}) {
  const select = (side: 'from' | 'to') => {
    const value = side === 'from' ? from : to
    // El otro lado de lo que trae un banco, si es otro banco, lo trae él.
    const options = accounts.filter((a) => a.id === value || (!a.archived && !(fixed && a.bank)))
    return (
      <Field label={side === 'from' ? 'De' : 'A'} className="min-w-0 flex-1">
        <select
          className="field"
          value={value}
          disabled={fixed === side}
          onChange={(e) => (side === 'from' ? onChange(e.target.value, to) : onChange(from, e.target.value))}
        >
          <option value="">Otra cuenta</option>
          {options.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      </Field>
    )
  }
  return (
    <div className="flex items-end gap-2">
      {select('from')}
      <Button type="button" variant="ghost" className="w-9 !px-0" disabled={!!fixed} onClick={() => onChange(to, from)} aria-label="Al revés" title="Al revés">
        <ArrowUpDown size={16} className="rotate-90" />
      </Button>
      {select('to')}
    </div>
  )
}

/** La última cuenta elegida al apuntar (en este dispositivo): quien apunta efectivo suele apuntar efectivo. */
function lastAccount(): string {
  try {
    return localStorage.getItem('gastopolis.lastAccount') ?? ''
  } catch {
    return ''
  }
}

function rememberAccount(id: string) {
  try {
    localStorage.setItem('gastopolis.lastAccount', id)
  } catch {
    // Sin almacenamiento: no pasa nada.
  }
}
