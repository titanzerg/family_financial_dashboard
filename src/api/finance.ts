import { supabase } from '../lib/supabase'
import { unwrap } from './errors'
import { isEmptyChangeSet, type Account, type Allocation, type Balance, type ChangeSet, type FinanceState, type Group, type PeriodRow } from '../core/types'

/** Fetch the whole state (5 selects), ordered like the core list functions. */
export async function loadState(): Promise<FinanceState> {
  const [groups, accounts, periods, balances, allocations] = await Promise.all([
    supabase.from('account_groups').select('*').order('sort_order').order('code'),
    supabase.from('accounts').select('*').order('sort_order').order('created_at'),
    supabase.from('periods').select('*').order('period'),
    supabase.from('balances').select('*').order('period').order('account_id'),
    supabase.from('allocations').select('*').order('period'),
  ])
  return {
    groups: unwrap(groups) as Group[],
    accounts: unwrap(accounts) as Account[],
    periods: unwrap(periods) as PeriodRow[],
    balances: unwrap(balances) as Balance[],
    allocations: unwrap(allocations) as Allocation[],
  }
}

/** One transaction on the server. No call when there is nothing to change. */
export async function applyChangesRemote(c: ChangeSet): Promise<void> {
  if (isEmptyChangeSet(c)) return
  unwrap(await supabase.rpc('apply_changes', { p_changes: c }))
}

export async function replaceAllRemote(s: FinanceState): Promise<void> {
  unwrap(await supabase.rpc('replace_all', { p_state: s }))
}
