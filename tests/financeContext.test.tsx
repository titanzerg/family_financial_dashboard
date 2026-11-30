import { render, screen, waitFor, act } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { vi } from 'vitest'
import { FinanceProvider, useFinance, type FinanceApi } from '../src/api/FinanceContext'
import { ToastProvider } from '../src/components/Toast'
import { emptyState } from '../src/core/draft'
import { emptyChangeSet, type FinanceState, type OpResult } from '../src/core/types'
import { ValidationError } from '../src/core/errors'

const S1: FinanceState = { ...emptyState(), periods: [{ period: '2026-01', created_at: 'a' }] }
const S2: FinanceState = { ...emptyState(), periods: [{ period: '2026-02', created_at: 'b' }] }

type Run = ReturnType<typeof useFinance>['run']
let ctx: ReturnType<typeof useFinance>

function Probe() {
  ctx = useFinance()
  return <div data-testid="periods">{ctx.state?.periods.map((p) => p.period).join(',') ?? 'none'}</div>
}

function setup(api: FinanceApi, initial?: FinanceState) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  if (initial) qc.setQueryData(['finance'], initial)
  render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <FinanceProvider api={api}>
          <Probe />
        </FinanceProvider>
      </ToastProvider>
    </QueryClientProvider>,
  )
  return qc
}

const okOp = (): OpResult<string> => ({
  changes: { ...emptyChangeSet(), delete_periods: ['2026-02'] },
  result: 'done',
})

test('run uses freshly loaded state, not the cached one', async () => {
  const api: FinanceApi = {
    loadState: vi.fn().mockResolvedValue(S2),
    applyChangesRemote: vi.fn().mockResolvedValue(undefined),
    replaceAllRemote: vi.fn().mockResolvedValue(undefined),
  }
  setup(api, S1)
  await waitFor(() => expect(screen.getByTestId('periods')).toHaveTextContent('2026-01'))
  vi.mocked(api.loadState).mockClear()
  const op = vi.fn((_s: FinanceState) => okOp())
  let r: unknown
  await act(async () => {
    r = await (ctx.run as Run)(op, 'สำเร็จ')
  })
  expect(api.loadState).toHaveBeenCalled()
  expect(op).toHaveBeenCalledWith(S2)
  expect(r).toBe('done')
  expect(api.applyChangesRemote).toHaveBeenCalledTimes(1)
  expect(await screen.findByText('สำเร็จ')).toBeInTheDocument()
})

test('run with a failing applyChangesRemote keeps the cache and shows a Thai error', async () => {
  const msg = 'ลบเดือน 2026-01 ไม่ได้ เพราะมีข้อมูลอ้างอิง'
  const api: FinanceApi = {
    loadState: vi.fn().mockResolvedValue(S1),
    applyChangesRemote: vi.fn().mockRejectedValue({ code: 'P0001', message: msg }),
    replaceAllRemote: vi.fn(),
  }
  const qc = setup(api)
  await waitFor(() => expect(screen.getByTestId('periods')).toHaveTextContent('2026-01'))
  let r: unknown = 'x'
  await act(async () => {
    r = await ctx.run(okOp)
  })
  expect(r).toBeUndefined()
  expect(await screen.findByText(msg)).toBeInTheDocument()
  expect(qc.getQueryData(['finance'])).toEqual(S1)
  expect(screen.getByTestId('periods')).toHaveTextContent('2026-01')
})

test('run with ValidationError does not call applyChangesRemote', async () => {
  const api: FinanceApi = {
    loadState: vi.fn().mockResolvedValue(S1),
    applyChangesRemote: vi.fn(),
    replaceAllRemote: vi.fn(),
  }
  setup(api)
  await waitFor(() => expect(screen.getByTestId('periods')).toHaveTextContent('2026-01'))
  let r: unknown = 'x'
  await act(async () => {
    r = await ctx.run((): OpResult<void> => {
      throw new ValidationError('ข้อมูลไม่ถูกต้อง')
    })
  })
  expect(r).toBeUndefined()
  expect(api.applyChangesRemote).not.toHaveBeenCalled()
  expect(await screen.findByText('ข้อมูลไม่ถูกต้อง')).toBeInTheDocument()
})

test('successful run updates the cache with the applied changes', async () => {
  // the server reflects the applied change on the refetch that follows invalidation
  const api: FinanceApi = {
    loadState: vi.fn().mockResolvedValue(S2),
    applyChangesRemote: vi.fn().mockImplementation(async () => {
      vi.mocked(api.loadState).mockResolvedValue(emptyState())
    }),
    replaceAllRemote: vi.fn(),
  }
  const qc = setup(api)
  await waitFor(() => expect(screen.getByTestId('periods')).toHaveTextContent('2026-02'))
  await act(async () => {
    await ctx.run(okOp)
  })
  await waitFor(() => expect((qc.getQueryData(['finance']) as FinanceState).periods).toEqual([]))
})
