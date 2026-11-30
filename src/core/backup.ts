import { MAX_SATANG, ROLES, SCHEMA_VERSION, SOURCES, TRANSFER_ORDER } from './constants'
import { Draft } from './draft'
import { ValidationError } from './errors'
import { formatAmount } from './money'
import { parsePeriod } from './period'
import { compute } from './summary'
import { cleanText } from './text'
import type {
  Account, Allocation, Balance, FinanceState, Group, PeriodRow, Role, Source, StoredCalc,
} from './types'

export { SCHEMA_VERSION }
export const BACKUP_FORMAT = 'family-finance-dashboard/backup'

const SOURCE_TH: Record<Source, string> = { manual: '', carried: ' (ยกมา)', allocated: ' (จัดสรร)' }

// ---- CSV rows ---------------------------------------------------------------

/** Excel-like layout: accounts as rows, one column per month, plus totals and allocations. */
export function exportWideRows(s: FinanceState): string[][] {
  const d = new Draft(s, '')
  const periods = d.periods()
  const accounts = d.accounts()
  const byKey = new Map(d.balances().map((b) => [`${b.account_id}@${b.period}`, b]))
  const summ = new Map(compute(s).summary.map((x) => [x.period, x]))
  const sm = (p: string) => summ.get(p)!
  const rows: string[][] = [['กลุ่ม', 'Account ID', 'บัญชี', 'สถานะ', ...periods]]
  for (const g of d.groups()) {
    for (const a of accounts.filter((x) => x.group_code === g.code)) {
      const cells = periods.map((p) => {
        const e = byKey.get(`${a.id}@${p}`)
        return e === undefined ? '' : formatAmount(e.amount_satang) + SOURCE_TH[e.source]
      })
      rows.push([g.name_th, a.id, a.name, a.is_active ? 'ใช้งาน' : 'ปิดใช้งาน', ...cells])
    }
    rows.push([g.name_th, '', `รวมกลุ่ม ${g.name_th}`, '',
      ...periods.map((p) => formatAmount(sm(p).group_totals_satang[g.code] ?? null))])
  }
  rows.push(['', '', 'รวมสินทรัพย์', '', ...periods.map((p) => formatAmount(sm(p).total_satang))])
  rows.push(['', '', 'เปลี่ยนแปลงจากเดือนก่อนหน้า', '', ...periods.map((p) => formatAmount(sm(p).change_satang))])
  rows.push(['', '', 'เทียบกับเดือน', '', ...periods.map((p) => sm(p).prev_period ?? '')])
  const allocCell = (p: string, fn: (c: StoredCalc) => number | null) => {
    const a = sm(p).allocation
    return a ? formatAmount(fn(a.calc)) : ''
  }
  rows.push(['', '', 'จัดสรร: ยอดบัญชีเงินเดือนหลังเงินเดือนเข้า', '',
    ...periods.map((p) => allocCell(p, (c) => c.inputs_satang.salary))])
  for (const r of TRANSFER_ORDER) {
    rows.push(['', '', `จัดสรร: โอนไป ${ROLES[r].label}`, '',
      ...periods.map((p) => allocCell(p, (c) => c.transfers[r]))])
  }
  return rows
}

export function exportLongRows(s: FinanceState): string[][] {
  const d = new Draft(s, '')
  const accounts = new Map(d.accounts().map((a) => [a.id, a]))
  const rows: string[][] = [['period', 'account_id', 'account_name', 'group_code', 'amount', 'source', 'note',
    'updated_at']]
  for (const b of d.balances()) {
    const a = accounts.get(b.account_id)
    if (!a) continue
    rows.push([b.period, b.account_id, a.name, a.group_code, formatAmount(b.amount_satang), b.source,
      b.note ?? '', b.updated_at])
  }
  return rows
}

// ---- JSON export ------------------------------------------------------------

export interface BackupFile {
  format: string
  schema_version: number
  exported_at: string
  groups: Group[]
  accounts: Account[]
  periods: PeriodRow[]
  balances: Balance[]
  allocations: Allocation[]
}

export function exportJson(s: FinanceState, now: string = new Date().toISOString()): BackupFile {
  const d = new Draft(s, now)
  return {
    format: BACKUP_FORMAT,
    schema_version: SCHEMA_VERSION,
    exported_at: now,
    groups: d.groups(),
    accounts: [...s.accounts].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0)),
    periods: d.periods().map((p) => s.periods.find((r) => r.period === p)!),
    balances: d.balances(),
    allocations: d.allocations(),
  }
}

// ---- restore ----------------------------------------------------------------

/** Mirrors Python's KeyError / TypeError / ValueError, which restore wraps in one Thai message. */
class Incomplete extends Error {}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const has = (o: Obj, k: string) => Object.prototype.hasOwnProperty.call(o, k)

function req(o: unknown, k: string): unknown {
  if (!isObj(o)) throw new Incomplete('ข้อมูลไม่ใช่วัตถุ')
  if (!has(o, k)) throw new Incomplete(`'${k}'`)
  return o[k]
}

function list(v: unknown): unknown[] {
  if (!Array.isArray(v)) throw new Incomplete('ข้อมูลไม่ใช่รายการ')
  return v
}

function str(v: unknown, what: string): string {
  if (typeof v !== 'string') throw new Incomplete(`${what} ต้องเป็นข้อความ`)
  return v
}

/** Like Python int(): numbers are truncated, integer-looking strings parse, everything else is an error. */
function toInt(v: unknown): number {
  if (typeof v === 'boolean') return v ? 1 : 0
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v)
  if (typeof v === 'string' && /^\s*[+-]?\d+\s*$/.test(v)) return Number(v)
  throw new Incomplete(`ค่าตัวเลขไม่ถูกต้อง: ${JSON.stringify(v)}`)
}

const truthy = (v: unknown) => !(v === undefined || v === null || v === false || v === 0 || v === '')

const NAIVE_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/

/** Naive ISO timestamps are Bangkok local time; unparseable values become `now`. */
export function normalizeTimestamp(v: unknown, now: string): string {
  if (typeof v !== 'string') return now
  if (NAIVE_ISO.test(v)) return `${v}+07:00`
  return Number.isNaN(Date.parse(v)) ? now : v
}

const optText = (v: unknown): string | null => (v === undefined || v === null ? null : str(v, 'ข้อความ'))

function parseJsonObject(v: unknown): Obj {
  const parsed = typeof v === 'string' ? (() => {
    try { return JSON.parse(v) } catch { throw new Incomplete('JSON ไม่ถูกต้อง') }
  })() : v
  if (!isObj(parsed)) throw new Incomplete('ข้อมูลการจัดสรรไม่ถูกต้อง')
  return parsed
}

function dup(what: string): never {
  throw new Incomplete(`${what}ซ้ำกัน`)
}

/** Replaces all data with a backup (schema v1–v4). Validates everything first; throws ValidationError, never partial. */
export function restoreJson(data: unknown, now: string = new Date().toISOString()): FinanceState {
  if (!isObj(data) || data.format !== BACKUP_FORMAT) {
    throw new ValidationError('ไฟล์ไม่ใช่ไฟล์สำรองข้อมูลของโปรแกรมนี้')
  }
  const ver = data.schema_version
  if (typeof ver !== 'number' || !Number.isInteger(ver) || ver < 1 || ver > 4) {
    throw new ValidationError(`เวอร์ชันไฟล์สำรองไม่รองรับ: ${ver === undefined ? 'None' : String(ver)}`)
  }
  try {
    const groups: Group[] = []
    const gcodes = new Set<string>()
    for (const g of list(req(data, 'groups'))) {
      const code = str(req(g, 'code'), 'code')
      if (gcodes.has(code)) dup('รหัสกลุ่ม')
      gcodes.add(code)
      const isActive = isObj(g) && has(g, 'is_active') ? truthy(g.is_active) : true
      groups.push({
        code,
        name_th: str(req(g, 'name_th'), 'name_th'),
        name_en: truthy((g as Obj).name_en) ? str((g as Obj).name_en, 'name_en') : '',
        sort_order: toInt(req(g, 'sort_order')),
        description: optText((g as Obj).description),
        is_active: isActive,
      })
    }
    const accounts: Account[] = []
    const roles = new Set<string>()
    const ids = new Set<string>()
    for (const a of list(req(data, 'accounts'))) {
      const gc = req(a, 'group_code')
      if (typeof gc !== 'string' || !gcodes.has(gc)) {
        throw new ValidationError(`บัญชี ${String((a as Obj).id)} อ้างอิงกลุ่มที่ไม่มีอยู่`)
      }
      const rawRole = (a as Obj).role
      const role = truthy(rawRole) ? rawRole : null
      if (role !== null && (typeof role !== 'string' || !Object.prototype.hasOwnProperty.call(ROLES, role) || roles.has(role))) {
        throw new ValidationError('บทบาทบัญชีในไฟล์สำรองไม่ถูกต้อง')
      }
      if (role !== null) roles.add(role as string)
      const id = String(req(a, 'id'))
      if (ids.has(id)) dup('รหัสบัญชี')
      ids.add(id)
      accounts.push({
        id,
        name: cleanText(req(a, 'name'), 'ชื่อบัญชี', true, 100) as string,
        group_code: gc,
        sort_order: toInt(req(a, 'sort_order')),
        note: optText((a as Obj).note),
        is_active: truthy(req(a, 'is_active')),
        role: role as Role | null,
        created_at: normalizeTimestamp(req(a, 'created_at'), now),
        updated_at: normalizeTimestamp(req(a, 'updated_at'), now),
      })
    }
    const periods: PeriodRow[] = []
    const pset = new Set<string>()
    for (const p of list(req(data, 'periods'))) {
      const period = parsePeriod(req(p, 'period'))
      if (pset.has(period)) dup('เดือน')
      pset.add(period)
      periods.push({ period, created_at: normalizeTimestamp(req(p, 'created_at'), now) })
    }
    const balances: Balance[] = []
    const bseen = new Set<string>()
    for (const b of list(req(data, 'balances'))) {
      const aid = req(b, 'account_id')
      const period = req(b, 'period')
      if (typeof aid !== 'string' || !ids.has(aid) || typeof period !== 'string' || !pset.has(period)) {
        throw new ValidationError('ยอดเงินอ้างอิงบัญชีหรือเดือนที่ไม่มีอยู่')
      }
      const amount = req(b, 'amount_satang')
      if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || Math.abs(amount) > MAX_SATANG) {
        throw new ValidationError('ยอดเงินในไฟล์สำรองไม่ถูกต้อง')
      }
      let source: Source
      if (ver === 1) {
        source = truthy(req(b, 'is_carried')) ? 'carried' : 'manual'
      } else if (ver === 2) {
        if (req(b, 'kind') !== 'end') continue
        source = req(b, 'source') === 'carried' ? 'carried' : 'manual'
      } else {
        const src = req(b, 'source')
        if (typeof src !== 'string' || !(SOURCES as readonly string[]).includes(src)) {
          throw new ValidationError('ที่มาของยอดในไฟล์สำรองไม่ถูกต้อง')
        }
        source = src as Source
      }
      const k = `${aid}@${period}`
      if (bseen.has(k)) dup('ยอดเงิน')
      bseen.add(k)
      balances.push({
        account_id: aid, period, amount_satang: amount, source, note: optText((b as Obj).note),
        updated_at: normalizeTimestamp(req(b, 'updated_at'), now),
      })
    }
    const allocations: Allocation[] = []
    if (ver >= 3) {
      const aseen = new Set<string>()
      const raw = has(data, 'allocations') ? list(data.allocations) : []
      for (const m of raw) {
        const period = req(m, 'period')
        if (typeof period !== 'string' || !pset.has(period)) {
          throw new ValidationError('ข้อมูลการจัดสรรในไฟล์สำรองไม่ถูกต้อง')
        }
        if (aseen.has(period)) dup('การจัดสรร')
        aseen.add(period)
        const inputs = parseJsonObject(ver === 3 ? req(m, 'inputs_json') : req(m, 'inputs'))
        const calc = parseJsonObject(ver === 3 ? req(m, 'calc_json') : req(m, 'calc'))
        // the summary, exports and sheet read these two; anything deeper is the app's own data
        if (!isObj(calc.inputs_satang) || !isObj(calc.transfers)) throw new Incomplete('ข้อมูลการจัดสรรไม่ถูกต้อง')
        allocations.push({
          period,
          inputs: inputs as unknown as Allocation['inputs'],
          calc: calc as unknown as StoredCalc,
          confirmed_at: normalizeTimestamp(req(m, 'confirmed_at'), now),
          updated_at: normalizeTimestamp(req(m, 'updated_at'), now),
        })
      }
    }
    return { groups, accounts, periods, balances, allocations }
  } catch (e) {
    if (e instanceof Incomplete) throw new ValidationError(`ไฟล์สำรองข้อมูลไม่สมบูรณ์: ${e.message}`)
    throw e
  }
}
