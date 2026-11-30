import { supabase } from '../lib/supabase'
import { unwrap } from './errors'
import { isEmptyChangeSet, type Account, type Allocation, type Balance, type ChangeSet, type FinanceState, type Group, type PeriodRow } from '../core/types'

/** PostgREST caps every select at max_rows (1000 on Supabase), so each table is read in pages. */
export const PAGE_SIZE = 1000

type Client = Pick<typeof supabase, 'from'>

/** Read every row of `table`, `pageSize` at a time, ordered by `order` (must end in a unique key). */
async function selectAll<T>(client: Client, table: string, order: string[], pageSize: number): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += pageSize) {
    let q = client.from(table).select('*')
    for (const col of order) q = q.order(col)
    const page = (unwrap(await q.range(from, from + pageSize - 1)) ?? []) as T[]
    out.push(...page)
    if (page.length < pageSize) return out
  }
}

/** Fetch the whole state (5 tables, paged), ordered like the core list functions. */
export async function loadState(client: Client = supabase, pageSize = PAGE_SIZE): Promise<FinanceState> {
  const [groups, accounts, periods, balances, allocations] = await Promise.all([
    selectAll<Group>(client, 'account_groups', ['sort_order', 'code'], pageSize),
    selectAll<Account>(client, 'accounts', ['sort_order', 'created_at', 'id'], pageSize),
    selectAll<PeriodRow>(client, 'periods', ['period'], pageSize),
    selectAll<Balance>(client, 'balances', ['period', 'account_id'], pageSize),
    selectAll<Allocation>(client, 'allocations', ['period'], pageSize),
  ])
  return { groups, accounts, periods, balances, allocations }
}

/** One transaction on the server. No call when there is nothing to change. */
export async function applyChangesRemote(c: ChangeSet): Promise<void> {
  if (isEmptyChangeSet(c)) return
  unwrap(await supabase.rpc('apply_changes', { p_changes: c }))
}

export async function replaceAllRemote(s: FinanceState): Promise<void> {
  unwrap(await supabase.rpc('replace_all', { p_state: s }))
}
