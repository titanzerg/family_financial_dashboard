import { screen } from '@testing-library/react'
import { cloneElement, type ReactElement } from 'react'
import { vi } from 'vitest'
import { createAccount } from '../src/core/accounts'
import { setBalance } from '../src/core/balances'
import { emptyState } from '../src/core/draft'

vi.mock('recharts', async (orig) => {
  const m = await orig<typeof import('recharts')>()
  return { ...m, ResponsiveContainer: ({ children }: { children: ReactElement }) => cloneElement(children, { width: 600, height: 230 } as object) }
})

import DashboardPage from '../src/features/dashboard/DashboardPage'
import { Mem } from './helpers'
import { renderWithFinance } from './renderWithFinance'

describe('DashboardPage', () => {
  it('shows the empty message without data', async () => {
    renderWithFinance(<DashboardPage />, emptyState())
    expect(await screen.findByText(/ยังไม่มียอดที่บันทึก — กรอกยอดในแท็บ/)).toBeInTheDocument()
  })

  it('renders cards in order', async () => {
    const mem = new Mem(emptyState())
    const a = mem.do((s) => createAccount(s, 'ออมทรัพย์', 'B'))
    const b = mem.do((s) => createAccount(s, 'หุ้น', 'C'))
    mem.do((s) => setBalance(s, a, '2026-09', '100'))
    mem.do((s) => setBalance(s, a, '2026-10', '200'))
    mem.do((s) => setBalance(s, b, '2026-09', '50'))
    renderWithFinance(<DashboardPage />, mem.state)
    await screen.findByText(/รวมสินทรัพย์/)
    const ids = [...document.querySelectorAll('[data-card]')].map((e) => e.getAttribute('data-card'))
    expect(ids).toEqual(['notices', 'total', 'lh', 'alloc', 'groups', 'trend', 'accounts'])
    expect(screen.getByRole('link', { name: 'จัดสรรเงินเดือน' })).toHaveAttribute('href', '/alloc/2026-10')
  })
})
