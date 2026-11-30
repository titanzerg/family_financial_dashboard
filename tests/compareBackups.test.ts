import { describe, expect, it } from 'vitest'
import { compareBackups } from '../scripts/compare-backups'

const calc = {
  inputs_satang: { salary: 13500000, a2: 560000, a3: 400000, keep: 0 },
  transfers: { A1: 2700000, A2: 3100000, A3: 2000000, LH: 5700000 }, items: [],
}

/** The same data as the Python app (v3) would export it. */
function v3() {
  return {
    format: 'family-finance-dashboard/backup', schema_version: 3, exported_at: '2026-11-03T21:55:23',
    groups: [{ code: 'A', name_th: 'ก', name_en: 'a', sort_order: 1, description: null as string | null, is_active: 1 }],
    accounts: [
      { id: 'acc_1', name: 'เงินเดือน', group_code: 'A', sort_order: 1, note: null as string | null, is_active: 1,
        created_at: '2026-01-01T10:00:00', updated_at: '2026-01-01T10:00:00', role: 'SAL' },
      { id: 'acc_2', name: 'ออม', group_code: 'A', sort_order: 2, note: null as string | null, is_active: 1,
        created_at: '2026-01-01T10:00:00', updated_at: '2026-01-01T10:00:00', role: null },
    ],
    periods: [
      { period: '2026-10', created_at: '2026-10-03T21:55:23' },
      { period: '2026-11', created_at: '2026-11-03T21:55:23' },
    ],
    balances: [
      { account_id: 'acc_1', period: '2026-10', amount_satang: 10000, source: 'manual', note: 'จด',
        updated_at: '2026-10-03T21:55:23' },
      { account_id: 'acc_2', period: '2026-10', amount_satang: 50000, source: 'manual', note: null,
        updated_at: '2026-10-03T21:55:23' },
      { account_id: 'acc_1', period: '2026-11', amount_satang: 10000, source: 'allocated', note: null,
        updated_at: '2026-11-03T21:55:23' },
      { account_id: 'acc_2', period: '2026-11', amount_satang: 50000, source: 'carried', note: null,
        updated_at: '2026-11-03T21:55:23' },
    ],
    allocations: [{ period: '2026-11', inputs_json: '{"salary":"135000.00"}', calc_json: JSON.stringify(calc),
      confirmed_at: '2026-11-03T21:55:23', updated_at: '2026-11-03T21:55:23' }],
  }
}

/** The same data as the new app (v4) exports it: other timestamps, other order, jsonb allocation columns. */
function v4() {
  const o = v3()
  return {
    format: o.format, schema_version: 4, exported_at: '2026-11-30T03:00:00.000Z',
    groups: o.groups.map((g) => ({ ...g, is_active: true })),
    accounts: [...o.accounts].reverse().map((a) => ({ ...a, is_active: true,
      created_at: '2026-01-01T03:00:00+00:00', updated_at: '2026-01-01T03:00:00+00:00' })),
    periods: o.periods.map((p) => ({ ...p, created_at: `${p.created_at}+07:00` })),
    balances: [...o.balances].reverse().map((b) => ({ ...b, updated_at: '2026-11-30T03:00:00+00:00' })),
    allocations: [{ period: '2026-11', inputs: { salary: '135000.00' }, calc,
      confirmed_at: '2026-11-03T14:55:23+00:00', updated_at: '2026-11-03T14:55:23+00:00' }],
  }
}

describe('compareBackups', () => {
  it('identical data in v3 and v4 form is ok', () => {
    const r = compareBackups(v3(), v4())
    expect(r.diffs).toEqual([])
    expect(r.ok).toBe(true)
    expect(r.totals).toEqual([
      { period: '2026-10', old: 60000, new: 60000 },
      { period: '2026-11', old: 60000, new: 60000 },
    ])
  })

  it("a changed amount is reported as 'ยอด <account> <period>: 100.00 → 90.00'", () => {
    const n = v4()
    n.balances = n.balances.map((b) =>
      b.account_id === 'acc_1' && b.period === '2026-10' ? { ...b, amount_satang: 9000 } : b)
    const r = compareBackups(v3(), n)
    expect(r.ok).toBe(false)
    expect(r.diffs).toContain('ยอด เงินเดือน 2026-10: 100.00 → 90.00')
    expect(r.totals[0]).toEqual({ period: '2026-10', old: 60000, new: 59000 })
  })

  it('reports source, note, account, allocation and missing-row differences', () => {
    const n = v4()
    n.balances = n.balances
      .filter((b) => !(b.account_id === 'acc_2' && b.period === '2026-11'))
      .map((b) => (b.account_id === 'acc_1' && b.period === '2026-10' ? { ...b, source: 'carried', note: null } : b))
    n.accounts = n.accounts.map((a) => (a.id === 'acc_2' ? { ...a, name: 'ออมทรัพย์', sort_order: 5 } : a))
    n.allocations = [{ ...n.allocations[0], calc: { ...calc, transfers: { ...calc.transfers, LH: 1 } } }]
    const r = compareBackups(v3(), n)
    expect(r.ok).toBe(false)
    const text = r.diffs.join('\n')
    expect(text).toMatch(/acc_2.*name/)
    expect(text).toMatch(/acc_2.*sort_order/)
    expect(text).toMatch(/ที่มา.*2026-10.*manual → carried/)
    expect(text).toMatch(/หมายเหตุ.*2026-10/)
    expect(text).toMatch(/2026-11.*ไม่มีในไฟล์ใหม่/)
    expect(text).toMatch(/จัดสรร 2026-11.*transfers/)
    expect(text).toMatch(/รวม 2026-11/)
  })

  it('reports a renamed group and other group fields', () => {
    const n = v4()
    n.groups = n.groups.map((g) => ({ ...g, name_th: 'กลุ่มใหม่', sort_order: 9, description: 'x', is_active: false }))
    const text = compareBackups(v3(), n).diffs.join('\n')
    expect(text).toMatch(/กลุ่ม A name_th: "ก" → "กลุ่มใหม่"/)
    expect(text).toMatch(/กลุ่ม A sort_order/)
    expect(text).toMatch(/กลุ่ม A description/)
    expect(text).toMatch(/กลุ่ม A is_active/)
  })

  it('reports a missing group', () => {
    const o = v3()
    o.groups = [...o.groups, { code: 'Z', name_th: 'แซด', name_en: 'z', sort_order: 9, description: null, is_active: 1 }]
    expect(compareBackups(o, v4()).diffs).toContain('กลุ่ม Z: ไม่มีในไฟล์ใหม่')
  })

  it('reports a changed account note', () => {
    const n = v4()
    n.accounts = n.accounts.map((a) => (a.id === 'acc_1' ? { ...a, note: 'บัญชีหลัก' } : a))
    const r = compareBackups(v3(), n)
    expect(r.ok).toBe(false)
    expect(r.diffs).toContain('บัญชี acc_1 note: null → "บัญชีหลัก"')
  })

  it('reports an extra (empty) period', () => {
    const n = v4()
    n.periods = [...n.periods, { period: '2026-12', created_at: '2026-12-01T00:00:00+07:00' }]
    const r = compareBackups(v3(), n)
    expect(r.ok).toBe(false)
    expect(r.diffs).toContain('รายการเดือน 2026-12: มีเฉพาะในไฟล์ใหม่')
  })

  it('reports changed allocation inputs and confirmed_at, but not the same instant in another offset', () => {
    const n = v4()
    n.allocations = [{ ...n.allocations[0], inputs: { salary: '135001.00' }, confirmed_at: '2026-11-04T09:00:00+07:00' }]
    const text = compareBackups(v3(), n).diffs.join('\n')
    expect(text).toMatch(/จัดสรร 2026-11 inputs/)
    expect(text).toMatch(/จัดสรร 2026-11 confirmed_at/)

    const same = v4()
    same.allocations = [{ ...same.allocations[0], confirmed_at: '2026-11-03T14:55:23.000Z' }]
    expect(compareBackups(v3(), same).ok).toBe(true)
  })

  it('rejects an invalid backup with the restore error', () => {
    expect(() => compareBackups({}, v4())).toThrow('ไฟล์ไม่ใช่ไฟล์สำรองข้อมูลของโปรแกรมนี้')
  })
})
