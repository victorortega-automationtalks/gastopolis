import { useMemo } from 'react'
import { useAccounts, useRawMovements, useSettings } from '../../data/hooks'
import { accountsOverview } from '../../model/accounts'
import { today } from '../../model/period'

/** Las cuentas y su resumen de este mes, con fechas reales. */
export function useOverview() {
  const accounts = useAccounts()
  const { movements } = useRawMovements()
  const { currency } = useSettings()
  const month = today().slice(0, 7)
  return { accounts, ...useMemo(() => accountsOverview(accounts, movements, month, currency), [accounts, movements, month, currency]) }
}
