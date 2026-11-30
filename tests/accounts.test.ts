import { beforeEach, describe, expect, it } from 'vitest'
import { createAccount, createGroup, moveAccount, moveGroup, updateAccount, updateGroup }
  from '../src/core/accounts'
import { setBalance } from '../src/core/balances'
import { emptyState } from '../src/core/draft'
import { ValidationError } from '../src/core/errors'
import { isEmptyChangeSet } from '../src/core/types'
import { Mem, summaryFor } from './helpers'

let mem: Mem
let a: string, b: string
const mk = (name: string, g: string) => mem.do((s) => createAccount(s, name, g))
const upd = (id: string, ch: Parameters<typeof updateAccount>[2]) => mem.do((s) => updateAccount(s, id, ch))
const set = (id: string, p: string, amt: string) => mem.do((s) => setBalance(s, id, p, amt))
const names = (g: string) => mem.state.accounts.filter((x) => x.group_code === g)
  .sort((x, y) => x.sort_order - y.sort_order).map((x) => x.name)

beforeEach(() => {
  mem = new Mem(emptyState())
  a = mk('สำรองค่าใช้จ่ายรายปี', 'A')
  b = mk('ออมทรัพย์', 'B')
  mk('หุ้น', 'C')
  mk('LH', 'D')
})

describe('accounts', () => {
  it('create id format', () => {
    expect(a).toMatch(/^acc_[0-9a-f]{12}$/)
  })
  it('rename preserves id and history', () => {
    set(b, '2026-01', '100')
    upd(b, { name: 'ออมทรัพย์ KBank' })
    expect(mem.state.accounts).toHaveLength(4)
    expect(mem.state.accounts.find((x) => x.id === b)!.name).toBe('ออมทรัพย์ KBank')
    expect(mem.state.balances[0].account_id).toBe(b)
    expect(summaryFor(mem.state, '2026-01').total_satang).toBe(10000)
  })
  it('move group preserves history', () => {
    set(b, '2026-01', '100')
    upd(b, { group_code: 'D' })
    const s = summaryFor(mem.state, '2026-01')
    expect(s.group_totals_satang['D']).toBe(10000)
    expect(s.group_totals_satang['B']).toBeNull()
  })
  it('moving group puts account last in new group', () => {
    upd(b, { group_code: 'D' })
    expect(mem.state.accounts.find((x) => x.id === b)!.sort_order).toBe(2)
  })
  it('deactivate preserves history', () => {
    set(a, '2026-01', '100')
    set(b, '2026-01', '200')
    set(a, '2026-02', '100')
    upd(b, { is_active: false })
    expect(summaryFor(mem.state, '2026-01').total_satang).toBe(30000)
    expect(summaryFor(mem.state, '2026-02').missing_accounts).not.toContain(b)
    expect(mem.state.balances).toHaveLength(3)
  })
  it('ordering', () => {
    const e = mk('ออม 2', 'B')
    mem.do((s) => moveAccount(s, e, 'up'))
    expect(names('B')).toEqual(['ออม 2', 'ออมทรัพย์'])
    mem.do((s) => moveAccount(s, e, 'up'))
    expect(names('B')).toEqual(['ออม 2', 'ออมทรัพย์'])
  })
  it('validation', () => {
    expect(() => mk('  ', 'A')).toThrow(ValidationError)
    expect(() => mk('x', 'Z')).toThrow(ValidationError)
    expect(() => upd(a, { id: 'hack' } as never)).toThrow('ไม่รองรับการแก้ไขฟิลด์: id')
    expect(() => set('acc_nope', '2026-01', '1')).toThrow(ValidationError)
    expect(() => mem.do((s) => moveAccount(s, a, 'left' as never))).toThrow('ทิศทางไม่ถูกต้อง')
  })
  it('no-op update returns account with empty change set', () => {
    const r = updateAccount(mem.state, a, { name: 'สำรองค่าใช้จ่ายรายปี' })
    expect(isEmptyChangeSet(r.changes)).toBe(true)
    expect(r.result.id).toBe(a)
  })
  it('role reassignment puts both accounts in one change set', () => {
    upd(a, { role: 'A1' })
    const r = updateAccount(mem.state, b, { role: 'A1' })
    expect(r.changes.upsert_accounts.map((x) => x.id).sort()).toEqual([a, b].sort())
    mem.do((s) => updateAccount(s, b, { role: 'A1' }))
    expect(mem.state.accounts.find((x) => x.id === a)!.role).toBeNull()
    expect(mem.state.accounts.find((x) => x.id === b)!.role).toBe('A1')
  })
  it('deactivating a role holder is refused', () => {
    upd(a, { role: 'A2' })
    expect(() => upd(a, { is_active: false }))
      .toThrow('บัญชีนี้เป็นบัญชี A-2 ในการคำนวณเงินโอน — ยกเลิกบทบาทก่อนปิดใช้งาน')
  })
  it('invalid role', () => {
    expect(() => upd(a, { role: 'XX' as never })).toThrow('บทบาทบัญชีไม่ถูกต้อง')
    expect(() => upd(a, { role: 'toString' as never })).toThrow('บทบาทบัญชีไม่ถูกต้อง')
    expect(() => upd(a, { role: '__proto__' as never })).toThrow('บทบาทบัญชีไม่ถูกต้อง')
  })
})

describe('groups', () => {
  it('add, rename, reorder preserves history', () => {
    set(b, '2026-01', '100')
    mem.do((s) => updateGroup(s, 'B', { name_th: 'เงินฝาก (ชื่อใหม่)', description: 'โน้ต' }))
    expect(mem.state.groups.find((g) => g.code === 'B')!.name_th).toBe('เงินฝาก (ชื่อใหม่)')
    expect(summaryFor(mem.state, '2026-01').group_totals_satang['B']).toBe(10000)
    const g = mem.do((s) => createGroup(s, 'กลุ่มใหม่'))
    expect(g).toMatch(/^G[0-9a-f]{8}$/)
    mem.do((s) => moveGroup(s, g, 'up'))
    const codes = [...mem.state.groups].sort((x, y) => x.sort_order - y.sort_order).map((x) => x.code)
    expect(codes).toEqual(['A', 'B', 'C', g, 'D'])
    const e = mk('บัญชีใหม่', g)
    expect(mem.state.accounts.find((x) => x.id === e)!.group_code).toBe(g)
  })
  it('deactivate requires no active accounts', () => {
    set(b, '2026-01', '100')
    expect(() => mem.do((s) => updateGroup(s, 'B', { is_active: false }))).toThrow(ValidationError)
    upd(b, { is_active: false })
    mem.do((s) => updateGroup(s, 'B', { is_active: false }))
    expect(summaryFor(mem.state, '2026-01').group_totals_satang['B']).toBe(10000)
    expect(() => mk('x', 'B')).toThrow(ValidationError)
  })
  it('unknown keys and no-op', () => {
    expect(() => updateGroup(mem.state, 'B', { code: 'x' } as never)).toThrow('ไม่รองรับการแก้ไขฟิลด์: code')
    const r = updateGroup(mem.state, 'B', {})
    expect(isEmptyChangeSet(r.changes)).toBe(true)
  })
})
