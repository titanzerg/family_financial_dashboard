import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { vi } from 'vitest'

const signOut = vi.fn().mockResolvedValue({ error: null })
const getSession = vi.fn(() =>
  Promise.resolve({ data: { session: { user: { id: 'u1', email: 'stranger@example.com' } } } }))
vi.mock('../src/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: () => getSession(),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
      signOut: () => signOut(),
    },
    from: () => ({ select: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }),
  },
}))

import { AuthProvider } from '../src/auth/AuthProvider'
import { RequireAuth } from '../src/auth/RequireAuth'

test('signed-in user not in allowed_emails sees the no-access screen with a sign-out button', async () => {
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <AuthProvider>
          <RequireAuth>
            <div>secret</div>
          </RequireAuth>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  expect(await screen.findByText('บัญชีนี้ไม่ได้รับอนุญาตให้เข้าถึงข้อมูล')).toBeInTheDocument()
  expect(screen.getByText('stranger@example.com')).toBeInTheDocument()
  expect(screen.queryByText('secret')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'ออกจากระบบ' }))
  expect(signOut).toHaveBeenCalled()
})

test('a failing getSession does not hang on loading: treated as signed out', async () => {
  getSession.mockRejectedValueOnce(new Error('storage blocked'))
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<div>login page</div>} />
            <Route path="*" element={<RequireAuth><div>secret</div></RequireAuth>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  expect(await screen.findByText('login page')).toBeInTheDocument()
  expect(warn).toHaveBeenCalled()
  warn.mockRestore()
})
