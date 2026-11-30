import { ALLOC_INPUTS, LH_RESERVE_RANGE_SATANG, ROLE_ORDER, ROLES, type RoleInfo } from '../core/constants'
import { Draft } from '../core/draft'
import { compute } from '../core/summary'
import type { Account, Balance, FinanceState, Group, Role } from '../core/types'

export type LegacyBalance = Balance & { is_carried: boolean }

/** What the original static/app.js reads from GET /api/state (finance/core.py get_state). */
export type LegacyState = {
  groups: Group[]
  accounts: Account[]
  periods: string[]
  balances: LegacyBalance[]
  roles: Record<Role, RoleInfo>
  role_order: Role[]
  alloc_inputs: typeof ALLOC_INPUTS
  lh_reserve_range_satang: number[]
} & ReturnType<typeof compute>

/** Same keys, order and shapes as core.get_state. Pure. */
export function legacyState(s: FinanceState): LegacyState {
  const d = new Draft(s, '')
  return {
    groups: d.groups(),
    accounts: d.accounts(),
    periods: d.periods(),
    balances: d.balances().map((b) => ({ ...b, is_carried: b.source === 'carried' })),
    roles: Object.fromEntries(Object.entries(ROLES).map(([k, v]) => [k, { ...v }])) as Record<Role, RoleInfo>,
    role_order: [...ROLE_ORDER],
    alloc_inputs: { ...ALLOC_INPUTS },
    lh_reserve_range_satang: [...LH_RESERVE_RANGE_SATANG],
    ...compute(s),
  }
}
