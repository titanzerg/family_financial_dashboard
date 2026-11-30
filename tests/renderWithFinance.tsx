import { render } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router-dom'
import type { ReactElement } from 'react'
import { vi } from 'vitest'
import { FinanceProvider, type FinanceApi } from '../src/api/FinanceContext'
import { ToastProvider } from '../src/components/Toast'
import { ConfirmProvider } from '../src/components/ConfirmDialog'
import type { ChangeSet, FinanceState } from '../src/core/types'
import { Mem } from './helpers'

/** Shows the current router location so tests can assert on navigation. */
function LocationProbe() {
  const loc = useLocation()
  return <div data-testid="location" hidden>{loc.pathname + loc.search}</div>
}

/**
 * Renders `ui` inside MemoryRouter + QueryClient + Toast + Confirm + FinanceProvider with an
 * in-memory fake api backed by `Mem` (writes persist, so refetches see them).
 */
export function renderWithFinance(ui: ReactElement, state: FinanceState, opts: { route?: string } = {}) {
  const mem = new Mem(state)
  const api = {
    loadState: vi.fn(async () => mem.state),
    applyChangesRemote: vi.fn(async (c: ChangeSet) => {
      mem.apply(c)
    }),
    replaceAllRemote: vi.fn(async (s: FinanceState) => {
      mem.state = s
    }),
  } satisfies FinanceApi
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[opts.route ?? '/']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <ToastProvider>
          <ConfirmProvider>
            <FinanceProvider api={api}>
              {ui}
              <LocationProbe />
            </FinanceProvider>
          </ConfirmProvider>
        </ToastProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  return { mem, api, qc, view }
}
