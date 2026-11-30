import { beforeEach, describe, expect, it } from 'vitest'
import { addPeriod, carryForward, deletePeriod, dependents, editWarnings, setBalance, setBalanceIn,
  setBalanceNote }
  from '../src/core/balances'
import { applyChanges, Draft, emptyState } from '../src/core/draft'
import { ValidationError } from '../src/core/errors'
import { compute } from '../src/core/summary'
import { isEmptyChangeSet } from '../src/core/types'
import { Mem, NOW, seedAccounts, setActive, summaryFor } from './helpers'

let mem: Mem
let a: string, b: string, c: string, d: string

beforeEach(() => {
  mem = new Mem(emptyState())
  ;[a, b, c, d] = seedAccounts(mem, [['สำรองค่าใช้จ่ายรายปี', 'A'], ['ออมทรัพย์', 'B'], ['หุ้น', 'C'], ['LH', 'D']])
})

const set = (aid: string, p: string, amt: unknown, note?: string | null) =>
  mem.do((s) => setBalance(s, aid, p, amt, note))
const periods = () => mem.state.periods.map((x) => x.period).sort()

describe('emptyState', () => {
  it('has the default groups only', () => {
    const s = emptyState()
    expect(s.groups.map((g) => g.code)).toEqual(['A', 'B', 'C', 'D'])
    expect(s.groups.every((g) => g.is_active)).toBe(true)
    expect(s.accounts).toEqual([])
    expect(s.periods).toEqual([])
    expect(s.balances).toEqual([])
    expect(s.allocations).toEqual([])
  })
})

describe('TestCalculations', () => {
  it('test_total_and_change', () => {
    for (const [acc, amt] of [[a, '1000'], [b, '2000'], [c, '3000'], [d, '4000']]) set(acc, '2026-01', amt)
    for (const [acc, amt] of [[a, '1500'], [b, '2000'], [c, '3000'], [d, '3000']]) set(acc, '2026-02', amt)
    const jan = summaryFor(mem.state, '2026-01')
    const feb = summaryFor(mem.state, '2026-02')
    expect(jan.total_satang).toBe(1000000)
    expect(jan.change_satang).toBeNull()
    expect(feb.total_satang).toBe(950000)
    expect(feb.change_satang).toBe(-50000)
    expect(feb.prev_period).toBe('2026-01')
    expect(feb.group_totals_satang['D']).toBe(300000)
  })

  it('test_edit_older_month_recalculates_following_change', () => {
    set(b, '2026-01', '100')
    set(b, '2026-02', '150')
    set(b, '2026-03', '170')
    expect(summaryFor(mem.state, '2026-02').change_satang).toBe(5000)
    set(b, '2026-02', '120')
    expect(summaryFor(mem.state, '2026-02').change_satang).toBe(2000)
    expect(summaryFor(mem.state, '2026-03').change_satang).toBe(5000)
    expect(summaryFor(mem.state, '2026-01').total_satang).toBe(10000)
  })

  it('test_missing_is_not_zero', () => {
    set(a, '2026-01', '100')
    set(b, '2026-01', '0')
    set(a, '2026-02', '100')
    const feb = summaryFor(mem.state, '2026-02')
    expect(feb.missing_accounts).toContain(b)
    expect(feb.missing_accounts).not.toContain(c)
    expect(summaryFor(mem.state, '2026-01').entered_count).toBe(2)
  })

  it('test_clear_balance', () => {
    set(a, '2026-01', '100')
    set(a, '2026-01', '')
    expect(mem.state.balances).toEqual([])
    expect(summaryFor(mem.state, '2026-01').total_satang).toBeNull()
  })

  it('test_empty_month_is_skipped_for_comparison', () => {
    set(a, '2026-01', '100')
    mem.do((s) => addPeriod(s, '2026-02'))
    set(a, '2026-03', '130')
    expect(summaryFor(mem.state, '2026-02').change_satang).toBeNull()
    const mar = summaryFor(mem.state, '2026-03')
    expect(mar.prev_period).toBe('2026-01')
    expect(mar.change_satang).toBe(3000)
  })

  it('group totals are null for groups with no entries', () => {
    set(b, '2026-01', '100')
    const s = summaryFor(mem.state, '2026-01')
    expect(s.group_totals_satang).toEqual({ A: null, B: 10000, C: null, D: null })
    expect(s.has_data).toBe(true)
    expect(s.allocation).toBeNull()
  })
})

describe('TestCarryForward', () => {
  it('test_carry_marks_and_does_not_overwrite', () => {
    set(c, '2026-01', '5000')
    set(b, '2026-01', '100')
    const res = mem.do((s) => addPeriod(s, '2026-02', ['C']))
    expect(res.carried).toBe(1)
    const feb = summaryFor(mem.state, '2026-02')
    expect(feb.carried_accounts).toEqual([c])
    expect(feb.missing_accounts).toContain(b)
    expect(compute(mem.state).account_meta[c].last_verified_period).toBe('2026-01')
    set(c, '2026-02', '5200')
    expect(compute(mem.state).account_meta[c].last_verified_period).toBe('2026-02')
    expect(mem.do((s) => carryForward(s, '2026-02'))).toBe(1)
    expect(summaryFor(mem.state, '2026-02').total_satang).toBe(530000)
  })

  it('test_inactive_not_carried', () => {
    set(c, '2026-01', '5000')
    setActive(mem, c, false)
    expect(mem.do((s) => addPeriod(s, '2026-02', ['C'])).carried).toBe(0)
  })

  it('carryForward on an unknown month fails', () => {
    expect(() => mem.do((s) => carryForward(s, '2026-05'))).toThrow('ไม่พบเดือน 2026-05')
  })
})

describe('TestPeriods', () => {
  it('test_cannot_delete_month_with_data', () => {
    set(a, '2026-01', '1')
    expect(() => mem.do((s) => deletePeriod(s, '2026-01'))).toThrow(ValidationError)
    expect(() => mem.do((s) => deletePeriod(s, '2026-01')))
      .toThrow('ลบเดือน 2026-01 ไม่ได้ เพราะมียอดบันทึกอยู่ 1 รายการ (ลบได้เฉพาะเดือนที่ว่าง)')
    mem.do((s) => addPeriod(s, '2026-02'))
    mem.do((s) => deletePeriod(s, '2026-02'))
    expect(periods()).toEqual(['2026-01'])
  })

  it('test_duplicate_month', () => {
    mem.do((s) => addPeriod(s, '2026-01'))
    expect(() => mem.do((s) => addPeriod(s, '2026-01'))).toThrow('มีเดือน 2026-01 อยู่แล้ว')
  })

  it('addPeriod rejects unknown groups', () => {
    expect(() => mem.do((s) => addPeriod(s, '2026-01', ['Z']))).toThrow("ไม่พบกลุ่มบัญชี: 'Z'")
  })
})

describe('balances', () => {
  it('setBalance on a month not yet in periods creates that period', () => {
    expect(periods()).toEqual([])
    const r = mem.do((s) => setBalance(s, a, '2026-04', '12.50'))
    expect(periods()).toEqual(['2026-04'])
    expect(r.value).toMatchObject({ account_id: a, period: '2026-04', amount_satang: 1250, source: 'manual', note: null })
    expect(r.propagated).toEqual([])
  })

  it('setBalance on an unknown account fails', () => {
    expect(() => set('acc_nope', '2026-01', '1')).toThrow('ไม่พบบัญชี')
  })

  it('writeBalance with identical values produces an empty change set', () => {
    set(a, '2026-01', '100', 'n')
    const dr = new Draft(mem.state, NOW)
    dr.writeBalance(a, '2026-01', 10000, 'manual', 'n')
    expect(isEmptyChangeSet(dr.finish(null).changes)).toBe(true)
    // setBalance with the same value and note is also empty
    expect(isEmptyChangeSet(setBalance(mem.state, a, '2026-01', '100', 'n').changes)).toBe(true)
  })

  it('a value created and then cleared in one draft is omitted', () => {
    const dr = new Draft(mem.state, NOW)
    dr.writeBalance(a, '2026-01', 1, 'manual', null)
    dr.writeBalance(a, '2026-01', null, 'manual', null)
    expect(dr.finish(null).changes.delete_balances).toEqual([])
    expect(dr.finish(null).changes.upsert_balances).toEqual([])
  })

  it('applyChanges(s, setBalance(...).changes) equals the Draft final state', () => {
    set(b, '2026-01', '100')
    mem.do((s) => addPeriod(s, '2026-02', ['B']))
    mem.do((s) => addPeriod(s, '2026-03', ['B']))
    const s0 = mem.state
    const dr = new Draft(s0, NOW)
    const res = setBalanceIn(dr, b, '2026-01', '300', null, false)
    const fin = dr.finish(res)
    expect(applyChanges(s0, fin.changes)).toEqual(dr.state)
    const op = setBalance(s0, b, '2026-01', '300', null, false)
    expect(op.changes.upsert_balances.map(({ updated_at: _u, ...x }) => x))
      .toEqual(fin.changes.upsert_balances.map(({ updated_at: _u, ...x }) => x))
    const after = applyChanges(s0, op.changes)
    expect(after.balances.filter((x) => x.account_id === b).map((x) => [x.period, x.amount_satang, x.source]))
      .toEqual([['2026-01', 30000, 'manual'], ['2026-02', 30000, 'carried'], ['2026-03', 30000, 'carried']])
    expect(op.result.propagated).toEqual([
      { account_id: b, period: '2026-02', amount_satang: 30000 },
      { account_id: b, period: '2026-03', amount_satang: 30000 },
    ])
    // one final entry per key
    expect(op.changes.upsert_balances.length).toBe(3)
  })

  it('Draft.state after ops equals applyChanges of its change set', () => {
    set(b, '2026-01', '100')
    mem.do((s) => addPeriod(s, '2026-02', ['B']))
    const s0 = mem.state
    const dr = new Draft(s0, NOW)
    dr.ensurePeriod('2026-05')
    dr.writeBalance(b, '2026-01', 55500, 'manual', 'x')
    dr.writeBalance(a, '2026-05', 100, 'manual', null)
    dr.writeBalance(b, '2026-02', null, 'manual', null)
    const out = dr.finish(null)
    expect(applyChanges(s0, out.changes)).toEqual(dr.state)
  })

  it('propagation stops at a manual value', () => {
    set(b, '2026-01', '100')
    mem.do((s) => addPeriod(s, '2026-02', ['B']))
    set(b, '2026-03', '999')
    mem.do((s) => addPeriod(s, '2026-04', ['B']))
    const r = set(b, '2026-01', '200')
    expect(r.propagated).toEqual([{ account_id: b, period: '2026-02', amount_satang: 20000 }])
    const v = (p: string) => mem.state.balances.find((x) => x.account_id === b && x.period === p)!.amount_satang
    expect([v('2026-02'), v('2026-03'), v('2026-04')]).toEqual([20000, 99900, 99900])
  })

  it('keepNote keeps the existing note', () => {
    set(a, '2026-01', '100', 'เดิม')
    const r = mem.do((s) => setBalance(s, a, '2026-01', '200', null, true))
    expect(r.value?.note).toBe('เดิม')
  })

  it('setBalanceNote', () => {
    expect(() => mem.do((s) => setBalanceNote(s, a, '2026-01', 'x'))).toThrow('ต้องบันทึกยอดก่อนจึงจะใส่หมายเหตุได้')
    set(a, '2026-01', '100')
    mem.do((s) => setBalanceNote(s, a, '2026-01', ' โน้ต '))
    const row = mem.state.balances.find((x) => x.account_id === a)!
    expect(row.note).toBe('โน้ต')
    expect(row.amount_satang).toBe(10000)
    expect(row.source).toBe('manual')
    expect(isEmptyChangeSet(setBalanceNote(mem.state, a, '2026-01', 'โน้ต').changes)).toBe(true)
  })

  it('dependents (as in test_edit_previous_month_updates_automatic_values_only)', () => {
    set(a, '2026-10', '147000')
    mem.apply({
      upsert_periods: [{ period: '2026-11', created_at: NOW }],
      upsert_balances: [{ account_id: a, period: '2026-11', amount_satang: 14970000, source: 'allocated',
        note: null, updated_at: NOW }],
    })
    expect(dependents(mem.state, a, '2026-10')).toEqual([{ period: '2026-11', source: 'allocated' }])
    set(a, '2026-12', '1')
    expect(dependents(mem.state, a, '2026-10')).toEqual([
      { period: '2026-11', source: 'allocated' }, { period: '2026-12', source: 'manual' }])
  })
})

describe('editWarnings', () => {
  it('warns about a carried dependent and the next month change', () => {
    set(b, '2026-10', '100')
    mem.do((s) => addPeriod(s, '2026-11', ['B']))
    expect(editWarnings(mem.state, b, '2026-10')).toEqual([
      '• ยอด พ.ย. 2569 ของบัญชีนี้ (ยกมา) จะถูกคำนวณใหม่ตามยอดนี้',
      '• ยอดรวมและส่วนต่างเทียบเดือนถัดไปจะคำนวณใหม่',
    ])
  })

  it('stops at a manual dependent and is empty with no dependents', () => {
    set(b, '2026-10', '100')
    set(b, '2026-11', '200')
    expect(editWarnings(mem.state, b, '2026-10')).toEqual([
      '• ยอด พ.ย. 2569 ของบัญชีนี้กรอกเองไว้ — จะไม่ถูกเปลี่ยน',
      '• ยอดรวมและส่วนต่างเทียบเดือนถัดไปจะคำนวณใหม่',
    ])
    expect(editWarnings(mem.state, b, '2026-11')).toEqual([])
  })
})

describe('Draft helpers', () => {
  it('sorts accounts and groups, finds accounts', () => {
    const dr = new Draft(mem.state, NOW)
    expect(dr.groups().map((g) => g.code)).toEqual(['A', 'B', 'C', 'D'])
    expect(dr.accounts().map((x) => x.id)).toEqual([a, b, c, d])
    expect(() => dr.getAccount('nope')).toThrow('ไม่พบบัญชี')
    expect(() => dr.getGroup('Z')).toThrow("ไม่พบกลุ่มบัญชี: 'Z'")
    expect(dr.latestBefore(a, '2026-01')).toBeNull()
  })

  it('latestBefore returns the latest strictly earlier balance', () => {
    set(a, '2026-01', '1')
    set(a, '2026-03', '3')
    const dr = new Draft(mem.state, NOW)
    expect(dr.latestBefore(a, '2026-03')).toEqual({ period: '2026-01', amount_satang: 100 })
    expect(dr.latestBefore(a, '2026-04')).toEqual({ period: '2026-03', amount_satang: 300 })
  })
})
