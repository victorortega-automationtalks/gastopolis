import { TrendingUp } from 'lucide-react'
import { useMemo } from 'react'
import { useRawMovements, useSettings } from '../../data/hooks'
import { previewDraft, SPANISH_TAX, type AccountDraft } from '../../model/accountDraft'
import { fmtMoney } from '../../model/format'
import { shiftDays, today } from '../../model/period'
import type { Account, Every } from '../../model/types'
import { EVERY_LABEL, forecastPhrase } from '../../model/yield'
import { Field, Switch } from '../../ui/components/primitives'

/** Lo que cambia solo en una cuenta virtual: los intereses que da y la comisión que cobra. */
export function AccountAutomatic({
  draft: d,
  onChange,
  account,
}: {
  draft: AccountDraft
  onChange: (patch: Partial<AccountDraft>) => void
  account?: Account
}) {
  const { movements } = useRawMovements()
  const { currency, locale } = useSettings()
  const now = today()
  const tomorrow = shiftDays(now, -1)
  const phrase = useMemo(() => {
    const f = previewDraft(d, account, movements, now)
    return f && forecastPhrase(f, (v) => fmtMoney(v, { currency, locale }))
  }, [d, account, movements, now, currency, locale])
  const every = (value: Every, set: (e: Every) => void) => (
    <Field label="Cada cuánto">
      <select className="field" value={value} onChange={(e) => set(e.target.value as Every)}>
        {(Object.keys(EVERY_LABEL) as Every[]).map((k) => (
          <option key={k} value={k}>
            {EVERY_LABEL[k]}
          </option>
        ))}
      </select>
    </Field>
  )
  const when = (label: string, value: string, set: (v: string) => void) => (
    <Field label={label}>
      <input type="date" className="field" min={tomorrow} value={value} onChange={(e) => set(e.target.value)} />
    </Field>
  )
  return (
    <div className="divide-y divide-line rounded-xl border border-line [&>*]:px-3.5 [&>*]:py-3">
      <div>
        <Switch
          checked={d.saving}
          onChange={(saving) => onChange({ saving })}
          label="Es para ahorrar"
          hint="Lo que mandas aquí cuenta como ahorro. Si es para el día a día, apágalo."
        />
      </div>
      <div>
        <Switch
          checked={d.earns}
          onChange={(earns) => onChange({ earns })}
          label="Da intereses"
          hint={d.earns ? undefined : 'Se calculan con lo que haya cada día y se apuntan solos.'}
        />
        {d.earns && (
          <div className="fade-in mt-3 grid grid-cols-2 gap-x-3 gap-y-3">
            <Field label="Interés anual, en %">
              <input
                className="field num"
                inputMode="decimal"
                value={d.rate}
                onChange={(e) => onChange({ rate: e.target.value })}
                placeholder="2,5"
                autoFocus={!d.rate}
              />
            </Field>
            {every(d.earnEvery, (earnEvery) => onChange({ earnEvery }))}
            {when('Próximo abono', d.earnOn, (earnOn) => onChange({ earnOn }))}
            <Field label="Retención">
              <select className="field" value={d.tax} onChange={(e) => onChange({ tax: Number(e.target.value) })}>
                {[...new Set([SPANISH_TAX, 0, d.tax])].map((t) => (
                  <option key={t} value={t}>
                    {t ? `${t} %${t === SPANISH_TAX ? ' (España)' : ''}` : 'Ninguna'}
                  </option>
                ))}
              </select>
            </Field>
            <p className="col-span-2 text-xs text-ink-muted">
              Pon el TIN que anuncia tu banco; los de fuera no suelen retener nada. Si un mes no cuadra, corrige ese apunte y se respeta.
            </p>
          </div>
        )}
      </div>
      <div>
        <Switch checked={d.pays} onChange={(pays) => onChange({ pays })} label="Cobra comisión" hint={d.pays ? undefined : 'Se descuenta sola cuando toque.'} />
        {d.pays && (
          <div className="fade-in mt-3 grid grid-cols-2 gap-x-3 gap-y-3">
            <Field label="Cuánto">
              <input
                className="field num"
                inputMode="decimal"
                value={d.fee}
                onChange={(e) => onChange({ fee: e.target.value })}
                placeholder="3,00"
                autoFocus={!d.fee}
              />
            </Field>
            {every(d.payEvery, (payEvery) => onChange({ payEvery }))}
            {when('Próximo cobro', d.payOn, (payOn) => onChange({ payOn }))}
          </div>
        )}
      </div>
      {phrase && (
        <p className="flex items-start gap-2 text-sm" aria-live="polite">
          <TrendingUp size={16} className="mt-0.5 shrink-0 text-income" /> {phrase}
        </p>
      )}
    </div>
  )
}
