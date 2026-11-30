import { beforeEach, describe, expect, it } from 'vitest'
import { createAccount, updateAccount } from '../src/core/accounts'
import { confirmAllocation } from '../src/core/allocation'
import {
  exportJson, exportLongRows, exportWideRows, normalizeTimestamp, restoreJson, SCHEMA_VERSION,
} from '../src/core/backup'
import { addPeriod, setBalance } from '../src/core/balances'
import { toCsv } from '../src/core/csv'
import { Draft, emptyState } from '../src/core/draft'
import { ValidationError } from '../src/core/errors'
import type { FinanceState, Role } from '../src/core/types'
import { Mem, NOW } from './helpers'

let mem: Mem
let a: string
const mk = (name: string, g: string) => mem.do((s) => createAccount(s, name, g))
const set = (id: string, p: string, amt: string, note?: string) =>
  mem.do((s) => setBalance(s, id, p, amt, note))

/** Compare via sorted lists so ordering differences do not matter. */
function view(s: FinanceState) {
  const d = new Draft(s, NOW)
  return { groups: d.groups(), accounts: d.accounts(), periods: d.periods(), balances: d.balances(),
    allocations: d.allocations() }
}

beforeEach(() => {
  mem = new Mem(emptyState())
  a = mk('สำรองค่าใช้จ่ายรายปี', 'A')
})

function allocSetup() {
  const sal = mk('เงินเดือน', 'A'), a1 = mk('A1', 'A'), a2 = mk('A2', 'A'), a3 = mk('A3', 'A')
  const lh = mk('LH', 'D')
  for (const [aid, role] of [[sal, 'SAL'], [a1, 'A1'], [a2, 'A2'], [a3, 'A3'], [lh, 'LH']] as [string, Role][]) {
    mem.do((s) => updateAccount(s, aid, { role }))
  }
  for (const [aid, amt] of [[sal, '1000'], [a1, '147000'], [a2, '36600'], [a3, '24000'], [lh, '317000']]) {
    set(aid, '2026-10', amt)
  }
  mem.do((s) => confirmAllocation(s, '2026-11', { salary: '135000', a2: '5600', a3: '4000' }))
}

describe('json backup', () => {
  it('roundtrip', () => {
    set(a, '2026-01', '100.25', 'ทดสอบ')
    mem.do((s) => addPeriod(s, '2026-02', ['A']))
    const data = exportJson(mem.state, NOW)
    expect(data.schema_version).toBe(4)
    expect(SCHEMA_VERSION).toBe(4)
    expect(data.format).toBe('family-finance-dashboard/backup')
    expect(view(restoreJson(JSON.parse(JSON.stringify(data)), NOW))).toEqual(view(mem.state))
  })

  it('roundtrip with allocations (v4)', () => {
    allocSetup()
    const data = exportJson(mem.state, NOW)
    expect(data.allocations).toHaveLength(1)
    expect(Object.keys(data.allocations[0]).sort()).toEqual(['calc', 'confirmed_at', 'inputs', 'period', 'updated_at'])
    const back = restoreJson(JSON.parse(JSON.stringify(data)), NOW)
    expect(view(back)).toEqual(view(mem.state))
  })

  it('rejects a bad file', () => {
    set(a, '2026-01', '100')
    const data = JSON.parse(JSON.stringify(exportJson(mem.state, NOW)))
    data.balances[0].amount_satang = 'lots'
    expect(() => restoreJson(data, NOW)).toThrow(ValidationError)
    expect(() => restoreJson({ format: 'x' }, NOW)).toThrow('ไฟล์ไม่ใช่ไฟล์สำรองข้อมูลของโปรแกรมนี้')
    expect(() => restoreJson({ format: 'family-finance-dashboard/backup', schema_version: 9 }, NOW))
      .toThrow('เวอร์ชันไฟล์สำรองไม่รองรับ: 9')
    const missing = JSON.parse(JSON.stringify(exportJson(mem.state, NOW)))
    delete missing.groups
    expect(() => restoreJson(missing, NOW)).toThrow("ไฟล์สำรองข้อมูลไม่สมบูรณ์: 'groups'")
  })

  it('rejects dangling references and bad roles', () => {
    set(a, '2026-01', '100')
    const mk2 = () => JSON.parse(JSON.stringify(exportJson(mem.state, NOW)))
    const d1 = mk2(); d1.accounts[0].group_code = 'Z'
    expect(() => restoreJson(d1, NOW)).toThrow('อ้างอิงกลุ่มที่ไม่มีอยู่')
    const d2 = mk2(); d2.accounts[0].role = 'XX'
    expect(() => restoreJson(d2, NOW)).toThrow('บทบาทบัญชีในไฟล์สำรองไม่ถูกต้อง')
    const d3 = mk2(); d3.balances[0].period = '2030-01'
    expect(() => restoreJson(d3, NOW)).toThrow('ยอดเงินอ้างอิงบัญชีหรือเดือนที่ไม่มีอยู่')
    const d4 = mk2(); d4.balances[0].source = 'zzz'
    expect(() => restoreJson(d4, NOW)).toThrow('ที่มาของยอดในไฟล์สำรองไม่ถูกต้อง')
    const d5 = mk2(); d5.balances[0].source = '__proto__'
    expect(() => restoreJson(d5, NOW)).toThrow(ValidationError)
  })

  it('rejects an allocation whose calc lacks inputs_satang or transfers', () => {
    set(a, '2026-01', '100')
    const data = JSON.parse(JSON.stringify(exportJson(mem.state, NOW)))
    const calc = { inputs_satang: { salary: 1, a2: 0, a3: 0, keep: 0 }, transfers: { A1: 1 } }
    data.allocations = [{ period: '2026-01', inputs: {}, calc, confirmed_at: NOW, updated_at: NOW }]
    expect(restoreJson(data, NOW).allocations).toHaveLength(1)
    for (const bad of [{ transfers: {} }, { inputs_satang: {} }, { inputs_satang: 1, transfers: {} },
      { inputs_satang: {}, transfers: [] }]) {
      data.allocations[0].calc = bad
      expect(() => restoreJson(data, NOW)).toThrow('ไฟล์สำรองข้อมูลไม่สมบูรณ์: ข้อมูลการจัดสรรไม่ถูกต้อง')
    }
  })

  it('restores v1 and v2 backups', () => {
    const base = {
      format: 'family-finance-dashboard/backup',
      groups: [{ code: 'A', name_th: 'ก', name_en: '', sort_order: 1, description: null }],
      accounts: [{ id: 'acc_1', name: 'x', group_code: 'A', sort_order: 1, note: null, is_active: 1,
        created_at: 't', updated_at: 't' }],
      periods: [{ period: '2026-01', created_at: 't' }],
    }
    const v1 = { ...base, schema_version: 1,
      balances: [{ account_id: 'acc_1', period: '2026-01', amount_satang: 5, is_carried: 0, note: null, updated_at: 't' }] }
    const v2 = { ...base, schema_version: 2,
      balances: [['begin', 1], ['end', 7]].map(([kind, n]) => ({ account_id: 'acc_1', period: '2026-01', kind,
        amount_satang: n, source: 'manual', note: null, updated_at: 't' })),
      month_plans: [] }
    const r1 = restoreJson(v1, NOW)
    expect(r1.balances.map((b) => b.amount_satang)).toEqual([5])
    expect(r1.balances[0].updated_at).toBe(NOW)
    expect(r1.accounts[0].is_active).toBe(true)
    expect(r1.groups[0].is_active).toBe(true)
    expect(restoreJson(v2, NOW).balances.map((b) => b.amount_satang)).toEqual([7])
  })

  it('restores a v3 file exported by the Python app', () => {
    const calc = { inputs_satang: { salary: 13500000, a2: 560000, a3: 400000, keep: 0 },
      transfers: { A1: 2700000, A2: 3100000, A3: 2000000, LH: 5700000 }, items: [] }
    const v3 = {
      format: 'family-finance-dashboard/backup', schema_version: 3, exported_at: '2026-11-03T21:55:23',
      groups: [{ code: 'A', name_th: 'ก', name_en: 'a', sort_order: 1, description: null, is_active: 1 }],
      accounts: [{ id: 'acc_1', name: 'x', group_code: 'A', sort_order: 1, note: null, is_active: 1,
        created_at: '2026-01-01T10:00:00', updated_at: '2026-01-01T10:00:00', role: null }],
      periods: [{ period: '2026-11', created_at: '2026-11-03T21:55:23' }],
      balances: [{ account_id: 'acc_1', period: '2026-11', amount_satang: 100, source: 'allocated', note: null,
        updated_at: '2026-11-03T21:55:23' }],
      allocations: [{ period: '2026-11', inputs_json: '{"salary":"135000.00"}', calc_json: JSON.stringify(calc),
        confirmed_at: '2026-11-03T21:55:23', updated_at: '2026-11-03T21:55:23' }],
      audit_log: [{ id: 1, ts: 't', entity: 'x', entity_id: 'y', action: 'z', old_value: null, new_value: null }],
    }
    const s = restoreJson(v3, NOW)
    expect(s.accounts[0].is_active).toBe(true)
    expect(s.accounts[0].created_at).toBe('2026-01-01T10:00:00+07:00')
    expect(s.allocations).toEqual([{ period: '2026-11', inputs: { salary: '135000.00' }, calc,
      confirmed_at: '2026-11-03T21:55:23+07:00', updated_at: '2026-11-03T21:55:23+07:00' }])
    expect('audit_log' in s).toBe(false)
    const bad = { ...v3, allocations: [{ ...v3.allocations[0], calc_json: '{nope' }] }
    expect(() => restoreJson(bad, NOW)).toThrow(ValidationError)
  })

  it('normalizeTimestamp', () => {
    expect(normalizeTimestamp('2026-11-03T21:55:23', NOW)).toBe('2026-11-03T21:55:23+07:00')
    expect(normalizeTimestamp('2026-11-03T21:55', NOW)).toBe('2026-11-03T21:55+07:00')
    expect(normalizeTimestamp('t', NOW)).toBe(NOW)
    expect(normalizeTimestamp(5, NOW)).toBe(NOW)
    expect(normalizeTimestamp('2026-11-30T01:00:00.000Z', NOW)).toBe('2026-11-30T01:00:00.000Z')
  })
})

describe('exports', () => {
  it('wide and long rows', () => {
    set(a, '2026-01', '100')
    set(a, '2026-02', '90')
    const wide = exportWideRows(mem.state)
    expect(wide[0].slice(-2)).toEqual(['2026-01', '2026-02'])
    const change = wide.find((r) => r[2].startsWith('เปลี่ยนแปลงจากเดือนก่อนหน้า'))!
    expect(change.slice(-2)).toEqual(['', '-10.00'])
    expect(exportLongRows(mem.state)).toHaveLength(3)
  })

  it('has allocation rows', () => {
    allocSetup()
    const lh = exportWideRows(mem.state).find((r) => r[2] === 'จัดสรร: โอนไป LH')!
    expect(lh.slice(-2)).toEqual(['', '57000.00'])
  })

  it('toCsv starts with a BOM and quotes cells containing comma or quote', () => {
    const out = toCsv([['a', 'b,c', 'say "hi"'], ['x\ny', '']])
    expect(out.startsWith('﻿')).toBe(true)
    expect(out).toBe('﻿a,"b,c","say ""hi"""\r\n"x\ny",\r\n')
  })

  it('toCsv guards text a spreadsheet would run as a formula, but keeps numbers as they are', () => {
    const out = toCsv([['=HYPERLINK("x")', '+1+cmd', '-cmd', '@SUM(A1)', '-10.00', '+5', '-1,234.50', 'a=b']])
    expect(out).toBe('﻿"\'=HYPERLINK(""x"")",\'+1+cmd,\'-cmd,\'@SUM(A1),-10.00,+5,"-1,234.50",a=b\r\n')
  })
})
