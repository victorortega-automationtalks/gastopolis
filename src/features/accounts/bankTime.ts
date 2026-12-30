import { useEffect, useState } from 'react'

export const ago = (ms: number) => {
  const min = Math.round((Date.now() - ms) / 60_000)
  if (min < 1) return 'ahora mismo'
  if (min < 60) return `hace ${min} min`
  const h = Math.round(min / 60)
  return h < 48 ? `hace ${h} h` : `hace ${Math.round(h / 24)} días`
}

const hour = (ms: number) => new Date(ms).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })

/** Cuándo se puede volver a sincronizar a mano: «mañana a las 10:30» u «hoy a las 22:00». */
export const nextManual = (ms: number, now: number) => `${new Date(ms).toDateString() === new Date(now).toDateString() ? 'hoy' : 'mañana'} a las ${hour(ms)}`

/** La hora, al minuto: para que los botones de sincronizar se reactiven solos. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  return now
}
