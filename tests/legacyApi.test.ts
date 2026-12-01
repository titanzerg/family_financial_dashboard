import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as accounts from '../src/core/accounts'
import * as allocation from '../src/core/allocation'
import * as backup from '../src/core/backup'
import * as balances from '../src/core/balances'
import { emptyState } from '../src/core/draft'
import type { ChangeSet, FinanceState } from '../src/core/types'
import { createLegacyApi, type LegacyDeps } from '../src/legacy/api'
import fixture from './fixtures/legacy-state.json'
import { Mem, NOW } from './helpers'

// Every exported core op becomes a spy that still runs the real code.
const { spyAll } = vi.hoisted(() => ({
  spyAll: async (load: () => Promise<Record<string, unknown>>) => {
    const mod = await load()
    return Object.fromEntries(Object.entries(mod).map(([k, v]) =>
      [k, typeof v === 'function' && /^[a-z]/.test(k) ? vi.fn(v as (...a: unknown[]) => unknown) : v]))
  },
}))
vi.mock('../src/core/accounts', (orig) => spyAll(orig as () => Promise<Record<string, unknown>>))
vi.mock('../src/core/balances', (orig) => spyAll(orig as () => Promise<Record<string, unknown>>))
vi.mock('../src/core/allocation', (orig) => spyAll(orig as () => Promise<Record<string, unknown>>))
vi.mock('../src/core/backup', (orig) => spyAll(orig as () => Promise<Record<string, unknown>>))

type Api = (method: string, url: string, body?: unknown) => Promise<unknown>

let mem: Mem
let deps: LegacyDeps & {
  loadState: ReturnType<typeof vi.fn>; applyChangesRemote: ReturnType<typeof vi.fn>
  replaceAllRemote: ReturnType<typeof vi.fn>
}
let api: Api

function makeDeps(m: Mem) {
  return {
    loadState: vi.fn(async () => structuredClone(m.state)),
    applyChangesRemote: vi.fn(async (c: ChangeSet) => {
      m.apply(structuredClone(c))
    }),
    replaceAllRemote: vi.fn(async (s: FinanceState) => {
      m.state = structuredClone(s)
    }),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mem = new Mem(emptyState())
  deps = makeDeps(mem)
  api = createLegacyApi(deps)
})

const ANY = expect.anything()

/** The AllocBase setup (the removed Python tests/test_core.py) through the adapter. Returns ids in creation order. */
async function buildAllocBase(): Promise<string[]> {
  const ids: string[] = []
  for (const [name, g] of [['กสิกร พี่สัก เงินเดือน', 'A'], ['กรุงเทพ พี่สัก', 'A'], ['กสิกร พี่สัก ไว้ใช้', 'A'],
    ['กสิกร แวร์ ไว้ใช้', 'A'], ['เงินเก็บ', 'B'], ['gold now', 'C'], ['LH', 'D']]) {
    ids.push(((await api('POST', '/api/accounts', { name, group_code: g })) as { id: string }).id)
  }
  const [sal, a1, a2, a3, save, gold, lh] = ids
  for (const [aid, role] of [[sal, 'SAL'], [a1, 'A1'], [a2, 'A2'], [a3, 'A3'], [lh, 'LH']]) {
    await api('PATCH', `/api/accounts/${aid}`, { role })
  }
  for (const [aid, amt] of [[sal, '1000'], [a1, '147000'], [a2, '36600'], [a3, '24000'],
    [save, '114000'], [gold, '212500'], [lh, '317000']]) {
    await api('PUT', '/api/balances', { account_id: aid, period: '2026-10', amount: amt })
  }
  return ids
}
const INPUTS = { salary: '135000', a2: '5600', a3: '4000' }

const TS_KEYS = new Set(['created_at', 'updated_at', 'confirmed_at'])
function blankTimestamps(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(blankTimestamps)
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, TS_KEYS.has(k) ? '<ts>' : blankTimestamps(x)]))
  }
  return v
}

describe('GET /api/state', () => {
  it('matches the Python get_state fixture', async () => {
    const ids = await buildAllocBase()
    await api('POST', '/api/allocations/2026-11/confirm', { inputs: INPUTS })
    ids.push(((await api('POST', '/api/accounts', { name: 'บัญชีใหม่', group_code: 'B', note: 'ยังไม่มียอด' })) as
      { id: string }).id)
    await api('POST', '/api/periods', { period: '2026-12', carry_groups: ['C'] })

    const state = await api('GET', '/api/state') as typeof fixture
    // balances are ordered by period, then account id (as list_balances)
    const key = (b: { period: string; account_id: string }) => `${b.period} ${b.account_id}`
    expect(state.balances.map(key)).toEqual(state.balances.map(key).sort())
    // Python ids are acc_000000000001… in creation order; map ours onto them.
    let json = JSON.stringify(state)
    ids.forEach((id, i) => {
      json = json.split(id).join(`acc_${String(i + 1).padStart(12, '0')}`)
    })
    const got = JSON.parse(json) as typeof fixture
    // ids changed, so re-sort balances the same way before comparing
    got.balances.sort((x, y) => (key(x) < key(y) ? -1 : 1))
    expect(got.periods).toEqual(['2026-10', '2026-11', '2026-12'])
    expect(got.balances.length).toBeGreaterThan(0)
    for (const b of got.balances) expect(typeof b.is_carried).toBe('boolean')
    expect(blankTimestamps(got)).toEqual(blankTimestamps(fixture))
  })
})

describe('routes', () => {
  let ids: string[]
  beforeEach(async () => {
    ids = await buildAllocBase()
    vi.clearAllMocks()
  })

  it('POST /api/accounts → createAccount, {id}', async () => {
    const r = await api('POST', '/api/accounts', { name: 'ใหม่', group_code: 'B', note: 'n' })
    expect(accounts.createAccount).toHaveBeenCalledWith(ANY, 'ใหม่', 'B', 'n')
    expect(r).toEqual({ id: expect.stringMatching(/^acc_[0-9a-f]{12}$/) })
    expect(mem.state.accounts.find((a) => a.id === (r as { id: string }).id)!.note).toBe('n')
    expect(deps.applyChangesRemote).toHaveBeenCalledTimes(1)
  })

  it('PATCH /api/accounts/:id → updateAccount, account', async () => {
    const r = await api('PATCH', `/api/accounts/${ids[4]}`, { name: 'เงินเก็บ 2' })
    expect(accounts.updateAccount).toHaveBeenCalledWith(ANY, ids[4], { name: 'เงินเก็บ 2' })
    expect(r).toMatchObject({ id: ids[4], name: 'เงินเก็บ 2', group_code: 'B', is_active: true })
    expect(mem.state.accounts.find((a) => a.id === ids[4])!.name).toBe('เงินเก็บ 2')
  })

  it('POST /api/accounts/:id/move → moveAccount, {ok:true}', async () => {
    const r = await api('POST', `/api/accounts/${ids[1]}/move`, { direction: 'up' })
    expect(accounts.moveAccount).toHaveBeenCalledWith(ANY, ids[1], 'up')
    expect(r).toEqual({ ok: true })
    expect(mem.state.accounts.find((a) => a.id === ids[1])!.sort_order).toBe(1)
  })

  it('POST /api/groups → createGroup, {code}', async () => {
    const r = await api('POST', '/api/groups', { name: 'กลุ่มใหม่', note: 'x' })
    expect(accounts.createGroup).toHaveBeenCalledWith(ANY, 'กลุ่มใหม่', 'x')
    expect(r).toEqual({ code: expect.stringMatching(/^G[0-9a-f]{8}$/) })
    expect(mem.state.groups.some((g) => g.code === (r as { code: string }).code)).toBe(true)
  })

  it('PATCH /api/groups/:code → updateGroup, group', async () => {
    const r = await api('PATCH', '/api/groups/B', { description: 'หมายเหตุ' })
    expect(accounts.updateGroup).toHaveBeenCalledWith(ANY, 'B', { description: 'หมายเหตุ' })
    expect(r).toMatchObject({ code: 'B', description: 'หมายเหตุ' })
  })

  it('POST /api/groups/:code/move → moveGroup, {ok:true}', async () => {
    const r = await api('POST', '/api/groups/B/move', { direction: 'down' })
    expect(accounts.moveGroup).toHaveBeenCalledWith(ANY, 'B', 'down')
    expect(r).toEqual({ ok: true })
    expect(mem.state.groups.find((g) => g.code === 'B')!.sort_order).toBe(3)
  })

  it('POST /api/periods → addPeriod, {period, carried}', async () => {
    const r = await api('POST', '/api/periods', { period: '2026-11', carry_groups: ['A', 'B'] })
    expect(balances.addPeriod).toHaveBeenCalledWith(ANY, '2026-11', ['A', 'B'])
    expect(r).toEqual({ period: '2026-11', carried: 5 })
    const r2 = await api('POST', '/api/periods', { period: '2026-12' })
    expect(balances.addPeriod).toHaveBeenLastCalledWith(ANY, '2026-12', [])
    expect(r2).toEqual({ period: '2026-12', carried: 0 })
  })

  it('DELETE /api/periods/:p → deletePeriod, {ok:true}', async () => {
    await api('POST', '/api/periods', { period: '2026-12' })
    const r = await api('DELETE', '/api/periods/2026-12')
    expect(balances.deletePeriod).toHaveBeenCalledWith(ANY, '2026-12')
    expect(r).toEqual({ ok: true })
    expect(mem.state.periods.map((p) => p.period)).toEqual(['2026-10'])
  })

  it('POST /api/periods/:p/carry → carryForward, {carried}', async () => {
    await api('POST', '/api/periods', { period: '2026-11' })
    const r = await api('POST', '/api/periods/2026-11/carry', {})
    expect(balances.carryForward).toHaveBeenCalledWith(ANY, '2026-11', undefined)
    expect(r).toEqual({ carried: 7 })
    await api('POST', '/api/periods', { period: '2026-12' })
    const r2 = await api('POST', '/api/periods/2026-12/carry', { account_ids: [ids[0]] })
    expect(balances.carryForward).toHaveBeenLastCalledWith(ANY, '2026-12', [ids[0]])
    expect(r2).toEqual({ carried: 1 })
  })

  it('PUT /api/balances with amount → setBalance, {ok, value, propagated}', async () => {
    await api('PUT', '/api/balances', { account_id: ids[4], period: '2026-10', note: 'n1', amount: '114000' })
    const r = await api('PUT', '/api/balances', { account_id: ids[4], period: '2026-10', amount: '1,500' })
    // no 'note' key → keep the existing note
    expect(balances.setBalance).toHaveBeenLastCalledWith(ANY, ids[4], '2026-10', '1,500', null, true)
    expect(r).toEqual({
      ok: true,
      value: expect.objectContaining({ account_id: ids[4], period: '2026-10', amount_satang: 150000, note: 'n1' }),
      propagated: [],
    })
    expect(balances.setBalance).toHaveBeenNthCalledWith(1, ANY, ids[4], '2026-10', '114000', 'n1', false)
  })

  it('PUT /api/balances with note only → setBalanceNote, {ok:true}', async () => {
    const r = await api('PUT', '/api/balances', { account_id: ids[4], period: '2026-10', note: 'หมายเหตุ' })
    expect(balances.setBalanceNote).toHaveBeenCalledWith(ANY, ids[4], '2026-10', 'หมายเหตุ')
    expect(balances.setBalance).not.toHaveBeenCalled()
    expect(r).toEqual({ ok: true })
    expect(mem.state.balances.find((b) => b.account_id === ids[4])!.note).toBe('หมายเหตุ')
  })

  it('POST /api/allocations/:p/preview → previewAllocation, preview (no write)', async () => {
    const r = await api('POST', '/api/allocations/2026-11/preview', { inputs: INPUTS }) as
      { calc: { complete: boolean }; rows: unknown[]; confirmed: boolean }
    expect(allocation.previewAllocation).toHaveBeenCalledWith(ANY, '2026-11', INPUTS)
    expect(r.calc.complete).toBe(true)
    expect(r.rows).toHaveLength(7)
    expect(r.confirmed).toBe(false)
    expect(deps.applyChangesRemote).not.toHaveBeenCalled()
  })

  it('POST /api/allocations/:p/confirm → confirmAllocation, {period, written, propagated}', async () => {
    const r = await api('POST', '/api/allocations/2026-11/confirm',
      { inputs: INPUTS, balances: { [ids[4]]: '115000' }, accept_negative: false }) as Record<string, unknown>
    expect(allocation.confirmAllocation).toHaveBeenCalledWith(ANY, '2026-11', INPUTS, { [ids[4]]: '115000' }, false)
    expect(Object.keys(r).sort()).toEqual(['period', 'propagated', 'written'])
    expect(r.period).toBe('2026-11')
    expect(r.written).toHaveLength(7)
    expect(mem.state.allocations.map((a) => a.period)).toEqual(['2026-11'])
  })

  it('DELETE /api/allocations/:p → deleteAllocation, {ok:true}', async () => {
    await api('POST', '/api/allocations/2026-11/confirm', { inputs: INPUTS })
    const r = await api('DELETE', '/api/allocations/2026-11')
    expect(allocation.deleteAllocation).toHaveBeenCalledWith(ANY, '2026-11')
    expect(r).toEqual({ ok: true })
    expect(mem.state.allocations).toEqual([])
  })

  it('POST /api/restore → restoreJson + replaceAllRemote, counts', async () => {
    const file = backup.exportJson(mem.state, NOW)
    mem.state = emptyState()
    const r = await api('POST', '/api/restore', file)
    expect(backup.restoreJson).toHaveBeenCalledWith(file)
    expect(r).toEqual({ accounts: 7, periods: 1, balances: 7 })
    expect(deps.replaceAllRemote).toHaveBeenCalledTimes(1)
    expect(deps.applyChangesRemote).not.toHaveBeenCalled()
    expect(mem.state.accounts).toHaveLength(7)
  })

  it('GET /api/state reads fresh state every time', async () => {
    mem.state = emptyState()
    const r = await api('GET', '/api/state') as { accounts: unknown[] }
    expect(r.accounts).toEqual([])
    expect(deps.loadState).toHaveBeenCalledTimes(1)
  })
})

describe('errors and ordering', () => {
  it('preview never calls applyChangesRemote', async () => {
    await buildAllocBase()
    deps.applyChangesRemote.mockClear()
    await api('POST', '/api/allocations/2026-11/preview', { inputs: INPUTS })
    await api('POST', '/api/allocations/2026-11/preview', { inputs: { salary: 'x' } }).catch(() => undefined)
    expect(deps.applyChangesRemote).not.toHaveBeenCalled()
  })

  it('a core ValidationError rejects with its Thai message', async () => {
    await buildAllocBase()
    deps.applyChangesRemote.mockClear()
    const p = api('DELETE', '/api/periods/2026-10')
    await expect(p).rejects.toThrow('ลบเดือน 2026-10 ไม่ได้ เพราะมียอดบันทึกอยู่ 7 รายการ (ลบได้เฉพาะเดือนที่ว่าง)')
    await expect(p).rejects.toMatchObject({ name: 'Error' })
    expect(deps.applyChangesRemote).not.toHaveBeenCalled()
  })

  it('a remote failure rejects with errorMessage(e); a second call still works', async () => {
    deps.applyChangesRemote.mockRejectedValueOnce({ code: 'P0001', message: 'X' })
    const p = api('POST', '/api/accounts', { name: 'a', group_code: 'A' })
    await expect(p).rejects.toThrow(/^X$/)
    await expect(p).rejects.toBeInstanceOf(Error)
    const r = await api('POST', '/api/accounts', { name: 'b', group_code: 'A' })
    expect(r).toEqual({ id: expect.any(String) })
    expect(mem.state.accounts.map((a) => a.name)).toEqual(['b'])
  })

  it('a failing load rejects with errorMessage(e)', async () => {
    deps.loadState.mockRejectedValueOnce({ code: 'P0001', message: 'โหลดไม่ได้' })
    await expect(api('GET', '/api/state')).rejects.toThrow('โหลดไม่ได้')
  })

  it('three PUT /api/balances fired without awaiting are applied in order, each on fresh state', async () => {
    const [sal] = await buildAllocBase()
    deps.loadState.mockClear()
    const seen: number[] = []
    deps.applyChangesRemote.mockImplementation(async (c: ChangeSet) => {
      await new Promise((r) => setTimeout(r, 5))
      seen.push(c.upsert_balances[0].amount_satang)
      mem.apply(structuredClone(c))
    })
    const ps = ['1', '2', '3'].map((amount) =>
      api('PUT', '/api/balances', { account_id: sal, period: '2026-10', amount }))
    const rs = await Promise.all(ps)
    expect(seen).toEqual([100, 200, 300])
    expect(deps.loadState).toHaveBeenCalledTimes(3)
    expect(rs.map((r) => (r as { value: { amount_satang: number } }).value.amount_satang)).toEqual([100, 200, 300])
    expect(mem.state.balances.find((b) => b.account_id === sal)!.amount_satang).toBe(300)
  })

  it('a rejected call does not block the queue', async () => {
    const ps = [
      api('DELETE', '/api/periods/2026-01'),
      api('POST', '/api/accounts', { name: 'a', group_code: 'A' }),
    ]
    await expect(ps[0]).rejects.toThrow('ไม่พบเดือน 2026-01')
    await expect(ps[1]).resolves.toEqual({ id: expect.any(String) })
  })

  it('restore with an invalid file rejects and never calls replaceAllRemote', async () => {
    await expect(api('POST', '/api/restore', { format: 'nope' }))
      .rejects.toThrow('ไฟล์ไม่ใช่ไฟล์สำรองข้อมูลของโปรแกรมนี้')
    expect(deps.replaceAllRemote).not.toHaveBeenCalled()
  })

  it('restore with a valid file calls replaceAllRemote once and returns counts', async () => {
    await buildAllocBase()
    const file = backup.exportJson(mem.state, NOW)
    const r = await api('POST', '/api/restore', file)
    expect(r).toEqual({ accounts: 7, periods: 1, balances: 7 })
    expect(deps.replaceAllRemote).toHaveBeenCalledTimes(1)
  })

  it("unknown route rejects with 'not found'", async () => {
    await expect(api('GET', '/api/audit')).rejects.toThrow(/^not found$/)
    await expect(api('POST', '/api/backup')).rejects.toThrow(/^not found$/)
    await expect(api('GET', '/api/backups')).rejects.toThrow(/^not found$/)
    await expect(api('PATCH', '/api/state')).rejects.toThrow(/^not found$/)
    await expect(api('POST', '/api/accounts/x/y')).rejects.toThrow(/^not found$/)
    expect(deps.loadState).not.toHaveBeenCalled()
  })

  it('wraps unexpected internal errors with a Thai message', async () => {
    vi.mocked(balances.setBalance).mockImplementationOnce(() => { throw new TypeError('boom') })
    const err = await api('PUT', '/api/balances', { account_id: 1, period: '2026-10', amount: '1' })
      .catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).not.toBe('boom')
    expect((err as Error).message).toMatch(/[ก-๙]/)
  })
})
