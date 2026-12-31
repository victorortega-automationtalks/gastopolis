import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

interface ClassifyPrefs {
  /** Todas las filas abiertas, con las categorías que quepan, o una a una. Se recuerda. */
  wide: boolean
  toggle: () => void
  /** Fila abierta: al volver de ver un movimiento se sigue por donde ibas. Sin decir nada, la primera. */
  open: string | null | undefined
  setOpen: (id: string | null | undefined) => void
  /** Se llega desde el aviso de Inicio: la revisión sale ya abierta y a la vista. */
  review: boolean
}

export const useClassify = create<ClassifyPrefs>()(
  persist(
    (set) => ({
      wide: false,
      toggle: () => set((s) => ({ wide: !s.wide, open: undefined })),
      open: undefined,
      setOpen: (open) => set({ open }),
      review: false,
    }),
    {
      name: 'gastopolis.classify',
      storage: createJSONStorage(() => localStorage),
      partialize: ({ wide }) => ({ wide }),
    },
  ),
)
