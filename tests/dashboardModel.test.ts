import { createAccount, updateAccount } from '../src/core/accounts'
import { setBalance } from '../src/core/balances'
import { monthLabel } from '../src/core/period'
import { emptyState } from '../src/core/draft'
import { dashboardModel } from '../src/features/dashboard/dashboardModel'
import { Mem } from './helpers'

function setup() {
  const mem = new Mem(emptyState())
  const a = mem.do((s) => createAccount(s, 'ออมทรัพย์', 'B'))
  const b = mem.do((s) => createAccount(s, 'หุ้น', 'C'))
  const lh = mem.do((s) => createAccount(s, 'LH', 'D'))
  mem.do((s) => updateAccount(s, lh, { role: 'LH' }))
  const set = (id: string, p: string, v: string) => mem.do((s) => setBalance(s, id, p, v))
  return { mem, a, b, lh, set }
}

describe('dashboardModel', () => {
  it('has nothing without data', () => {
    const m = dashboardModel(emptyState(), null)
    expect(m.periods).toEqual([])
    expect(m.selected).toBeNull()
  })

  it('lists months with data newest first, defaulting to the latest', () => {
    const { mem, a, set } = setup()
    set(a, '2026-09', '100'); set(a, '2026-10', '200')
    const m = dashboardModel(mem.state, null)
    expect(m.periods).toEqual(['2026-10', '2026-09'])
    expect(m.selected).toBe('2026-10')
    expect(dashboardModel(mem.state, '2026-09').selected).toBe('2026-09')
    expect(dashboardModel(mem.state, '2020-01').selected).toBe('2026-10')
    expect(m.total).toBe(20000)
    expect(m.prev?.period).toBe('2026-09')
    expect(m.change).toBe(10000)
    expect(m.trend).toEqual([{ period: '2026-09', total_satang: 10000 }, { period: '2026-10', total_satang: 20000 }])
  })

  it('LH status at the range edges', () => {
    const st = (v: string) => {
      const { mem, lh, set } = setup()
      set(lh, '2026-10', v)
      return dashboardModel(mem.state, null).lh
    }
    expect(st('199999.99')).toMatchObject({ satang: 19_999_999, status: 'below' })
    expect(st('200000').status).toBe('within')
    expect(st('300000').status).toBe('within')
    expect(st('300000.01').status).toBe('above')
  })

  it('group pct rounds to 1 decimal and delta compares with previous month', () => {
    const { mem, a, b, set } = setup()
    set(a, '2026-09', '100'); set(b, '2026-09', '100')
    set(a, '2026-10', '100'); set(b, '2026-10', '200')
    const m = dashboardModel(mem.state, null)
    const gB = m.groups.find((g) => g.code === 'B')!
    expect(gB.pct).toBe(33.3)
    expect(gB.delta).toBe(0)
    expect(m.groups.find((g) => g.code === 'C')!.delta).toBe(10000)
  })

  it('notices use the exact app.js texts', () => {
    const { mem, a, b, set } = setup()
    set(a, '2026-09', '100'); set(b, '2026-09', '100')
    set(a, '2026-10', '100') // b missing in October
    expect(dashboardModel(mem.state, null).notices).toEqual([
      'เดือนนี้ยังไม่ได้กรอก 1 บัญชี (หุ้น) — ยอดรวมจึงยังไม่ครบ',
    ])
  })

  it('carried, allocated and previous-incomplete notices use the exact texts', () => {
    const { mem, a, b, set } = setup()
    const c = mem.do((s) => createAccount(s, 'ทอง', 'C'))
    set(a, '2026-08', '100'); set(b, '2026-08', '100')
    set(a, '2026-09', '100') // b missing in September
    set(a, '2026-10', '100')
    const row = (account_id: string, source: 'carried' | 'allocated') =>
      ({ account_id, period: '2026-10', amount_satang: 10000, source, note: null, updated_at: '2026-10-01T00:00:00.000Z' })
    mem.apply({ upsert_balances: [row(b, 'carried'), row(c, 'allocated')] })
    expect(dashboardModel(mem.state, null).notices).toEqual([
      'มี 1 บัญชีที่ใช้ยอดยกมาจากเดือนก่อน (หุ้น) — ยังไม่ใช่ยอดที่ตรวจใหม่',
      'มี 1 บัญชีที่ระบบเติมให้จากการจัดสรรเงินเดือน — ควรเทียบกับแอปธนาคาร',
      `เดือนที่ใช้เปรียบเทียบ (${monthLabel('2026-09')}) มีข้อมูลไม่ครบ 1 บัญชี`,
    ])
  })

  it('account rows carry delta and last verified month', () => {
    const { mem, a, set } = setup()
    set(a, '2026-09', '100'); set(a, '2026-10', '150')
    const row = dashboardModel(mem.state, null).accounts.find((r) => r.id === a)!
    expect(row.satang).toBe(15000)
    expect(row.delta).toBe(5000)
    expect(row.verified).toBe('2026-10')
  })
})
