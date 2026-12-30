import { useSyncExternalStore } from 'react'

const QUERY = '(max-width: 639px)'

/** Pantalla estrecha (móvil): el mismo corte que `sm:` de Tailwind, para lo que cambia de estructura y no solo de estilo. */
export function useCompact(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = matchMedia(QUERY)
      mq.addEventListener('change', cb)
      return () => mq.removeEventListener('change', cb)
    },
    () => matchMedia(QUERY).matches,
  )
}
