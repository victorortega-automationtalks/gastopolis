import clsx from 'clsx'
import { Copy } from 'lucide-react'
import type { Fact } from '../model/facts'
import { copyText } from '../platform'
import { useUI } from '../store/ui'

/** A partir de aquí no cabe al lado de su nombre: va debajo. */
const LONG = 44

/** Filas «dato: valor». Lo que sirve fuera (un IBAN, una referencia) se copia al pulsarlo. */
export function Facts({ facts }: { facts: Fact[] }) {
  const toast = useUI((s) => s.toast)
  const copy = async (f: Fact) => {
    if (await copyText(f.copy!)) toast(`${f.label}: copiado`)
    else toast('No se ha podido copiar', 'error')
  }
  return (
    <dl className="divide-y divide-line text-sm">
      {facts.map((f) => {
        const long = f.value.length > LONG
        return (
          <div key={f.key} className={clsx('min-h-10 gap-4', long ? 'py-2' : 'flex items-center justify-between', !f.copy && 'py-2')}>
            <dt className="shrink-0 text-ink-muted">{f.label}</dt>
            <dd className={clsx('min-w-0 break-words', !long && 'text-right')}>
              {f.copy ? (
                <button
                  type="button"
                  onClick={() => void copy(f)}
                  title="Copiar"
                  className={clsx('inline-flex max-w-full items-center gap-1.5 hover:text-accent-2', long ? 'text-left' : 'text-right')}
                >
                  <span className="min-w-0 break-words">{f.value}</span>
                  <Copy size={13} className="shrink-0 text-ink-faint" />
                </button>
              ) : (
                f.value
              )}
            </dd>
          </div>
        )
      })}
    </dl>
  )
}
