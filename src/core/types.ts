export type Role = 'SAL' | 'A1' | 'A2' | 'A3' | 'LH'
export type Source = 'manual' | 'carried' | 'allocated'

export interface Group {
  code: string
  name_th: string
  name_en: string
  sort_order: number
  description: string | null
  is_active: boolean
}

export interface Account {
  id: string
  name: string
  group_code: string
  sort_order: number
  note: string | null
  is_active: boolean
  role: Role | null
  created_at: string
  updated_at: string
}

export interface PeriodRow {
  period: string
  created_at: string
}

export interface Balance {
  account_id: string
  period: string
  amount_satang: number
  source: Source
  note: string | null
  updated_at: string
}

export interface AllocInputsSatang {
  salary: number | null
  a2: number | null
  a3: number | null
  keep: number
}

export interface AllocItem {
  role: Role
  label: string
  account_id: string | null
  account_name: string | null
  formula: string
  amount_satang: number | null
  negative: boolean
}

export interface StoredCalc {
  inputs_satang: AllocInputsSatang
  transfers: Record<'A1' | 'A2' | 'A3' | 'LH', number | null>
  targets: { A2: number; A3: number }
  accounts: Partial<Record<Role, string>>
  account_names: Partial<Record<Role, string>>
  total_out_satang: number | null
  items: AllocItem[]
  accepted_negative: boolean
}

export interface Allocation {
  period: string
  inputs: Record<'salary' | 'a2' | 'a3' | 'keep', string>
  calc: StoredCalc
  confirmed_at: string
  updated_at: string
}

export interface FinanceState {
  groups: Group[]
  accounts: Account[]
  periods: PeriodRow[]
  balances: Balance[]
  allocations: Allocation[]
}

export interface ChangeSet {
  upsert_groups: Group[]
  upsert_accounts: Account[]
  upsert_periods: PeriodRow[]
  delete_periods: string[]
  upsert_balances: Balance[]
  delete_balances: { account_id: string; period: string }[]
  upsert_allocations: Allocation[]
  delete_allocations: string[]
}

export interface OpResult<T> {
  changes: ChangeSet
  result: T
}

export const emptyChangeSet = (): ChangeSet => ({
  upsert_groups: [],
  upsert_accounts: [],
  upsert_periods: [],
  delete_periods: [],
  upsert_balances: [],
  delete_balances: [],
  upsert_allocations: [],
  delete_allocations: [],
})

export const isEmptyChangeSet = (c: ChangeSet): boolean =>
  Object.values(c).every((v) => v.length === 0)
