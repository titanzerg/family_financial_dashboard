import { LH_RESERVE_RANGE_SATANG, ROLES } from '../../core/constants'
import { Draft } from '../../core/draft'
import { monthLabel } from '../../core/period'
import { compute, type MonthSummary } from '../../core/summary'
import type { FinanceState, Role, StoredCalc } from '../../core/types'

export interface GroupRow {
  code: string
  label: string
  description: string
  satang: number | null
  delta: number | null
  pct: number | null
}

export interface AccountRow {
  id: string
  name: string
  group_code: string
  roleLabel: string | null
  satang: number | null
  source: 'manual' | 'carried' | 'allocated' | null
  delta: number | null
  verified: string | null
}

export interface DashboardModel {
  periods: string[]
  selected: string | null
  notices: string[]
  total: number | null
  prev: MonthSummary | null
  change: number | null
  lh: { exists: boolean; satang: number | null; status: 'below' | 'within' | 'above' | null; range: readonly [number, number] }
  allocation: StoredCalc | null
  groups: GroupRow[]
  accounts: AccountRow[]
  trend: { period: string; total_satang: number }[]
}

/** Everything the dashboard shows for one month (app.js renderDashboard), as plain data. */
export function dashboardModel(state: FinanceState, period: string | null): DashboardModel {
  const info = compute(state)
  const withData = info.summary.filter((s) => s.has_data)
  const empty: DashboardModel = {
    periods: [], selected: null, notices: [], total: null, prev: null, change: null,
    lh: { exists: false, satang: null, status: null, range: LH_RESERVE_RANGE_SATANG },
    allocation: null, groups: [], accounts: [], trend: [],
  }
  if (!withData.length) return empty

  const selected = period && withData.some((s) => s.period === period) ? period : info.latest_period!
  const bySum = new Map(info.summary.map((s) => [s.period, s]))
  const s = bySum.get(selected)!
  const prev = s.prev_period ? bySum.get(s.prev_period)! : null
  const d = new Draft(state, '')
  const accounts = d.accounts()
  const nameOf = (id: string) => accounts.find((a) => a.id === id)?.name ?? id
  const bal = new Map(d.balances().map((b) => [`${b.account_id}@${b.period}`, b]))
  const gt = s.group_totals_satang

  const notices: string[] = []
  if (s.missing_accounts.length) {
    notices.push(`เดือนนี้ยังไม่ได้กรอก ${s.missing_accounts.length} บัญชี (${s.missing_accounts.map(nameOf).join(', ')}) — ยอดรวมจึงยังไม่ครบ`)
  }
  if (s.carried_count) {
    notices.push(`มี ${s.carried_count} บัญชีที่ใช้ยอดยกมาจากเดือนก่อน (${s.carried_accounts.map(nameOf).join(', ')}) — ยังไม่ใช่ยอดที่ตรวจใหม่`)
  }
  if (s.allocated_count) notices.push(`มี ${s.allocated_count} บัญชีที่ระบบเติมให้จากการจัดสรรเงินเดือน — ควรเทียบกับแอปธนาคาร`)
  if (prev && prev.missing_accounts.length) {
    notices.push(`เดือนที่ใช้เปรียบเทียบ (${monthLabel(prev.period)}) มีข้อมูลไม่ครบ ${prev.missing_accounts.length} บัญชี`)
  }

  const lhAcc = accounts.find((a) => a.role === 'LH')
  const lhSatang = lhAcc ? bal.get(`${lhAcc.id}@${selected}`)?.amount_satang ?? null : null
  const [lo, hi] = LH_RESERVE_RANGE_SATANG
  const lhStatus = lhSatang === null ? null : lhSatang < lo ? 'below' : lhSatang > hi ? 'above' : 'within'

  const groups: GroupRow[] = d.groups()
    .filter((g) => g.is_active || gt[g.code] != null)
    .map((g) => {
      const v = gt[g.code] ?? null
      const pv = prev ? prev.group_totals_satang[g.code] ?? null : null
      return {
        code: g.code,
        label: (g.code.length === 1 ? `${g.code} · ` : '') + g.name_th,
        description: g.description ?? '',
        satang: v,
        delta: v !== null && pv !== null ? v - pv : null,
        pct: v === null ? null : s.total_satang ? Math.round(((v ?? 0) / s.total_satang) * 1000) / 10 : 0,
      }
    })

  const rows: AccountRow[] = accounts
    .filter((a) => a.is_active || bal.has(`${a.id}@${selected}`))
    .map((a) => {
      const e = bal.get(`${a.id}@${selected}`)
      const pe = prev ? bal.get(`${a.id}@${prev.period}`) : undefined
      let verified: string | null = null
      if (e && e.source !== 'carried') verified = selected
      else {
        const earlier = d.balances().filter((b) => b.account_id === a.id && b.period < selected && b.source !== 'carried')
        verified = earlier.length ? earlier.reduce((x, y) => (x.period > y.period ? x : y)).period : null
      }
      return {
        id: a.id, name: a.name, group_code: a.group_code,
        roleLabel: a.role ? ROLES[a.role as Role].label : null,
        satang: e ? e.amount_satang : null,
        source: e ? e.source : null,
        delta: e && pe ? e.amount_satang - pe.amount_satang : null,
        verified,
      }
    })

  return {
    periods: withData.map((x) => x.period).reverse(),
    selected,
    notices,
    total: s.total_satang,
    prev,
    change: s.change_satang,
    lh: { exists: !!lhAcc, satang: lhSatang, status: lhStatus, range: LH_RESERVE_RANGE_SATANG },
    allocation: s.allocation?.calc ?? null,
    groups,
    accounts: rows,
    trend: withData.map((x) => ({ period: x.period, total_satang: x.total_satang! })),
  }
}
