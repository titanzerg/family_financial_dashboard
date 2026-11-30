import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { applyChangesRemote, loadState, replaceAllRemote } from './finance'
import { errorMessage } from './errors'
import { applyChanges } from '../core/draft'
import { ValidationError } from '../core/errors'
import type { ChangeSet, FinanceState, OpResult } from '../core/types'
import { useToast } from '../components/Toast'

export interface FinanceApi {
  loadState(): Promise<FinanceState>
  applyChangesRemote(c: ChangeSet): Promise<void>
  replaceAllRemote(s: FinanceState): Promise<void>
}

const defaultApi: FinanceApi = { loadState, applyChangesRemote, replaceAllRemote }
export const financeKey = ['finance'] as const

type OkMsg<T> = string | ((r: T) => string)

interface FinanceValue {
  state: FinanceState | undefined
  isLoading: boolean
  error: unknown
  run<T>(op: (s: FinanceState) => OpResult<T>, okMsg?: OkMsg<T>): Promise<T | undefined>
  replaceAll(s: FinanceState): Promise<boolean>
  pending: boolean
}

const FinanceContext = createContext<FinanceValue | null>(null)

/**
 * Requires an outer QueryClientProvider and ToastProvider (App.tsx provides them);
 * it creates no QueryClient itself. `api` is the injection point for tests.
 */
export function FinanceProvider({ api = defaultApi, children }: { api?: FinanceApi; children: ReactNode }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [pending, setPending] = useState(false)
  const busy = useRef(false)

  const query = useQuery({
    queryKey: financeKey,
    queryFn: () => api.loadState(),
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  })

  const guarded = useCallback(
    async <R,>(fn: () => Promise<R | undefined>): Promise<R | undefined> => {
      if (busy.current) return undefined
      busy.current = true
      setPending(true)
      try {
        return await fn()
      } catch (e) {
        toast.show(e instanceof ValidationError ? e.message : errorMessage(e), true)
        return undefined
      } finally {
        busy.current = false
        setPending(false)
      }
    },
    [toast],
  )

  const run = useCallback(
    <T,>(op: (s: FinanceState) => OpResult<T>, okMsg?: OkMsg<T>) =>
      guarded<T>(async () => {
        const fresh = await api.loadState()
        const { changes, result } = op(fresh) // ValidationError -> caught in guarded
        await api.applyChangesRemote(changes)
        qc.setQueryData(financeKey, applyChanges(fresh, changes))
        void qc.invalidateQueries({ queryKey: financeKey })
        if (okMsg) toast.show(typeof okMsg === 'function' ? okMsg(result) : okMsg)
        return result
      }),
    [api, guarded, qc, toast],
  )

  const replaceAll = useCallback(
    async (s: FinanceState) =>
      (await guarded<boolean>(async () => {
        await api.replaceAllRemote(s)
        qc.setQueryData(financeKey, s)
        void qc.invalidateQueries({ queryKey: financeKey })
        return true
      })) ?? false,
    [api, guarded, qc],
  )

  const value = useMemo<FinanceValue>(
    () => ({ state: query.data, isLoading: query.isLoading, error: query.error, run, replaceAll, pending }),
    [query.data, query.isLoading, query.error, run, replaceAll, pending],
  )
  return <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>
}

export function useFinance(): FinanceValue {
  const ctx = useContext(FinanceContext)
  if (!ctx) throw new Error('useFinance must be used inside FinanceProvider')
  return ctx
}
