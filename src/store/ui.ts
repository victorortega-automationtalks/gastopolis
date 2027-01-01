import type { Lever } from '../model/lab'
import { create } from 'zustand'
import { DEFAULT_FILTERS, type Filters } from '../model/period'

export type Route =
  | 'inicio'
  | 'ciudad'
  | 'calendario'
  | 'cordillera'
  | 'balanza'
  | 'rio'
  | 'movimientos'
  | 'clasificar'
  | 'cuentas'
  | 'objetivos'
  | 'fugas'
  | 'laboratorio'
  | 'categorias'
  | 'informes'
  | 'ajustes'

export const ROUTES: Route[] = [
  'inicio',
  'ciudad',
  'calendario',
  'cordillera',
  'balanza',
  'rio',
  'movimientos',
  'clasificar',
  'cuentas',
  'objetivos',
  'fugas',
  'laboratorio',
  'categorias',
  'informes',
  'ajustes',
]

function routeFromHash(): Route {
  const h = (typeof location !== 'undefined' ? location.hash : '').replace(/^#\/?/, '') as Route
  return ROUTES.includes(h) ? h : 'inicio'
}

export interface Toast {
  id: number
  text: string
  tone: 'ok' | 'error' | 'info'
  action?: { label: string; run: () => void }
}

interface UIState {
  route: Route
  filters: Filters
  importOpen: boolean
  /** null = cerrado; '' = nuevo; id = editar. */
  editing: string | null
  /** Con qué empezar un movimiento nuevo: la fecha de un día del calendario, la cuenta que se está mirando. */
  draft: { date?: string; accountId?: string }
  /** El movimiento cuya ficha está abierta. */
  viewing: string | null
  toasts: Toast[]
  navigate: (r: Route) => void
  setFilters: (patch: Partial<Filters>) => void
  resetFilters: () => void
  openImport: (open: boolean) => void
  editMovement: (id: string | null, draft?: UIState['draft']) => void
  openMovement: (id: string | null) => void
  toast: (text: string, tone?: Toast['tone'], action?: Toast['action']) => void
  dismissToast: (id: number) => void
  /** Movimiento que se enseña en su sitio de la lista, desde dónde se vino y los filtros que había. */
  focus: { id: string; from: Route; before: Filters; filters: Filters } | null
  showMovement: (id: string) => void
  /** Palanca que otra pantalla manda al Laboratorio (p. ej., «Simular» una suscripción desde Fugas). */
  labSeed: Lever | null
  seedLab: (lever: Lever) => void
  clearLabSeed: () => void
}

let toastSeq = 0

/** Al dejar de enseñar un movimiento, los filtros vuelven a ser los de antes (si no se han tocado mientras). */
const unfocus = (s: Pick<UIState, 'focus' | 'filters'>) => (s.focus ? { focus: null, filters: s.filters === s.focus.filters ? s.focus.before : s.filters } : {})

export const useUI = create<UIState>((set, get) => ({
  route: routeFromHash(),
  filters: DEFAULT_FILTERS,
  importOpen: false,
  editing: null,
  draft: {},
  viewing: null,
  toasts: [],
  navigate: (route) => {
    if (location.hash !== `#/${route}`) location.hash = `/${route}`
    set((s) => ({ route, viewing: null, ...(route === 'movimientos' ? {} : unfocus(s)) }))
  },
  setFilters: (patch) => set({ filters: { ...get().filters, ...patch } }),
  // Con todo el periodo: volver al mes en curso dejaría la pantalla igual de vacía si este mes no hay nada.
  resetFilters: () => set({ filters: { ...DEFAULT_FILTERS, period: { preset: 'all' } } }),
  openImport: (importOpen) => set({ importOpen }),
  editMovement: (editing, draft = {}) => set({ editing, draft }),
  openMovement: (viewing) => set({ viewing }),
  toast: (text, tone = 'ok', action) => {
    const id = ++toastSeq
    set({ toasts: [...get().toasts, { id, text, tone, action }] })
    setTimeout(() => get().dismissToast(id), action ? 7000 : 3500)
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  focus: null,
  showMovement: (id) => {
    const { route: from, filters: before } = get()
    const filters: Filters = { ...DEFAULT_FILTERS, period: { preset: 'all' } }
    set({ focus: { id, from, before, filters }, filters })
    get().navigate('movimientos')
  },
  labSeed: null,
  seedLab: (labSeed) => {
    set({ labSeed })
    get().navigate('laboratorio')
  },
  clearLabSeed: () => set({ labSeed: null }),
}))

if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => useUI.setState((s) => ({ route: routeFromHash(), ...(routeFromHash() === 'movimientos' ? {} : unfocus(s)) })))
}
