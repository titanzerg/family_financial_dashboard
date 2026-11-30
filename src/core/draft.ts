import { DEFAULT_GROUPS } from './constants'
import { NotFoundError } from './errors'
import type {
  Account, Allocation, Balance, ChangeSet, FinanceState, Group, OpResult, PeriodRow, Source,
} from './types'
import { emptyChangeSet } from './types'

const bkey = (aid: string, period: string) => `${aid}@${period}`
const cmp = (x: string | number, y: string | number) => (x < y ? -1 : x > y ? 1 : 0)

/** A state with the default groups (A–D) and nothing else. */
export function emptyState(): FinanceState {
  return normalize({
    groups: DEFAULT_GROUPS.map(([code, name_th, name_en, sort_order, description]) => ({
      code, name_th, name_en, sort_order, description, is_active: true,
    })),
    accounts: [],
    periods: [],
    balances: [],
    allocations: [],
  })
}

/** Canonical row order, so states built in different ways compare equal. */
function normalize(s: FinanceState): FinanceState {
  return {
    groups: [...s.groups].sort((x, y) => cmp(x.code, y.code)),
    accounts: [...s.accounts].sort((x, y) => cmp(x.id, y.id)),
    periods: [...s.periods].sort((x, y) => cmp(x.period, y.period)),
    balances: [...s.balances].sort((x, y) => cmp(x.period, y.period) || cmp(x.account_id, y.account_id)),
    allocations: [...s.allocations].sort((x, y) => cmp(x.period, y.period)),
  }
}

/** Pure. Applies a change set in the same order as the SQL `apply_changes`. */
export function applyChanges(s: FinanceState, c: ChangeSet): FinanceState {
  const groups = new Map(s.groups.map((g) => [g.code, g]))
  const accounts = new Map(s.accounts.map((a) => [a.id, a]))
  const periods = new Map(s.periods.map((p) => [p.period, p]))
  const balances = new Map(s.balances.map((b) => [bkey(b.account_id, b.period), b]))
  const allocations = new Map(s.allocations.map((a) => [a.period, a]))
  // 1. upsert groups
  for (const g of c.upsert_groups) groups.set(g.code, g)
  // 2. upsert periods
  for (const p of c.upsert_periods) periods.set(p.period, p)
  // 3. clear changed roles (only matters for the unique index in SQL) + 4. upsert accounts
  for (const a of c.upsert_accounts) accounts.set(a.id, a)
  // 5. delete balances, 6. upsert balances
  for (const k of c.delete_balances) balances.delete(bkey(k.account_id, k.period))
  for (const b of c.upsert_balances) balances.set(bkey(b.account_id, b.period), b)
  // 7. delete allocations, 8. upsert allocations
  for (const p of c.delete_allocations) allocations.delete(p)
  for (const a of c.upsert_allocations) allocations.set(a.period, a)
  // 9. delete periods
  for (const p of c.delete_periods) periods.delete(p)
  return normalize({
    groups: [...groups.values()],
    accounts: [...accounts.values()],
    periods: [...periods.values()],
    balances: [...balances.values()],
    allocations: [...allocations.values()],
  })
}

function deepEqual(x: unknown, y: unknown): boolean {
  if (x === y) return true
  if (typeof x !== 'object' || typeof y !== 'object' || x === null || y === null) return false
  if (Array.isArray(x) !== Array.isArray(y)) return false
  const kx = Object.keys(x as object)
  const ky = Object.keys(y as object)
  if (kx.length !== ky.length) return false
  return kx.every((k) => Object.prototype.hasOwnProperty.call(y, k)
    && deepEqual((x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k]))
}

/** Working copy of the state for one user action. `finish` turns the edits into a ChangeSet. */
export class Draft {
  now: string
  private readonly orig: {
    groups: Map<string, Group>; accounts: Map<string, Account>; periods: Map<string, PeriodRow>
    balances: Map<string, Balance>; allocations: Map<string, Allocation>
  }
  private groupsM: Map<string, Group>
  private accountsM: Map<string, Account>
  private periodsM: Map<string, PeriodRow>
  private balancesM: Map<string, Balance>
  private allocationsM: Map<string, Allocation>
  private touched = {
    groups: new Set<string>(), accounts: new Set<string>(), periods: new Set<string>(),
    balances: new Set<string>(), allocations: new Set<string>(),
  }

  constructor(s: FinanceState, now: string = new Date().toISOString()) {
    this.now = now
    this.orig = {
      groups: new Map(s.groups.map((g) => [g.code, g])),
      accounts: new Map(s.accounts.map((a) => [a.id, a])),
      periods: new Map(s.periods.map((p) => [p.period, p])),
      balances: new Map(s.balances.map((b) => [bkey(b.account_id, b.period), b])),
      allocations: new Map(s.allocations.map((a) => [a.period, a])),
    }
    this.groupsM = new Map(this.orig.groups)
    this.accountsM = new Map(this.orig.accounts)
    this.periodsM = new Map(this.orig.periods)
    this.balancesM = new Map(this.orig.balances)
    this.allocationsM = new Map(this.orig.allocations)
  }

  /** The current (edited) state. */
  get state(): FinanceState {
    return normalize({
      groups: [...this.groupsM.values()],
      accounts: [...this.accountsM.values()],
      periods: [...this.periodsM.values()],
      balances: [...this.balancesM.values()],
      allocations: [...this.allocationsM.values()],
    })
  }

  // ---- reads --------------------------------------------------------------

  getBalance(aid: string, period: string): Balance | undefined {
    return this.balancesM.get(bkey(aid, period))
  }

  /** All balances of one account, oldest first. */
  balancesOf(aid: string): Balance[] {
    return [...this.balancesM.values()].filter((b) => b.account_id === aid)
      .sort((x, y) => cmp(x.period, y.period))
  }

  /** All balances, ordered by period then account id (as core.list_balances). */
  balances(): Balance[] {
    return [...this.balancesM.values()].sort((x, y) => cmp(x.period, y.period) || cmp(x.account_id, y.account_id))
  }

  /** The account's latest recorded balance strictly before `period`. */
  latestBefore(aid: string, period: string): { period: string; amount_satang: number } | null {
    let best: Balance | null = null
    for (const b of this.balancesM.values()) {
      if (b.account_id === aid && b.period < period && (!best || b.period > best.period)) best = b
    }
    return best ? { period: best.period, amount_satang: best.amount_satang } : null
  }

  /** The account's first recorded balance strictly after `period`. */
  nextAfter(aid: string, period: string): Balance | undefined {
    let best: Balance | undefined
    for (const b of this.balancesM.values()) {
      if (b.account_id === aid && b.period > period && (!best || b.period < best.period)) best = b
    }
    return best
  }

  /** Sorted: sort_order, code. */
  groups(): Group[] {
    return [...this.groupsM.values()].sort((x, y) => cmp(x.sort_order, y.sort_order) || cmp(x.code, y.code))
  }

  /** Sorted: group sort_order, group code, account sort_order, created_at. Accounts without a group are left out. */
  accounts(): Account[] {
    return [...this.accountsM.values()]
      .filter((a) => this.groupsM.has(a.group_code))
      .sort((x, y) => {
        const gx = this.groupsM.get(x.group_code)!
        const gy = this.groupsM.get(y.group_code)!
        return cmp(gx.sort_order, gy.sort_order) || cmp(gx.code, gy.code)
          || cmp(x.sort_order, y.sort_order) || cmp(x.created_at, y.created_at)
      })
  }

  getAccount(id: string): Account {
    const a = this.accountsM.get(id)
    if (!a) throw new NotFoundError('ไม่พบบัญชี')
    return a
  }

  getGroup(code: string): Group {
    const g = this.groupsM.get(code)
    if (!g) throw new NotFoundError(`ไม่พบกลุ่มบัญชี: '${code}'`)
    return g
  }

  hasGroup(code: string): boolean {
    return this.groupsM.has(code)
  }

  getAllocation(period: string): Allocation | undefined {
    return this.allocationsM.get(period)
  }

  allocations(): Allocation[] {
    return [...this.allocationsM.values()].sort((x, y) => cmp(x.period, y.period))
  }

  hasPeriod(p: string): boolean {
    return this.periodsM.has(p)
  }

  /** Sorted period strings. */
  periods(): string[] {
    return [...this.periodsM.keys()].sort()
  }

  // ---- writes -------------------------------------------------------------

  ensurePeriod(p: string): void {
    if (this.periodsM.has(p)) return
    this.periodsM.set(p, { period: p, created_at: this.now })
    this.touched.periods.add(p)
  }

  /** Upsert/delete one balance. Deletes when `satang` is null; no-op if nothing changes. */
  writeBalance(aid: string, p: string, satang: number | null, source: Source, note: string | null): Balance | null {
    const k = bkey(aid, p)
    const old = this.balancesM.get(k)
    if (satang === null) {
      if (old) {
        this.balancesM.delete(k)
        this.touched.balances.add(k)
      }
      return null
    }
    if (old && old.amount_satang === satang && old.source === source && old.note === note) return old
    const row: Balance = { account_id: aid, period: p, amount_satang: satang, source, note, updated_at: this.now }
    this.balancesM.set(k, row)
    this.touched.balances.add(k)
    return row
  }

  putAccount(a: Account): void {
    this.accountsM.set(a.id, a)
    this.touched.accounts.add(a.id)
  }

  putGroup(g: Group): void {
    this.groupsM.set(g.code, g)
    this.touched.groups.add(g.code)
  }

  putAllocation(a: Allocation): void {
    this.allocationsM.set(a.period, a)
    this.touched.allocations.add(a.period)
  }

  dropAllocation(p: string): void {
    if (this.allocationsM.delete(p)) this.touched.allocations.add(p)
  }

  dropPeriod(p: string): void {
    if (this.periodsM.delete(p)) this.touched.periods.add(p)
  }

  /** Builds the ChangeSet: one final entry per touched key; unchanged keys are left out. */
  finish<T>(result: T): OpResult<T> {
    const c: ChangeSet = emptyChangeSet()
    const diff = <V>(keys: Set<string>, orig: Map<string, V>, cur: Map<string, V>,
      up: (v: V) => void, del?: (k: string, v: V) => void) => {
      for (const k of keys) {
        const o = orig.get(k)
        const n = cur.get(k)
        if (n === undefined) {
          if (o !== undefined && del) del(k, o)
        } else if (o === undefined || !deepEqual(o, n)) {
          up(n)
        }
      }
    }
    diff(this.touched.groups, this.orig.groups, this.groupsM, (v) => c.upsert_groups.push(v))
    diff(this.touched.accounts, this.orig.accounts, this.accountsM, (v) => c.upsert_accounts.push(v))
    diff(this.touched.periods, this.orig.periods, this.periodsM, (v) => c.upsert_periods.push(v),
      (k) => c.delete_periods.push(k))
    diff(this.touched.balances, this.orig.balances, this.balancesM, (v) => c.upsert_balances.push(v),
      (_k, v) => c.delete_balances.push({ account_id: v.account_id, period: v.period }))
    diff(this.touched.allocations, this.orig.allocations, this.allocationsM, (v) => c.upsert_allocations.push(v),
      (k) => c.delete_allocations.push(k))
    return { changes: c, result }
  }
}
