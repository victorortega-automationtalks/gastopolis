import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

interface ClassifyPrefs {
  /** Filas ampliadas: todas las categorías que quepan. Se recuerda. */
  wide: boolean
  toggle: () => void
}

export const useClassify = create<ClassifyPrefs>()(
  persist((set) => ({ wide: false, toggle: () => set((s) => ({ wide: !s.wide })) }), {
    name: 'gastopolis.classify',
    storage: createJSONStorage(() => localStorage),
    partialize: ({ wide }) => ({ wide }),
  }),
)
