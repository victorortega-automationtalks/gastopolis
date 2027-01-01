import { useEffect, useMemo, useState } from 'react'
import { useLoadedAccounts, useRawMovements, useSettings } from '../../data/hooks'
import { settleAccounts } from '../../data/repo'
import { fmtMoney } from '../../model/format'
import { today } from '../../model/period'
import { postedPhrase, settle } from '../../model/yield'
import { useUI } from '../../store/ui'

const CHECK_EVERY = 15 * 60_000

/** Hoy, aunque la app se quede abierta: cambia de día al volver a ella o, como mucho, un cuarto de hora después. */
function useToday(): string {
  const [day, setDay] = useState(today)
  useEffect(() => {
    const check = () => setDay(today())
    const t = setInterval(check, CHECK_EVERY)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])
  return day
}

/**
 * Los intereses y las comisiones de las cuentas virtuales, al día: se apuntan el día que tocan (o al abrir la app, si ya ha
 * pasado) y se corrigen si cambia algo de aquellos días: un traspaso que llega tarde, una copia restaurada…
 */
export function useSettle() {
  const { movements, loading } = useRawMovements()
  const accounts = useLoadedAccounts()
  const { currency, locale } = useSettings()
  const toast = useUI((s) => s.toast)
  const now = useToday()
  const pending = useMemo(() => !loading && !!accounts?.some((a) => settle(a, movements, now)), [loading, accounts, movements, now])
  useEffect(() => {
    if (!pending) return
    void settleAccounts().then((posted) => {
      if (posted.length) toast(postedPhrase(posted, (v) => fmtMoney(v, { currency, locale })))
    })
    // También si cambian mientras tanto: lo ya apuntado no se repite.
  }, [pending, accounts, movements, toast, currency, locale])
}
