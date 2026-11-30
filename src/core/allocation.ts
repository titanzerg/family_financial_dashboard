import { autoValue, propagate, type AutoWhy, type Propagated } from './balances'
import { ALLOC_INPUTS, ROLE_ORDER, ROLES, TRANSFER_ORDER } from './constants'
import { Draft } from './draft'
import { NotFoundError, ValidationError } from './errors'
import { formatAmount, parseAmount } from './money'
import { parsePeriod } from './period'
import type {
  Account, AllocInputsSatang, AllocItem, Allocation, Balance, FinanceState, OpResult, Role, Source, StoredCalc,
} from './types'

// Salary allocation — จัดสรรเงินเดือน (spec v0.3 §3), port of core.py compute/preview/confirm/delete_allocation.

type InputKey = keyof typeof ALLOC_INPUTS
export type AllocInputs = Partial<Record<InputKey, unknown>>

export interface AllocCalc extends StoredCalc {
  period: string
  problems: string[]
  negatives: string[]
  complete: boolean
  inputs: Allocation['inputs']
}

export interface PreviewRow {
  account_id: string
  account_name: string
  group_code: string
  role: Role | null
  default_satang: number | null
  default_source: Source
  why: AutoWhy
  existing: Balance | undefined
  proposed_satang: number | null
  keeps_manual: boolean
}

export interface Written {
  account_id: string
  amount_satang: number | null
  source: Source | null
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function parseAllocInputs(inputs: unknown): AllocInputsSatang {
  if (inputs === null || inputs === undefined) inputs = {}
  if (!isPlainObject(inputs)) throw new ValidationError('ข้อมูลการจัดสรรไม่ถูกต้อง')
  const unknown = Object.keys(inputs).filter((k) => !Object.prototype.hasOwnProperty.call(ALLOC_INPUTS, k)).sort()
  if (unknown.length) throw new ValidationError(`ไม่รู้จักข้อมูล: ${unknown.join(', ')}`)
  return {
    salary: parseAmount(inputs.salary),
    a2: parseAmount(inputs.a2),
    a3: parseAmount(inputs.a3),
    keep: parseAmount(inputs.keep) ?? 0,
  }
}

/** Accounts holding a role (core.role_accounts — regardless of is_active). */
function roleAccounts(s: FinanceState): Partial<Record<Role, Account>> {
  const out: Partial<Record<Role, Account>> = {}
  for (const a of s.accounts) if (a.role) out[a.role] = a
  return out
}

const fx = (satang: number) => Math.floor(satang / 100).toLocaleString('en-US')

/**
 * Transfers for the salary allocation. Never clamps or alters results; flags problems instead.
 *   A-2 = 36,600 − A-2 balance after paying the credit card
 *   A-3 = 24,000 − A-3 balance after paying the credit card
 *   A-1 = 27,000
 *   LH  = salary-account balance − A-2 − A-3 − A-1 − amount kept in the salary account
 */
export function computeAllocation(s: FinanceState, period: unknown, inputs: AllocInputs): AllocCalc {
  const p = parsePeriod(period)
  const v = parseAllocInputs(inputs)
  const roles = roleAccounts(s)
  const problems: string[] = []
  for (const r of ROLE_ORDER) {
    if (!roles[r]) {
      problems.push(`ยังไม่ได้กำหนดบัญชี ${ROLES[r].label} (${ROLES[r].desc}) — กำหนดได้ที่แท็บจัดการบัญชี`)
    }
  }
  for (const k of ['salary', 'a2', 'a3'] as const) {
    if (v[k] === null) problems.push(`ยังไม่ได้กรอก${ALLOC_INPUTS[k]}`)
  }
  const targets = { A2: ROLES.A2.target_satang!, A3: ROLES.A3.target_satang! }
  const A1 = ROLES.A1.fixed_satang!
  const A2 = v.a2 === null ? null : targets.A2 - v.a2
  const A3 = v.a3 === null ? null : targets.A3 - v.a3
  const LH = v.salary === null || A2 === null || A3 === null ? null : v.salary - A2 - A3 - A1 - v.keep
  const t = { A2, A3, A1, LH }
  const formulas = {
    A2: `${fx(targets.A2)} − ยอด A-2 หลังจ่ายบัตร`,
    A3: `${fx(targets.A3)} − ยอด A-3 หลังจ่ายบัตร`,
    A1: `${fx(A1)} ทุกเดือน`,
    LH: 'ยอดบัญชีเงินเดือน − A-2 − A-3 − A-1' + (v.keep ? ' − เงินที่ค้างไว้' : ''),
  }
  const items: AllocItem[] = TRANSFER_ORDER.map((r) => {
    const a = roles[r]
    const amt = t[r]
    return {
      role: r, label: ROLES[r].label, account_id: a ? a.id : null, account_name: a ? a.name : null,
      formula: formulas[r], amount_satang: amt, negative: amt !== null && amt < 0,
    }
  })
  const negatives = items.filter((i) => i.negative).map((i) => i.label)
  const complete = !problems.length && items.every((i) => i.amount_satang !== null)
  const total = complete ? items.reduce((sum, i) => sum + i.amount_satang!, 0) : null
  const accounts: Partial<Record<Role, string>> = {}
  const accountNames: Partial<Record<Role, string>> = {}
  for (const r of ROLE_ORDER) {
    const a = roles[r]
    if (a) {
      accounts[r] = a.id
      accountNames[r] = a.name
    }
  }
  return {
    period: p, items, problems, negatives, complete,
    inputs: {
      salary: formatAmount(v.salary), a2: formatAmount(v.a2), a3: formatAmount(v.a3), keep: formatAmount(v.keep),
    },
    inputs_satang: v, transfers: t, targets, accounts, account_names: accountNames,
    total_out_satang: total, accepted_negative: false,
  }
}

function previewIn(d: Draft, p: string, inputs: AllocInputs): { calc: AllocCalc; rows: PreviewRow[]; confirmed: boolean } {
  const calc = computeAllocation(d.state, p, inputs)
  const rows: PreviewRow[] = []
  for (const a of d.accounts()) {
    if (!a.is_active) continue
    const existing = d.getBalance(a.id, p)
    const { value: def, source, why } = autoValue(d, a.id, p, calc)
    const keepsManual = !!existing && existing.source === 'manual' && existing.amount_satang !== def
    rows.push({
      account_id: a.id, account_name: a.name, group_code: a.group_code, role: why.role ?? null,
      default_satang: def, default_source: source, why, existing,
      proposed_satang: keepsManual ? existing!.amount_satang : def, keeps_manual: keepsManual,
    })
  }
  return { calc, rows, confirmed: d.getAllocation(p) !== undefined }
}

/** Transfers plus the proposed balance of every active account for the month (spec v0.3 §3.3). */
export function previewAllocation(
  s: FinanceState, period: unknown, inputs: AllocInputs,
): { calc: AllocCalc; rows: PreviewRow[]; confirmed: boolean } {
  return previewIn(new Draft(s), parsePeriod(period), inputs)
}

/**
 * Store the allocation (inputs + transfers) and write the reviewed balances of the month.
 * balances: {account_id: amount|''|null} — the user's reviewed values; accounts not listed use the
 * proposed value. A value equal to the automatic value keeps its automatic source; anything else
 * is stored as 'manual'.
 */
export function confirmAllocation(
  s: FinanceState, period: unknown, inputs: AllocInputs, balances?: Record<string, unknown> | null,
  acceptNegative = false,
): OpResult<{ period: string; written: Written[]; propagated: Propagated[] }> {
  const p = parsePeriod(period)
  const bal: unknown = balances || {}
  if (!isPlainObject(bal)) throw new ValidationError('ข้อมูลยอดเงินไม่ถูกต้อง')
  const parsed = new Map(Object.entries(bal).map(([aid, v]) => [aid, parseAmount(v)]))
  const d = new Draft(s)
  d.ensurePeriod(p)
  const pv = previewIn(d, p, inputs)
  const calc = pv.calc
  if (!calc.complete) throw new ValidationError('ยังคำนวณยอดโอนไม่ครบ: ' + calc.problems.join(' · '))
  if (calc.negatives.length && !acceptNegative) {
    throw new ValidationError(`ยอดโอนติดลบ (${calc.negatives.join(', ')}) — ตรวจสอบตัวเลขแล้วยืนยันอีกครั้ง`)
  }
  const known = new Set(pv.rows.map((r) => r.account_id))
  if ([...parsed.keys()].some((aid) => !known.has(aid))) {
    throw new ValidationError('มีบัญชีที่ไม่ได้ใช้งานหรือไม่มีอยู่ในรายการ')
  }
  const stored: StoredCalc = {
    inputs_satang: calc.inputs_satang, transfers: calc.transfers, targets: calc.targets,
    accounts: calc.accounts, account_names: calc.account_names, total_out_satang: calc.total_out_satang,
    items: calc.items, accepted_negative: calc.negatives.length > 0,
  }
  d.putAllocation({ period: p, inputs: calc.inputs, calc: stored, confirmed_at: d.now, updated_at: d.now })
  const written: Written[] = []
  const propagated: Propagated[] = []
  for (const r of pv.rows) {
    const aid = r.account_id
    const value = parsed.has(aid) ? parsed.get(aid)! : r.proposed_satang
    const source: Source | null = value === null ? null : (value === r.default_satang ? r.default_source : 'manual')
    const note = r.existing ? r.existing.note : null
    const res = d.writeBalance(aid, p, value, source ?? 'manual', note)
    written.push({ account_id: aid, amount_satang: value, source: res ? source : null })
    propagated.push(...propagate(d, aid, p))
  }
  return d.finish({ period: p, written, propagated })
}

/** Remove the stored allocation of a month. Balances stay; automatic ones become manual. */
export function deleteAllocation(s: FinanceState, period: unknown): OpResult<void> {
  const p = parsePeriod(period)
  const d = new Draft(s)
  if (!d.getAllocation(p)) throw new NotFoundError('เดือนนี้ยังไม่มีการจัดสรรเงินเดือน')
  for (const b of d.balances()) {
    if (b.period === p && b.source === 'allocated') d.writeBalance(b.account_id, p, b.amount_satang, 'manual', b.note)
  }
  d.dropAllocation(p)
  return d.finish(undefined)
}
