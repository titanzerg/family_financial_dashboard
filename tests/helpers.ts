import { applyChanges } from '../src/core/draft'
import { compute, type MonthSummary } from '../src/core/summary'
import type { Account, Balance, ChangeSet, FinanceState, OpResult } from '../src/core/types'
import { emptyChangeSet } from '../src/core/types'

export const NOW = '2026-11-30T00:00:00.000Z'

/** In-memory "server": applies each op's change set, like apply_changes would. */
export class Mem {
  state: FinanceState
  constructor(state: FinanceState) {
    this.state = state
  }
  do<T>(op: (s: FinanceState) => OpResult<T>): T {
    const r = op(this.state)
    this.state = applyChanges(this.state, r.changes)
    return r.result
  }
  apply(c: Partial<ChangeSet>): void {
    this.state = applyChanges(this.state, { ...emptyChangeSet(), ...c })
  }
}

export function summaryFor(state: FinanceState, period: string): MonthSummary {
  const row = compute(state).summary.find((s) => s.period === period)
  if (!row) throw new Error(`no summary for ${period}`)
  return row
}

/** Writes Account rows directly (ids acc_1, acc_2, …) so these tests do not depend on accounts.ts. */
export function seedAccounts(mem: Mem, list: [string, string][]): string[] {
  const ids: string[] = []
  const rows: Account[] = []
  const nextSort: Record<string, number> = {}
  for (const a of mem.state.accounts) {
    nextSort[a.group_code] = Math.max(nextSort[a.group_code] ?? 0, a.sort_order)
  }
  list.forEach(([name, group], i) => {
    const id = `acc_${mem.state.accounts.length + i + 1}`
    nextSort[group] = (nextSort[group] ?? 0) + 1
    const ts = `2026-01-01T00:00:${String(i).padStart(2, '0')}.000Z`
    rows.push({ id, name, group_code: group, sort_order: nextSort[group], note: null, is_active: true,
      role: null, created_at: ts, updated_at: ts })
    ids.push(id)
  })
  mem.apply({ upsert_accounts: rows })
  return ids
}

export function setActive(mem: Mem, id: string, isActive: boolean): void {
  const a = mem.state.accounts.find((x) => x.id === id)!
  mem.apply({ upsert_accounts: [{ ...a, is_active: isActive }] })
}

export function balancesOf(state: FinanceState): Balance[] {
  return [...state.balances].sort((x, y) =>
    x.period < y.period ? -1 : x.period > y.period ? 1 : x.account_id < y.account_id ? -1 : 1)
}
