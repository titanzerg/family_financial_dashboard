import { vi } from 'vitest'
import { loadState } from '../src/api/finance'

/** Fake supabase client: each table returns rows sliced by .range(), like PostgREST with max_rows. */
function fakeClient(tables: Record<string, unknown[]>, maxRows = 1000) {
  const ranges: Record<string, [number, number][]> = {}
  const orders: Record<string, string[]> = {}
  const from = vi.fn((table: string) => {
    const q = {
      select: () => q,
      order: (col: string) => {
        ;(orders[table] ??= []).push(col)
        return q
      },
      range: (a: number, b: number) => {
        ;(ranges[table] ??= []).push([a, b])
        const rows = (tables[table] ?? []).slice(a, Math.min(b + 1, a + maxRows))
        return Promise.resolve({ data: rows, error: null })
      },
      then: (res: (v: unknown) => unknown) =>
        Promise.resolve({ data: (tables[table] ?? []).slice(0, maxRows), error: null }).then(res),
    }
    return q
  })
  return { client: { from } as never, ranges, orders }
}

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ period: '2026-01', account_id: `acc_${i}` }))

test('loadState pages every table until a short page (no truncation at max_rows)', async () => {
  const { client, ranges } = fakeClient({ balances: rows(2500), periods: [{ period: '2026-01' }] })
  const s = await loadState(client, 1000)
  expect(s.balances).toHaveLength(2500)
  expect(ranges.balances).toEqual([[0, 999], [1000, 1999], [2000, 2999]])
  expect(ranges.periods).toEqual([[0, 999]])
  expect(s.groups).toEqual([])
})

test('an exact multiple of the page size reads one more (empty) page', async () => {
  const { client, ranges } = fakeClient({ balances: rows(4) })
  const s = await loadState(client, 2)
  expect(s.balances).toHaveLength(4)
  expect(ranges.balances).toEqual([[0, 1], [2, 3], [4, 5]])
})

test('pages are ordered deterministically by a unique key', async () => {
  const { client, orders } = fakeClient({})
  await loadState(client, 10)
  expect(orders.balances).toEqual(['period', 'account_id'])
  expect(orders.accounts).toEqual(['sort_order', 'created_at', 'id'])
  expect(orders.account_groups).toEqual(['sort_order', 'code'])
  expect(orders.periods).toEqual(['period'])
  expect(orders.allocations).toEqual(['period'])
})

test('an error on any page is thrown', async () => {
  const from = () => {
    const q = {
      select: () => q,
      order: () => q,
      range: () => Promise.resolve({ data: null, error: { message: 'boom', code: 'X' } }),
    }
    return q
  }
  await expect(loadState({ from } as never, 10)).rejects.toThrow('boom')
})
