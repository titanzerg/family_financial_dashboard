import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import type { ReactNode } from 'react'
import { AuthProvider } from './auth/AuthProvider'
import { RequireAuth } from './auth/RequireAuth'
import LoginPage from './auth/LoginPage'
import { FinanceProvider } from './api/FinanceContext'
import { ToastProvider } from './components/Toast'
import { ConfirmProvider } from './components/ConfirmDialog'
import { CenteredMessage } from './components/CenteredMessage'
import Layout from './components/Layout'
import BalancesPage from './features/balances/BalancesPage'
import MorePage from './features/more/MorePage'
import AccountsPage from './features/more/AccountsPage'
import AllocationPage from './features/allocation/AllocationPage'
import DashboardPage from './features/dashboard/DashboardPage'
import { t } from './strings'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: true, staleTime: 10_000 },
    mutations: { retry: 0 },
  },
})

// FinanceProvider sits inside RequireAuth so it only fetches for allowed users.
const guard = (el: ReactNode) => (
  <RequireAuth>
    <FinanceProvider>
      <Layout>{el}</Layout>
    </FinanceProvider>
  </RequireAuth>
)

/** Screens built in later tasks. */
const Wip = () => <CenteredMessage>{t.wip}</CenteredMessage>

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <AuthProvider>
          <ToastProvider>
            <ConfirmProvider>
              <Routes>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/" element={<Navigate to="/balances" replace />} />
                <Route path="/balances" element={guard(<BalancesPage />)} />
                <Route path="/dashboard" element={guard(<DashboardPage />)} />
                <Route path="/alloc/:period?" element={guard(<AllocationPage />)} />
                <Route path="/more" element={guard(<MorePage />)} />
                <Route path="/more/accounts" element={guard(<AccountsPage />)} />
                <Route path="/more/backup" element={guard(<Wip />)} />
                <Route path="*" element={<Navigate to="/balances" replace />} />
              </Routes>
            </ConfirmProvider>
          </ToastProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  )
}
