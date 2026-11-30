import type { ReactNode } from 'react'
import { NavLink } from 'react-router-dom'
import { t } from '../strings'

const ITEMS = [
  { to: '/balances', label: t.nav.balances, icon: '฿' },
  { to: '/dashboard', label: t.nav.dashboard, icon: '▤' },
  { to: '/alloc', label: t.nav.alloc, icon: '⇄' },
  { to: '/more', label: t.nav.more, icon: '⋯' },
] as const

/** One nav: a bottom bar below `md`, a top bar at `md` and up. */
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0 md:pt-14">
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-stone-200 bg-stone-50/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:bottom-auto md:top-0 md:border-b md:border-t-0 md:pb-0">
        <div className="mx-auto flex max-w-6xl items-stretch md:h-14 md:items-center md:gap-2 md:px-4">
          <span className="hidden font-semibold text-amber-800 md:mr-6 md:block">{t.appName}</span>
          {ITEMS.map((it) => (
            <NavLink key={it.to} to={it.to}
              className={({ isActive }) =>
                `flex min-h-14 flex-1 flex-col items-center justify-center text-xs md:min-h-0 md:flex-none md:rounded-lg md:px-3 md:py-2 md:text-sm ${
                  isActive ? 'font-semibold text-amber-700 md:bg-amber-100' : 'text-stone-600'}`}>
              <span aria-hidden className="text-lg leading-none md:hidden">{it.icon}</span>
              <span>{it.label}</span>
            </NavLink>
          ))}
        </div>
      </nav>
      <main>{children}</main>
    </div>
  )
}
