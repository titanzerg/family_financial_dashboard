import { Draft } from './draft'
import type { Account, Allocation, Balance, FinanceState } from './types'

export type CellStatus = 'entered' | 'carried' | 'allocated' | 'missing' | 'not_yet' | 'closed'

export interface AccountMeta {
  first_period: string | null
  last_period: string | null
  last_verified_period: string | null
}

export interface MonthSummary {
  period: string
  has_data: boolean
  total_satang: number | null
  group_totals_satang: Record<string, number | null>
  entered_count: number
  carried_count: number
  allocated_count: number
  carried_accounts: string[]
  missing_accounts: string[]
  prev_period: string | null
  change_satang: number | null
  allocation: Allocation | null
}

export function cellStatus(
  a: Account, period: string, entry: Balance | undefined, first: string | null, last: string | null,
): CellStatus {
  if (entry !== undefined) {
    return entry.source === 'carried' ? 'carried' : entry.source === 'allocated' ? 'allocated' : 'entered'
  }
  if (first === null || period < first) return 'not_yet'
  if (a.is_active || (last !== null && period < last)) return 'missing'
  return 'closed'
}

/**
 * Totals, month-to-month changes and per-account metadata (core.compute). Pure read.
 * Monthly change = this month's total − previous recorded month's total.
 */
export function compute(s: FinanceState): {
  summary: MonthSummary[]; account_meta: Record<string, AccountMeta>; latest_period: string | null
} {
  const d = new Draft(s, '')
  const groups = d.groups()
  const accounts = d.accounts()
  const periods = d.periods()
  const balances = d.balances()
  const byKey = new Map(balances.map((b) => [`${b.account_id}@${b.period}`, b]))

  const meta: Record<string, AccountMeta> = {}
  for (const a of accounts) {
    const mine = balances.filter((b) => b.account_id === a.id)
    const verified = mine.filter((b) => b.source !== 'carried').map((b) => b.period)
    meta[a.id] = {
      first_period: mine.length ? mine[0].period : null,
      last_period: mine.length ? mine[mine.length - 1].period : null,
      last_verified_period: verified.length ? verified[verified.length - 1] : null,
    }
  }

  const summary: MonthSummary[] = []
  let prev: MonthSummary | null = null
  for (const p of periods) {
    let total = 0
    const groupTotals: Record<string, number> = {}
    const groupCounts: Record<string, number> = {}
    for (const g of groups) {
      groupTotals[g.code] = 0
      groupCounts[g.code] = 0
    }
    let entered = 0, carried = 0, auto = 0
    const missing: string[] = []
    const carriedAccounts: string[] = []
    for (const a of accounts) {
      const e = byKey.get(`${a.id}@${p}`)
      const m = meta[a.id]
      const st = cellStatus(a, p, e, m.first_period, m.last_period)
      if (e !== undefined) {
        total += e.amount_satang
        groupTotals[a.group_code] += e.amount_satang
        groupCounts[a.group_code] += 1
        if (e.source === 'carried') {
          carried += 1
          carriedAccounts.push(a.id)
        } else if (e.source === 'allocated') {
          auto += 1
        } else {
          entered += 1
        }
      } else if (st === 'missing') {
        missing.push(a.id)
      }
    }
    const hasData = entered + carried + auto > 0
    const groupOut: Record<string, number | null> = {}
    for (const k of Object.keys(groupTotals)) groupOut[k] = groupCounts[k] ? groupTotals[k] : null
    const row: MonthSummary = {
      period: p,
      has_data: hasData,
      total_satang: hasData ? total : null,
      group_totals_satang: groupOut,
      entered_count: entered,
      carried_count: carried,
      allocated_count: auto,
      carried_accounts: carriedAccounts,
      missing_accounts: missing,
      prev_period: null,
      change_satang: null,
      allocation: d.getAllocation(p) ?? null,
    }
    if (hasData && prev !== null) {
      row.prev_period = prev.period
      row.change_satang = total - prev.total_satang!
    }
    summary.push(row)
    if (hasData) prev = row
  }
  const latest = [...summary].reverse().find((r) => r.has_data)?.period ?? null
  return { summary, account_meta: meta, latest_period: latest }
}
