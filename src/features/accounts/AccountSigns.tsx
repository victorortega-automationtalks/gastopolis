import { X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useAccounts, useCategories, useRawMovements } from '../../data/hooks'
import { reserveCategoryIds } from '../../data/repo'
import { hasSign, readSign, withSign, type AccountDraft } from '../../model/accountDraft'
import { peerOf } from '../../model/accounts'
import { fmtDate } from '../../model/format'
import { bankOf, maskIban } from '../../model/iban'
import type { Account } from '../../model/types'
import { destinations, findLinks, placeName, type Destination } from '../../model/virtual'
import { Button, Field, Money } from '../../ui/components/primitives'

const LINES = 4
const plural = (n: number) => (n === 1 ? '1 traspaso' : `${n.toLocaleString('es-ES')} traspasos`)

/**
 * Qué traspasos de tus bancos son con esta cuenta. Lo normal es marcar en la lista a dónde has mandado ya dinero; también se
 * puede pegar su IBAN o un texto del concepto.
 */
export function AccountSigns({ draft, onChange, account }: { draft: AccountDraft; onChange: (d: AccountDraft) => void; account?: Account }) {
  const { movements } = useRawMovements()
  const accounts = useAccounts()
  const categories = useCategories()
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<string>()
  const [all, setAll] = useState(false)
  const places = useMemo(() => destinations(movements, accounts, categories), [movements, accounts, categories])
  const { ibans, words, links } = draft
  const id = account?.id ?? 'draft'
  const now = useMemo(() => {
    const here = new Set(movements.filter((m) => account && m.accountId === account.id).map((m) => m.id))
    return movements.filter((m) => account && (peerOf(m) === account.id || here.has(m.twinId ?? ''))).length
  }, [movements, account])
  const more = useMemo(() => {
    const me: Account = { id, name: '', kind: 'other', color: '', order: 0, match: { ibans, words } }
    const found = findLinks(movements, [...accounts.filter((a) => a.id !== id), me], reserveCategoryIds(categories)).filter((l) => l.accountId === id)
    return new Set([...links, ...found.map((l) => l.id)]).size
  }, [movements, accounts, categories, id, ibans, words, links])

  const shown = places.filter((p, i) => all || i < LINES || hasSign(draft, p))
  const listed = ({ iban, words: w }: { iban?: string; words?: string }) =>
    shown.some((p) => hasSign({ ...draft, ibans: iban ? [iban] : [], words: w ? [w] : [] }, p))
  const signs = [
    ...ibans.map((iban) => ({ iban, label: [bankOf(iban), maskIban(iban)].filter(Boolean).join(' · ') })),
    ...words.map((w) => ({ words: w, label: `Pone «${w}»` })),
  ].filter((s) => !listed(s))

  const add = () => {
    const sign = readSign(typed)
    if (!sign) return
    if ('error' in sign) return setError(sign.error)
    onChange(withSign(draft, sign))
    setTyped('')
  }
  const toggle = (p: Destination, on: boolean) => onChange({ ...withSign(draft, p, on), name: draft.name.trim() || !on ? draft.name : placeName(p) })

  return (
    <div className="grid grid-cols-1 gap-2">
      <div>
        <h3 className="text-sm font-medium">Traspasos con tus bancos</h3>
        <p className="mt-0.5 text-xs text-ink-muted">
          {places.length
            ? 'Marca cuál es y el saldo cambiará solo con lo que le mandes y lo que vuelva:'
            : 'Di cómo reconocerla y el saldo cambiará solo con lo que le mandes y lo que vuelva.'}
        </p>
      </div>
      {shown.length > 0 && (
        <ul className="divide-y divide-line rounded-xl border border-line">
          {shown.map((p) => (
            <li key={p.key}>
              <label className="flex cursor-pointer items-center gap-3 px-3.5 py-2.5 transition hover:bg-surface-2">
                <input type="checkbox" checked={hasSign(draft, p)} onChange={(e) => toggle(p, e.target.checked)} className="h-4 w-4 shrink-0 accent-accent" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{p.label}</span>
                  <span className="block truncate text-xs text-ink-muted">
                    {[plural(p.ids.length), p.ids.length > 1 ? `el último, ${fmtDate(p.last)}` : fmtDate(p.last), p.holder].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <Money value={Math.abs(p.net)} className="shrink-0 text-sm text-ink-muted" />
              </label>
            </li>
          ))}
        </ul>
      )}
      {shown.length < places.length && (
        <Button type="button" size="sm" variant="ghost" className="justify-self-start" onClick={() => setAll(true)}>
          Ver {places.length - shown.length} más
        </Button>
      )}
      {signs.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {signs.map((s) => (
            <button
              type="button"
              key={s.label}
              onClick={() => onChange(withSign(draft, s, false))}
              aria-label={`Quitar: ${s.label}`}
              className="flex max-w-full items-center gap-1.5 rounded-full border border-accent-2 bg-accent-2/10 px-3 py-1.5 text-xs"
            >
              <span className="truncate">{s.label}</span>
              <X size={12} className="shrink-0" />
            </button>
          ))}
        </div>
      )}
      <Field group label={places.length ? 'O pega su IBAN, o un texto del concepto' : 'Su IBAN, o un texto del concepto'}>
        <div className="flex gap-2">
          <input
            className="field min-w-0 flex-1"
            aria-label="IBAN o texto del concepto"
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value)
              setError(undefined)
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              add()
            }}
            placeholder="ES12 3456… o «hucha»"
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
          />
          <Button type="button" onClick={add} disabled={!typed.trim()}>
            Añadir
          </Button>
        </div>
      </Field>
      {error && <p className="text-xs text-danger">{error}</p>}
      {(ibans.length > 0 || words.length > 0 || links.length > 0 || now > 0) && (
        <p className="text-xs text-ink-muted" aria-live="polite">
          {[
            now > 0 && `${plural(now)} ya ${now === 1 ? 'asociado' : 'asociados'}.`,
            more > 0 && `Al guardar ${more === 1 ? 'se asociará' : 'se asociarán'} ${plural(more)}${now ? ' más' : ''}.`,
          ]
            .filter(Boolean)
            .join(' ') || 'Ninguno de los que hay encaja. Los que lleguen, sí.'}
        </p>
      )}
    </div>
  )
}
