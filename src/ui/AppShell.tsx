import clsx from 'clsx'
import { Menu, Plus, Search, Upload, X } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useAccounts, useCategoryMap, useSettings, useUnclassifiedCount } from '../data/hooks'
import { KIND_LABEL_PLURAL } from '../model/defaults'
import { fineChips } from '../model/fineFilter'
import { fmtMoney } from '../model/format'
import { NO_ACCOUNT } from '../model/period'
import { KINDS } from '../model/types'
import { useUI, type Route } from '../store/ui'
import { Button, Modal } from './components/primitives'
import { FiltersButton, KindFilter } from './FiltersButton'
import { EXPLORE_ITEM, EXPLORE_ROUTES, NAV_GROUPS, navItem } from './nav'
import { PeriodPicker } from './PeriodPicker'

function Logo({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <img src="./favicon.svg" alt="" className="h-8 w-8 rounded-lg" />
      {!compact && <span className="font-display text-lg font-bold tracking-tight">Gastópolis</span>}
    </div>
  )
}

function NavButton({ route, onClick, minor }: { route: Route | 'explorar'; onClick?: () => void; minor?: boolean }) {
  const current = useUI((s) => s.route)
  const navigate = useUI((s) => s.navigate)
  const unclassified = useUnclassifiedCount()
  const explore = route === 'explorar'
  const item = explore ? EXPLORE_ITEM : navItem(route)
  const Icon = item.icon
  const active = explore ? EXPLORE_ROUTES.includes(current) : current === route
  const badge = route === 'clasificar' && unclassified > 0 ? unclassified : 0
  return (
    <button
      onClick={() => {
        navigate(explore ? (EXPLORE_ROUTES.includes(current) ? current : 'ciudad') : route)
        onClick?.()
      }}
      aria-current={active ? 'page' : undefined}
      className={clsx(
        'group flex w-full items-center gap-3 rounded-lg px-3 transition',
        minor ? 'py-1.5 text-[13px]' : 'py-2 text-sm',
        active ? 'bg-gradient-to-r from-accent/20 to-accent-2/5 text-ink ring-1 ring-accent/30' : 'text-ink-muted hover:bg-surface-2 hover:text-ink',
      )}
    >
      <Icon size={minor ? 15 : 17} className={clsx(active ? 'text-accent-2' : 'text-ink-faint group-hover:text-ink-muted')} />
      <span className="flex-1 text-left">{item.label}</span>
      {badge > 0 && (
        <span className="num rounded-full bg-accent/20 px-1.5 py-0.5 text-[11px] font-semibold text-accent-2" title={`${badge} sin clasificar`}>
          {badge > 999 ? '999+' : badge}
        </span>
      )}
    </button>
  )
}

function NavList() {
  return (
    <nav className="flex flex-1 flex-col gap-5">
      {NAV_GROUPS.map((g, i) => (
        <div key={g.label ?? i} className={clsx(g.minor && 'mt-auto')}>
          {g.label && <div className="mb-1.5 px-3 text-[11px] font-medium tracking-wider text-ink-faint uppercase">{g.label}</div>}
          <div className="flex flex-col gap-0.5">
            {g.routes.map((r) => (
              <NavButton key={r} route={r} minor={g.minor} />
            ))}
          </div>
        </div>
      ))}
    </nav>
  )
}

/** Pestañas de Explorar: las cuatro vistas del dinero, a un toque. */
function ExploreTabs() {
  const current = useUI((s) => s.route)
  const navigate = useUI((s) => s.navigate)
  return (
    <div className="flex min-w-0 overflow-x-auto rounded-lg border border-line bg-surface p-0.5">
      {EXPLORE_ROUTES.map((r) => {
        const it = navItem(r)
        const Icon = it.icon
        return (
          <button
            key={r}
            onClick={() => navigate(r)}
            title={it.blurb}
            className={clsx(
              // En el móvil caben las cinco sin iconos; con ellos, la última quedaba fuera y no se sabía que existía.
              'flex shrink-0 grow items-center justify-center gap-1.5 rounded-md px-1.5 py-1.5 text-xs font-medium transition md:grow-0 md:px-2.5',
              current === r ? 'bg-surface-2 text-ink shadow-sm ring-1 ring-line-strong' : 'text-ink-muted hover:text-ink',
            )}
          >
            <Icon size={14} className={clsx('max-md:hidden', current === r && 'text-accent-2')} />
            {it.label}
          </button>
        )
      })}
    </div>
  )
}

function SearchBox() {
  const search = useUI((s) => s.filters.search)
  const setFilters = useUI((s) => s.setFilters)
  return (
    <div className="relative min-w-0 flex-1 sm:max-w-64">
      <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-faint" />
      <input value={search} onChange={(e) => setFilters({ search: e.target.value })} placeholder="Buscar concepto, importe…" className="field h-9 pl-9" />
      {search && (
        <button
          onClick={() => setFilters({ search: '' })}
          className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-ink-faint hover:text-ink"
          aria-label="Limpiar búsqueda"
        >
          <X size={14} />
        </button>
      )}
    </div>
  )
}

const ORIGIN_LABEL = { bank: 'Del banco', manual: 'A mano', import: 'Importados', new: 'Nuevo del banco' } as const

/** Los filtros puestos, a la vista y con su ✕: lo que esconde movimientos nunca puede quedar escondido. */
function ActiveFilterChips({ scene }: { scene?: boolean }) {
  const { categoryIds, origin, kinds, accountIds = [], fine } = useUI((s) => s.filters)
  const setFilters = useUI((s) => s.setFilters)
  const catMap = useCategoryMap()
  const accounts = useAccounts()
  const { currency, locale } = useSettings()
  const chips: { key: string; label: string; clear: () => void; narrow?: boolean }[] = []
  // En pantallas anchas el tipo ya se ve en su selector.
  if (!scene && kinds.length < KINDS.length)
    chips.push({ key: 'kinds', label: kinds.map((k) => KIND_LABEL_PLURAL[k]).join(' y '), clear: () => setFilters({ kinds: KINDS }), narrow: true })
  if (origin && origin !== 'all') chips.push({ key: 'origin', label: ORIGIN_LABEL[origin], clear: () => setFilters({ origin: 'all' }) })
  for (const id of accountIds)
    chips.push({
      key: id,
      label: id === NO_ACCOUNT ? 'Sin cuenta' : (accounts.find((a) => a.id === id)?.name ?? 'Cuenta'),
      clear: () => setFilters({ accountIds: accountIds.filter((x) => x !== id) }),
    })
  for (const id of categoryIds)
    chips.push({ key: id, label: catMap.get(id)?.name ?? 'Categoría', clear: () => setFilters({ categoryIds: categoryIds.filter((x) => x !== id) }) })
  const fineOn = fineChips(
    fine,
    (n) => fmtMoney(n, { currency, locale }),
    (id) => catMap.get(id)?.name ?? 'categoría',
  )
  for (const c of fineOn) chips.push({ key: c.key, label: c.label, clear: () => setFilters({ fine: { ...fine, ...c.clear } }) })
  if (!chips.length) return null
  return (
    <div className="flex min-w-0 items-center gap-1.5 max-sm:-mx-4 max-sm:basis-[calc(100%+2rem)] max-sm:overflow-x-auto max-sm:px-4 sm:flex-wrap">
      {chips.map((c) => (
        <button
          key={c.key}
          onClick={c.clear}
          className={clsx(
            'flex max-w-full shrink-0 items-center gap-1.5 rounded-full border border-accent-2/40 bg-accent-2/10 px-2.5 py-1 text-xs hover:border-accent-2',
            c.narrow && 'lg:hidden',
          )}
          aria-label={`Quitar filtro ${c.label}`}
        >
          <span className="truncate">{c.label}</span>
          <X size={12} className="shrink-0" />
        </button>
      ))}
    </div>
  )
}

function TopBar() {
  const route = useUI((s) => s.route)
  const openImport = useUI((s) => s.openImport)
  const editMovement = useUI((s) => s.editMovement)
  const item = navItem(route)
  const explore = EXPLORE_ROUTES.includes(route)
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-canvas/70 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 backdrop-blur-xl sm:px-6">
      <div className="flex items-center gap-3">
        <h1 className="font-display text-xl font-semibold tracking-tight md:text-2xl">{explore ? 'Explorar' : item.label}</h1>
        {explore && (
          <div className="hidden min-w-0 md:block">
            <ExploreTabs />
          </div>
        )}
        <div className="ml-auto flex items-center gap-2">
          <Button variant="ghost" onClick={() => openImport(true)} title="Importar Excel o CSV" aria-label="Importar Excel o CSV">
            <Upload size={16} />
          </Button>
          {/* En el móvil el «+» está en la barra de abajo, donde llega el pulgar. */}
          <Button variant="primary" className="max-md:hidden" onClick={() => editMovement('')} title="Nuevo movimiento">
            <Plus size={16} /> Movimiento
          </Button>
        </div>
      </div>
      {explore && (
        <div className="mt-3 md:hidden">
          <ExploreTabs />
        </div>
      )}
      {item.filters && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <PeriodPicker />
          {!item.scene && <KindFilter className="max-lg:hidden" />}
          <SearchBox />
          <FiltersButton kinds={!item.scene} />
          <ActiveFilterChips scene={item.scene} />
        </div>
      )}
    </header>
  )
}

/** Barra de abajo del móvil: lo de cada día, con «+» en el centro, y «Más» para el resto. */
const BOTTOM_NAV: (Route | 'explorar')[] = ['inicio', 'movimientos', 'explorar']

function BottomNav() {
  const current = useUI((s) => s.route)
  const navigate = useUI((s) => s.navigate)
  const editMovement = useUI((s) => s.editMovement)
  const unclassified = useUnclassifiedCount()
  const [more, setMore] = useState(false)
  const inBar = (r: Route | 'explorar') => BOTTOM_NAV.includes(r)
  const elsewhere = !inBar(current) && !EXPLORE_ROUTES.includes(current)
  const tab = (active: boolean) =>
    clsx('relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 py-1.5 text-[11px]', active ? 'text-accent-2' : 'text-ink-muted')
  const item = (r: Route | 'explorar') => {
    const explore = r === 'explorar'
    const it = explore ? EXPLORE_ITEM : navItem(r)
    const Icon = it.icon
    const active = explore ? EXPLORE_ROUTES.includes(current) : current === r
    return (
      <button
        key={r}
        onClick={() => navigate(explore ? (EXPLORE_ROUTES.includes(current) ? current : 'ciudad') : r)}
        aria-current={active ? 'page' : undefined}
        className={tab(active)}
      >
        <Icon size={20} />
        {it.label}
      </button>
    )
  }
  return (
    <>
      <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-canvas/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden">
        {BOTTOM_NAV.slice(0, 2).map(item)}
        <div className="flex flex-1 items-center justify-center py-1">
          <button
            onClick={() => editMovement('')}
            className="flex h-12 w-14 items-center justify-center rounded-2xl bg-gradient-to-r from-cta-1 to-cta-2 text-white shadow-[0_0_24px_-6px_var(--glow)] active:brightness-95"
            aria-label="Nuevo movimiento"
          >
            <Plus size={24} />
          </button>
        </div>
        {item('explorar')}
        <button onClick={() => setMore(true)} className={tab(elsewhere)} aria-label={unclassified ? `Más, ${unclassified} sin clasificar` : 'Más'}>
          <Menu size={20} />
          Más
          {unclassified > 0 && (
            <span className="num absolute top-0.5 left-1/2 ml-1.5 rounded-full bg-cta-1 px-1 text-[11px] leading-4 font-semibold text-white">
              {unclassified > 99 ? '99+' : unclassified}
            </span>
          )}
        </button>
      </nav>
      <Modal open={more} onClose={() => setMore(false)} title="Más">
        <div className="space-y-4">
          {NAV_GROUPS.map((g, i) => (
            <div key={g.label ?? i}>
              {g.label && <div className="mb-1 px-3 text-[11px] font-medium tracking-wider text-ink-faint uppercase">{g.label}</div>}
              <div className="grid grid-cols-2 gap-1">
                {g.routes
                  .filter((r) => !inBar(r))
                  .map((r) => (
                    <NavButton key={r} route={r} onClick={() => setMore(false)} />
                  ))}
              </div>
            </div>
          ))}
        </div>
      </Modal>
    </>
  )
}

function Toasts() {
  const toasts = useUI((s) => s.toasts)
  const dismiss = useUI((s) => s.dismissToast)
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--bar)+1rem)] z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={clsx(
            'pointer-events-auto flex max-w-md items-center gap-3 rounded-xl border bg-surface-solid px-4 py-2.5 text-sm shadow-2xl',
            t.tone === 'error' ? 'border-danger/50' : t.tone === 'ok' ? 'border-income/40' : 'border-line-strong',
          )}
        >
          <span>{t.text}</span>
          {t.action && (
            <button
              className="font-semibold text-accent-2 hover:underline"
              onClick={() => {
                t.action!.run()
                dismiss(t.id)
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

export function AppShell({ children }: { children: ReactNode }) {
  const route = useUI((s) => s.route)
  const scene = navItem(route).scene
  const main = useRef<HTMLElement>(null)
  // Cada pantalla se abre por arriba: el contenedor es el mismo y conservaba lo bajado en la anterior.
  useLayoutEffect(() => {
    if (main.current) main.current.scrollTop = 0
  }, [route])
  return (
    <div className="flex h-full">
      <aside className="hidden w-60 shrink-0 flex-col gap-6 border-r border-line bg-canvas-2/40 p-4 md:flex">
        <Logo />
        <NavList />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main
          ref={main}
          className={clsx('min-h-0 flex-1', scene ? 'relative overflow-hidden' : 'overflow-y-auto px-4 py-5 pb-[calc(var(--bar)+2rem)] sm:px-6 md:pb-8')}
        >
          {children}
        </main>
      </div>
      <BottomNav />
      <Toasts />
    </div>
  )
}
