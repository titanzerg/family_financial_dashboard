import { checkGroup } from './balances'
import { ROLES } from './constants'
import { Draft } from './draft'
import { ValidationError } from './errors'
import { cleanText } from './text'
import type { Account, FinanceState, Group, OpResult, Role } from './types'

type Dir = 'up' | 'down'

const hex = (n: number): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(Math.ceil(n / 2))),
    (b) => b.toString(16).padStart(2, '0')).join('').slice(0, n)

function checkKeys(changes: object, allowed: readonly string[]): void {
  const unknown = Object.keys(changes).filter((k) => !allowed.includes(k)).sort()
  if (unknown.length) throw new ValidationError(`ไม่รองรับการแก้ไขฟิลด์: ${unknown.join(', ')}`)
}

function checkDir(dir: string): void {
  if (dir !== 'up' && dir !== 'down') throw new ValidationError('ทิศทางไม่ถูกต้อง')
}

/** Swap `id` with its neighbour in `ids` (no-op at the ends). */
function swapped(ids: string[], id: string, dir: Dir): string[] {
  const out = [...ids]
  const i = out.indexOf(id)
  const j = dir === 'up' ? i - 1 : i + 1
  if (j >= 0 && j < out.length) [out[i], out[j]] = [out[j], out[i]]
  return out
}

// ---- groups ---------------------------------------------------------------

export function createGroup(s: FinanceState, name: unknown, note: unknown = null): OpResult<string> {
  const nm = cleanText(name, 'ชื่อกลุ่ม', true, 100)!
  const desc = cleanText(note, 'หมายเหตุกลุ่ม')
  const d = new Draft(s)
  const code = 'G' + hex(8)
  const sort = Math.max(0, ...d.groups().map((g) => g.sort_order)) + 1
  d.putGroup({ code, name_th: nm, name_en: '', sort_order: sort, description: desc, is_active: true })
  return d.finish(code)
}

export function updateGroup(
  s: FinanceState,
  code: string,
  changes: Partial<Pick<Group, 'name_th' | 'description' | 'is_active'>>,
): OpResult<Group> {
  const d = new Draft(s)
  const g = d.getGroup(code)
  checkKeys(changes, ['name_th', 'description', 'is_active'])
  const nw: Partial<Group> = {}
  if ('name_th' in changes) nw.name_th = cleanText(changes.name_th, 'ชื่อกลุ่ม', true, 100)!
  if ('description' in changes) nw.description = cleanText(changes.description, 'หมายเหตุกลุ่ม')
  if ('is_active' in changes) {
    if (typeof changes.is_active !== 'boolean') throw new ValidationError('สถานะกลุ่มไม่ถูกต้อง')
    nw.is_active = changes.is_active
  }
  const diff = Object.entries(nw).filter(([k, v]) => g[k as keyof Group] !== v)
  if (!diff.length) return d.finish(g)
  if (nw.is_active === false) {
    const n = d.accounts().filter((a) => a.group_code === code && a.is_active).length
    if (n) {
      throw new ValidationError(`ปิดใช้งานกลุ่มไม่ได้ เพราะยังมีบัญชีที่ใช้งานอยู่ ${n} บัญชี`
        + ' — ย้ายไปกลุ่มอื่นหรือปิดใช้งานบัญชีก่อน')
    }
  }
  const row: Group = { ...g, ...Object.fromEntries(diff) }
  d.putGroup(row)
  return d.finish(row)
}

export function moveGroup(s: FinanceState, code: string, dir: Dir): OpResult<void> {
  checkDir(dir)
  const d = new Draft(s)
  d.getGroup(code)
  const codes = swapped(d.groups().map((g) => g.code), code, dir)
  codes.forEach((c, n) => {
    const g = d.getGroup(c)
    if (g.sort_order !== n + 1) d.putGroup({ ...g, sort_order: n + 1 })
  })
  return d.finish(undefined)
}

// ---- accounts -------------------------------------------------------------

function nextSort(d: Draft, groupCode: string): number {
  return Math.max(0, ...d.accounts().filter((a) => a.group_code === groupCode).map((a) => a.sort_order)) + 1
}

export function createAccount(s: FinanceState, name: unknown, groupCode: string, note: unknown = null): OpResult<string> {
  const nm = cleanText(name, 'ชื่อบัญชี', true, 100)!
  const nt = cleanText(note, 'หมายเหตุ')
  const d = new Draft(s)
  checkGroup(d, groupCode)
  const id = 'acc_' + hex(12)
  d.putAccount({
    id, name: nm, group_code: groupCode, sort_order: nextSort(d, groupCode), note: nt, is_active: true,
    role: null, created_at: d.now, updated_at: d.now,
  })
  return d.finish(id)
}

/** Assigning a role another account holds moves the role to this account. */
export function updateAccount(
  s: FinanceState,
  id: string,
  changes: Partial<Pick<Account, 'name' | 'group_code' | 'note' | 'is_active' | 'role'>>,
): OpResult<Account> {
  const d = new Draft(s)
  const acc = d.getAccount(id)
  checkKeys(changes, ['name', 'group_code', 'note', 'is_active', 'role'])
  const nw: Partial<Account> = {}
  if ('name' in changes) nw.name = cleanText(changes.name, 'ชื่อบัญชี', true, 100)!
  if ('note' in changes) nw.note = cleanText(changes.note, 'หมายเหตุ')
  if ('is_active' in changes) {
    if (typeof changes.is_active !== 'boolean') throw new ValidationError('สถานะบัญชีไม่ถูกต้อง')
    nw.is_active = changes.is_active
  }
  if ('group_code' in changes) {
    checkGroup(d, changes.group_code as string)
    nw.group_code = changes.group_code
  }
  if ('role' in changes) {
    const role = changes.role || null
    if (role !== null && !Object.prototype.hasOwnProperty.call(ROLES, role)) throw new ValidationError('บทบาทบัญชีไม่ถูกต้อง')
    nw.role = role as Role | null
  }
  const diff = Object.entries(nw).filter(([k, v]) => acc[k as keyof Account] !== v)
  if (!diff.length) return d.finish(acc)
  const upd: Partial<Account> = Object.fromEntries(diff)
  const activeAfter = upd.is_active ?? acc.is_active
  const roleAfter = 'role' in upd ? upd.role : acc.role
  if (roleAfter && !activeAfter) {
    throw new ValidationError(`บัญชีนี้เป็นบัญชี ${ROLES[roleAfter].label} ในการคำนวณเงินโอน`
      + ' — ยกเลิกบทบาทก่อนปิดใช้งาน')
  }
  if (upd.role) {
    const holder = d.accounts().find((a) => a.role === upd.role && a.id !== id)
    if (holder) d.putAccount({ ...holder, role: null, updated_at: d.now })
  }
  if (upd.group_code !== undefined) upd.sort_order = nextSort(d, upd.group_code)
  const row: Account = { ...acc, ...upd, updated_at: d.now }
  d.putAccount(row)
  return d.finish(row)
}

export function moveAccount(s: FinanceState, id: string, dir: Dir): OpResult<void> {
  checkDir(dir)
  const d = new Draft(s)
  const acc = d.getAccount(id)
  const inGroup = d.accounts().filter((a) => a.group_code === acc.group_code)
  const ids = swapped(inGroup.map((a) => a.id), id, dir)
  ids.forEach((aid, n) => {
    const a = d.getAccount(aid)
    if (a.sort_order !== n + 1) d.putAccount({ ...a, sort_order: n + 1 })
  })
  return d.finish(undefined)
}
