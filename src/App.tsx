import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import type { ReactNode } from 'react'
import { AuthProvider } from './auth/AuthProvider'
import { RequireAuth } from './auth/RequireAuth'
import LoginPage from './auth/LoginPage'
import { FinanceProvider } from './api/FinanceContext'
import { ToastProvider } from './components/Toast'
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
    <FinanceProvider>{el}</FinanceProvider>
  </RequireAuth>
)

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <AuthProvider>
          <ToastProvider>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/" element={guard(<div>{t.appName}</div>)} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </ToastProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  )
}
