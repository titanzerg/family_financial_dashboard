import { Draft } from './draft'
import { NotFoundError, ValidationError } from './errors'
import { parseAmount } from './money'
import { monthLabel, parsePeriod } from './period'
import { compute } from './summary'
import { cleanText } from './text'
import type { Balance, FinanceState, OpResult, Role, Source, StoredCalc } from './types'

export interface AutoWhy {
  role?: Role
  base_period: string | null
  base_satang: number | null
  transfer_satang?: number | null
}

export interface Propagated {
  account_id: string
  period: string
  amount_satang: number
}

/** Same checks as core._check_group. */
export function checkGroup(d: Draft, code: string): void {
  if (!d.hasGroup(code)) throw new ValidationError(`ไม่พบกลุ่มบัญชี: '${code}'`)
  if (!d.getGroup(code).is_active) throw new ValidationError('กลุ่มนี้ปิดใช้งานอยู่ — เปิดใช้งานกลุ่มก่อน')
}

/**
 * Automatic value of an account in `period` (core._auto_value).
 * With a confirmed allocation for the month, designated accounts get:
 *   A-2 = target, A-3 = target, เงินเดือน = amount kept in the salary account,
 *   A-1 = latest earlier balance + 27,000, LH = latest earlier balance + LH transfer.
 * Every other account carries its latest earlier balance.
 */
export function autoValue(
  d: Draft, accountId: string, period: string, calc: StoredCalc | null,
): { value: number | null; source: Source; why: AutoWhy } {
  const base = d.latestBefore(accountId, period)
  const basePeriod = base ? base.period : null
  const baseVal = base ? base.amount_satang : null
  let role: Role | null = null
  if (calc) {
    const hit = Object.entries(calc.accounts).find(([, aid]) => aid === accountId)
    role = hit ? (hit[0] as Role) : null
  }
  if (role === null) {
    return { value: baseVal, source: 'carried', why: { base_period: basePeriod, base_satang: baseVal } }
  }
  const c = calc!
  const t = c.transfers as Partial<Record<Role, number | null>>
  const tr = t[role] ?? null
  let val: number | null
  if (role === 'A2' || role === 'A3') val = c.targets[role]
  else if (role === 'SAL') val = c.inputs_satang.keep
  else val = baseVal === null || tr === null ? null : baseVal + tr // A1, LH: previous balance + transfer
  return {
    value: val, source: 'allocated',
    why: { role, base_period: basePeriod, base_satang: baseVal, transfer_satang: tr },
  }
}

/**
 * Carry-forward rule (spec v0.3 §3.3): after the balance of `period` changes, the account's next
 * recorded balance is recalculated if it was filled automatically ('carried'/'allocated'); this
 * continues month by month. Manual values stop the chain and are never overwritten.
 */
export function propagate(d: Draft, accountId: string, period: string): Propagated[] {
  const changed: Propagated[] = []
  let cur = period
  for (;;) {
    const nxt = d.nextAfter(accountId, cur)
    if (!nxt || nxt.source === 'manual') break
    const alloc = d.getAllocation(nxt.period)
    const { value, source } = autoValue(d, accountId, nxt.period, alloc ? alloc.calc : null)
    if (value === null || (value === nxt.amount_satang && source === nxt.source)) break
    d.writeBalance(accountId, nxt.period, value, source, nxt.note)
    changed.push({ account_id: accountId, period: nxt.period, amount_satang: value })
    cur = nxt.period
  }
  return changed
}

/** setBalance on an existing Draft (lets other ops compose it). */
export function setBalanceIn(
  d: Draft, accountId: string, period: unknown, amount: unknown, note: unknown = null, keepNote = false,
): { value: Balance | null; propagated: Propagated[] } {
  const p = parsePeriod(period)
  d.getAccount(accountId)
  const satang = parseAmount(amount)
  let n = cleanText(note, 'หมายเหตุ')
  d.ensurePeriod(p)
  const old = d.getBalance(accountId, p)
  if (keepNote && old) n = old.note
  const value = d.writeBalance(accountId, p, satang, 'manual', n)
  const propagated = propagate(d, accountId, p)
  return { value, propagated }
}

/** Create/update/clear one balance typed by the user (source 'manual'). */
export function setBalance(
  s: FinanceState, accountId: string, period: string, amount: unknown, note: string | null = null,
  keepNote = false,
): OpResult<{ value: Balance | null; propagated: Propagated[] }> {
  const d = new Draft(s)
  return d.finish(setBalanceIn(d, accountId, period, amount, note, keepNote))
}

export function setBalanceNote(s: FinanceState, accountId: string, period: string, note: unknown): OpResult<void> {
  const p = parsePeriod(period)
  const n = cleanText(note, 'หมายเหตุ')
  const d = new Draft(s)
  const old = d.getBalance(accountId, p)
  if (!old) throw new ValidationError('ต้องบันทึกยอดก่อนจึงจะใส่หมายเหตุได้')
  if (old.note !== n) d.writeBalance(accountId, p, old.amount_satang, old.source, n)
  return d.finish(undefined)
}

/** Later values that would be recalculated if this balance changed (stops after the first manual one). */
export function dependents(s: FinanceState, accountId: string, period: string): { period: string; source: Source }[] {
  const rows = s.balances.filter((b) => b.account_id === accountId && b.period > period)
    .sort((x, y) => (x.period < y.period ? -1 : x.period > y.period ? 1 : 0))
  const out: { period: string; source: Source }[] = []
  for (const b of rows) {
    out.push({ period: b.period, source: b.source })
    if (b.source === 'manual') break
  }
  return out
}

function carryInto(d: Draft, period: string, accountIds: string[]): number {
  let n = 0
  for (const aid of accountIds) {
    if (d.getBalance(aid, period)) continue
    const prev = d.latestBefore(aid, period)
    if (!prev) continue
    d.writeBalance(aid, period, prev.amount_satang, 'carried', null)
    n += 1
  }
  return n
}

/** Fill EMPTY cells of active accounts with their latest earlier balance (marked 'carried'). */
export function carryForward(s: FinanceState, period: string, accountIds?: string[]): OpResult<number> {
  const p = parsePeriod(period)
  const d = new Draft(s)
  if (!d.hasPeriod(p)) throw new NotFoundError(`ไม่พบเดือน ${p}`)
  const ids = accountIds ?? s.accounts.filter((a) => a.is_active).map((a) => a.id)
  return d.finish(carryInto(d, p, ids))
}

/** Create a month. carryGroups: groups whose latest balance is carried into the new month. */
export function addPeriod(
  s: FinanceState, period: string, carryGroups: string[] = [],
): OpResult<{ period: string; carried: number }> {
  const p = parsePeriod(period)
  const d = new Draft(s)
  for (const g of carryGroups) checkGroup(d, g)
  if (d.hasPeriod(p)) throw new ValidationError(`มีเดือน ${p} อยู่แล้ว`)
  d.ensurePeriod(p)
  let carried = 0
  if (carryGroups.length) {
    const ids = s.accounts.filter((a) => a.is_active && carryGroups.includes(a.group_code)).map((a) => a.id)
    carried = carryInto(d, p, ids)
  }
  return d.finish({ period: p, carried })
}

export function deletePeriod(s: FinanceState, period: string): OpResult<void> {
  const p = parsePeriod(period)
  const d = new Draft(s)
  if (!d.hasPeriod(p)) throw new NotFoundError(`ไม่พบเดือน ${p}`)
  const n = s.balances.filter((b) => b.period === p).length
  if (n) throw new ValidationError(`ลบเดือน ${p} ไม่ได้ เพราะมียอดบันทึกอยู่ ${n} รายการ (ลบได้เฉพาะเดือนที่ว่าง)`)
  if (d.getAllocation(p)) throw new ValidationError(`ลบเดือน ${p} ไม่ได้ เพราะมีการจัดสรรเงินเดือนของเดือนนี้แล้ว`)
  d.dropPeriod(p)
  return d.finish(undefined)
}

/** Warnings for dependent values before a balance edit (static/app.js editWarnings). */
export function editWarnings(s: FinanceState, accountId: string, period: string): string[] {
  const out: string[] = []
  for (const b of dependents(s, accountId, period)) {
    if (b.source === 'manual') {
      out.push(`• ยอด ${monthLabel(b.period)} ของบัญชีนี้กรอกเองไว้ — จะไม่ถูกเปลี่ยน`)
      break
    }
    out.push(`• ยอด ${monthLabel(b.period)} ของบัญชีนี้ ${b.source === 'allocated' ? '(ระบบเติมจากการจัดสรร)' : '(ยกมา)'} จะถูกคำนวณใหม่ตามยอดนี้`)
  }
  if (out.length && compute(s).summary.some((x) => x.prev_period === period)) {
    out.push('• ยอดรวมและส่วนต่างเทียบเดือนถัดไปจะคำนวณใหม่')
  }
  return out
}
