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

const BUSY_MSG = 'กำลังบันทึกรายการก่อนหน้า กรุณารอสักครู่แล้วลองใหม่'

const FinanceContext = createContext<FinanceValue | null>(null)

/**
 * Requires an outer QueryClientProvider and ToastProvider (App.tsx provides them);
 * it creates no QueryClient itself. `api` is the injection point for tests.
 */
export function FinanceProvider({ api = defaultApi, children }: { api?: FinanceApi; children: ReactNode }) {
  const qc = useQueryClient()
  const toast = useToast()
  // Writes run one at a time, in call order: a write that arrives while another is in flight
  // waits for it (each still loads fresh state), so quick successive edits are all saved.
  const [pending, setPending] = useState(false)
  const queued = useRef(0) // writes started or waiting
  const tail = useRef<Promise<unknown>>(Promise.resolve())

  const query = useQuery({
    queryKey: financeKey,
    queryFn: () => api.loadState(),
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  })

  const enqueue = useCallback(
    <R,>(fn: () => Promise<R | undefined>): Promise<R | undefined> => {
      queued.current += 1
      setPending(true)
      const job = tail.current.then(async () => {
        try {
          return await fn()
        } catch (e) {
          toast.show(e instanceof ValidationError ? e.message : errorMessage(e), true)
          return undefined
        } finally {
          queued.current -= 1
          if (queued.current === 0) setPending(false)
        }
      })
      tail.current = job
      return job
    },
    [toast],
  )

  const run = useCallback(
    <T,>(op: (s: FinanceState) => OpResult<T>, okMsg?: OkMsg<T>) =>
      enqueue<T>(async () => {
        const fresh = await api.loadState()
        const { changes, result } = op(fresh) // ValidationError -> caught in enqueue
        await api.applyChangesRemote(changes)
        qc.setQueryData(financeKey, applyChanges(fresh, changes))
        void qc.invalidateQueries({ queryKey: financeKey })
        if (okMsg) toast.show(typeof okMsg === 'function' ? okMsg(result) : okMsg)
        return result
      }),
    [api, enqueue, qc, toast],
  )

  // Replacing everything is refused (not queued) while other writes are pending: the queued
  // edits were made against the data being replaced.
  const replaceAll = useCallback(
    async (s: FinanceState) => {
      if (queued.current > 0) {
        toast.show(BUSY_MSG, true)
        return false
      }
      return (await enqueue<boolean>(async () => {
        await api.replaceAllRemote(s)
        qc.setQueryData(financeKey, s)
        void qc.invalidateQueries({ queryKey: financeKey })
        return true
      })) ?? false
    },
    [api, enqueue, qc, toast],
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
