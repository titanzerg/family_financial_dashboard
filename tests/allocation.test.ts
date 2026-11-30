import { beforeEach, describe, expect, it } from 'vitest'
import { createAccount, updateAccount } from '../src/core/accounts'
import {
  computeAllocation, confirmAllocation, deleteAllocation, previewAllocation,
} from '../src/core/allocation'
import { autoValue, deletePeriod, dependents, setBalance } from '../src/core/balances'
import { Draft, emptyState } from '../src/core/draft'
import { NotFoundError, ValidationError } from '../src/core/errors'
import type { Role, StoredCalc } from '../src/core/types'
import { Mem, summaryFor } from './helpers'

// AllocBase: accounts as in the user's setup; roles assigned by ID.
let mem: Mem
let sal: string, a1: string, a2: string, a3: string, save: string, gold: string, lh: string
const inputs = { salary: '135000', a2: '5600', a3: '4000' }
const mk = (name: string, g: string) => mem.do((s) => createAccount(s, name, g))
const set = (id: string, p: string, amt: string) => mem.do((s) => setBalance(s, id, p, amt))
const bal = (id: string, p: string) => mem.state.balances.find((b) => b.account_id === id && b.period === p)
const compute = (p: string, inp: Parameters<typeof computeAllocation>[2]) => computeAllocation(mem.state, p, inp)
const confirm = (p: string, inp: Parameters<typeof computeAllocation>[2], balances?: Record<string, unknown>,
  acceptNegative = false) => mem.do((s) => confirmAllocation(s, p, inp, balances, acceptNegative))

beforeEach(() => {
  mem = new Mem(emptyState())
  sal = mk('กสิกร พี่สัก เงินเดือน', 'A')
  a1 = mk('กรุงเทพ พี่สัก', 'A')
  a2 = mk('กสิกร พี่สัก ไว้ใช้', 'A')
  a3 = mk('กสิกร แวร์ ไว้ใช้', 'A')
  save = mk('เงินเก็บ', 'B')
  gold = mk('gold now', 'C')
  lh = mk('LH', 'D')
  for (const [aid, role] of [[sal, 'SAL'], [a1, 'A1'], [a2, 'A2'], [a3, 'A3'], [lh, 'LH']] as [string, Role][]) {
    mem.do((s) => updateAccount(s, aid, { role }))
  }
  // October (after the end-of-September allocation), as in the v0.1 data
  for (const [aid, amt] of [[sal, '1000'], [a1, '147000'], [a2, '36600'], [a3, '24000'],
    [save, '114000'], [gold, '212500'], [lh, '317000']] as [string, string][]) {
    set(aid, '2026-10', amt)
  }
})

describe('allocation formulas', () => {
  it('formulas', () => {
    const c = compute('2026-11', inputs)
    const amounts = Object.fromEntries(c.items.map((i) => [i.role, i.amount_satang]))
    expect(c.items.map((i) => i.role)).toEqual(['A2', 'A3', 'A1', 'LH'])
    expect(amounts).toEqual({ A2: 3100000, A3: 2000000, A1: 2700000, LH: 135000_00 - 7800000 })
    expect(c.complete).toBe(true)
    expect(c.total_out_satang).toBe(13500000) // everything leaves the salary account
    expect(c.items.map((i) => i.formula)).toEqual([
      '36,600 − ยอด A-2 หลังจ่ายบัตร', '24,000 − ยอด A-3 หลังจ่ายบัตร', '27,000 ทุกเดือน',
      'ยอดบัญชีเงินเดือน − A-2 − A-3 − A-1',
    ])
    expect(c.inputs).toEqual({ salary: '135000.00', a2: '5600.00', a3: '4000.00', keep: '0.00' })
    expect(c.period).toBe('2026-11')
  })

  it('keep in salary account reduces LH', () => {
    const c = compute('2026-11', { ...inputs, keep: '1000' })
    expect(c.transfers.LH).toBe(5700000 - 100000)
    expect(c.items[3].formula).toBe('ยอดบัญชีเงินเดือน − A-2 − A-3 − A-1 − เงินที่ค้างไว้')
  })

  it('negative not clamped', () => {
    const neg = { salary: '50000', a2: '40000', a3: '0' }
    const c = compute('2026-11', neg)
    expect(c.transfers.A2).toBe(-340000)
    expect(c.transfers.LH).toBe(5000000 + 340000 - 2400000 - 2700000)
    expect(c.negatives).toEqual(['A-2'])
    expect(() => confirm('2026-11', neg)).toThrow(ValidationError)
    expect(() => confirm('2026-11', neg)).toThrow('ยอดโอนติดลบ (A-2) — ตรวจสอบตัวเลขแล้วยืนยันอีกครั้ง')
    confirm('2026-11', neg, undefined, true)
    expect(mem.state.allocations[0].calc.accepted_negative).toBe(true)
  })

  it('missing inputs block', () => {
    const c = compute('2026-11', { salary: '135000' })
    expect(c.complete).toBe(false)
    expect(c.transfers.LH).toBeNull()
    expect(() => confirm('2026-11', { salary: '135000' })).toThrow(ValidationError)
    expect(() => confirm('2026-11', { salary: '135000' })).toThrow(
      'ยังคำนวณยอดโอนไม่ครบ: ยังไม่ได้กรอกยอด A-2 หลังจ่ายบัตรเครดิต · ยังไม่ได้กรอกยอด A-3 หลังจ่ายบัตรเครดิต')
  })

  it('role unassigned blocks', () => {
    mem.do((s) => updateAccount(s, sal, { role: null }))
    const c = compute('2026-11', inputs)
    expect(c.complete).toBe(false)
    expect(c.problems).toEqual([
      'ยังไม่ได้กำหนดบัญชี เงินเดือน (บัญชีรับเงินเดือน — ต้นทางของการโอนทั้งหมด) — กำหนดได้ที่แท็บจัดการบัญชี'])
  })

  it('uses role not name', () => {
    mem.do((s) => updateAccount(s, a2, { name: 'ชื่อใหม่' }))
    const c = compute('2026-11', inputs)
    expect(c.accounts.A2).toBe(a2)
    expect(c.account_names.A2).toBe('ชื่อใหม่')
  })

  it('rejects unknown and malformed inputs', () => {
    expect(() => compute('2026-11', { salary: '1', bogus: '2' } as never)).toThrow('ไม่รู้จักข้อมูล: bogus')
    expect(() => compute('2026-11', { toString: '1' } as never)).toThrow('ไม่รู้จักข้อมูล: toString')
    expect(() => compute('2026-11', 'x' as never)).toThrow('ข้อมูลการจัดสรรไม่ถูกต้อง')
    expect(compute('2026-11', null as never).complete).toBe(false)
  })
})

describe('allocation balances', () => {
  it('confirm fills month', () => {
    const r = confirm('2026-11', inputs)
    const exp: [string, number, string][] = [
      [a2, 3660000, 'allocated'], [a3, 2400000, 'allocated'], [sal, 0, 'allocated'],
      [a1, 14700000 + 2700000, 'allocated'], [lh, 31700000 + 5700000, 'allocated'],
      [save, 11400000, 'carried'], [gold, 21250000, 'carried'],
    ]
    for (const [aid, amt, src] of exp) {
      const b = bal(aid, '2026-11')!
      expect([b.amount_satang, b.source], aid).toEqual([amt, src])
    }
    expect(r.written).toHaveLength(7)
    expect(r.propagated).toEqual([])
    const s = summaryFor(mem.state, '2026-11')
    expect(s.allocation!.calc.transfers.LH).toBe(5700000)
    // total change = salary that came in − money spent from A-2/A-3 before the allocation
    expect(s.change_satang).toBe(13500000 - 100000 - (3660000 - 560000) - (2400000 - 400000))
    const al = mem.state.allocations[0]
    expect(Object.keys(al.calc).sort()).toEqual(['accepted_negative', 'account_names', 'accounts', 'inputs_satang',
      'items', 'targets', 'total_out_satang', 'transfers'])
    expect(al.calc.accepted_negative).toBe(false)
    expect(al.inputs).toEqual({ salary: '135000.00', a2: '5600.00', a3: '4000.00', keep: '0.00' })
    expect(al.confirmed_at).toBe(al.updated_at)
  })

  it('reviewed values become manual', () => {
    const r = confirm('2026-11', inputs, { [lh]: '300000', [gold]: '' })
    const b = bal(lh, '2026-11')!
    expect({ amount_satang: b.amount_satang, source: b.source, note: b.note })
      .toEqual({ amount_satang: 30000000, source: 'manual', note: null })
    expect(bal(gold, '2026-11')).toBeUndefined()
    expect(r.written.find((w) => w.account_id === gold)).toEqual({ account_id: gold, amount_satang: null, source: null })
  })

  it('rejects balances for unknown accounts', () => {
    expect(() => confirm('2026-11', inputs, { nope: '1' })).toThrow('มีบัญชีที่ไม่ได้ใช้งานหรือไม่มีอยู่ในรายการ')
  })

  it('existing manual kept by default', () => {
    set(lh, '2026-11', '296000')
    const pv = previewAllocation(mem.state, '2026-11', inputs)
    const row = pv.rows.find((r) => r.account_id === lh)!
    expect(row.keeps_manual).toBe(true)
    expect(row.default_satang).toBe(37400000)
    expect(row.role).toBe('LH')
    expect(pv.confirmed).toBe(false)
    confirm('2026-11', inputs)
    expect(bal(lh, '2026-11')!.amount_satang).toBe(29600000)
    expect(previewAllocation(mem.state, '2026-11', inputs).confirmed).toBe(true)
  })

  it('edit previous month updates automatic values only', () => {
    confirm('2026-11', inputs)
    set(save, '2026-11', '120000') // manual now
    expect(dependents(mem.state, a1, '2026-10')).toEqual([{ period: '2026-11', source: 'allocated' }])
    const r = set(a1, '2026-10', '150000')
    expect(bal(a1, '2026-11')!.amount_satang).toBe(15000000 + 2700000)
    expect(r.propagated[0].period).toBe('2026-11')
    set(gold, '2026-10', '220000')
    expect(bal(gold, '2026-11')!.amount_satang).toBe(22000000)
    set(save, '2026-10', '1')
    expect(bal(save, '2026-11')!.amount_satang).toBe(12000000) // manual untouched
    set(a2, '2026-10', '1')
    expect(bal(a2, '2026-11')!.amount_satang).toBe(3660000) // target, not prev-based
  })

  it('chain through months', () => {
    confirm('2026-11', inputs)
    confirm('2026-12', inputs)
    expect(bal(lh, '2026-12')!.amount_satang).toBe(31700000 + 2 * 5700000)
    set(lh, '2026-10', '300000')
    expect(bal(lh, '2026-12')!.amount_satang).toBe(30000000 + 2 * 5700000)
  })

  it('reconfirm with new inputs', () => {
    confirm('2026-11', inputs)
    confirm('2026-11', { ...inputs, salary: '140000' })
    expect(bal(lh, '2026-11')!.amount_satang).toBe(31700000 + 6200000)
    expect(mem.state.periods).toHaveLength(2)
  })

  it('delete allocation keeps balances', () => {
    confirm('2026-11', inputs)
    expect(() => mem.do((s) => deletePeriod(s, '2026-11'))).toThrow(ValidationError)
    mem.do((s) => deleteAllocation(s, '2026-11'))
    expect(bal(lh, '2026-11')!.source).toBe('manual')
    expect(bal(gold, '2026-11')!.source).toBe('carried')
    expect(mem.state.allocations).toHaveLength(0)
    expect(() => mem.do((s) => deleteAllocation(s, '2026-11'))).toThrow(NotFoundError)
    expect(() => mem.do((s) => deleteAllocation(s, '2026-11'))).toThrow('เดือนนี้ยังไม่มีการจัดสรรเงินเดือน')
  })
})

describe('autoValue allocated branch', () => {
  it('A1/LH base + transfer, A2/A3 target, SAL keep, others carried', () => {
    const calc: StoredCalc = {
      inputs_satang: { salary: 13500000, a2: 560000, a3: 400000, keep: 100000 },
      transfers: { A2: 3100000, A3: 2000000, A1: 2700000, LH: 5600000 },
      targets: { A2: 3660000, A3: 2400000 },
      accounts: { SAL: sal, A1: a1, A2: a2, A3: a3, LH: lh },
      account_names: {},
      total_out_satang: 13400000,
      items: [],
      accepted_negative: false,
    }
    const d = new Draft(mem.state)
    const av = (id: string) => autoValue(d, id, '2026-11', calc)
    expect(av(a1)).toEqual({ value: 14700000 + 2700000, source: 'allocated',
      why: { role: 'A1', base_period: '2026-10', base_satang: 14700000, transfer_satang: 2700000 } })
    expect(av(lh)).toEqual({ value: 31700000 + 5600000, source: 'allocated',
      why: { role: 'LH', base_period: '2026-10', base_satang: 31700000, transfer_satang: 5600000 } })
    expect(av(a2).value).toBe(3660000)
    expect(av(a3)).toMatchObject({ value: 2400000, source: 'allocated', why: { role: 'A3' } })
    expect(av(sal)).toMatchObject({ value: 100000, source: 'allocated', why: { role: 'SAL', transfer_satang: null } })
    expect(av(gold)).toEqual({ value: 21250000, source: 'carried',
      why: { base_period: '2026-10', base_satang: 21250000 } })
    // no earlier balance → A1/LH have no value
    expect(autoValue(d, a1, '2026-09', calc).value).toBeNull()
  })
})
