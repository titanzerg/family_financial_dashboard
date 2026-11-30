/// <reference types="node" />
// Compares two backup files (any schema version 1–4) after the migration.
// Usage: npx tsx scripts/compare-backups.ts old.json new.json
// Prints a totals table, then `ตรงกันทั้งหมด` or the differences; exits 1 on a mismatch.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { restoreJson } from '../src/core/backup'
import { formatAmount } from '../src/core/money'
import { compute } from '../src/core/summary'
import type { FinanceState } from '../src/core/types'

export interface PeriodTotal { period: string; old: number | null; new: number | null }
export interface CompareResult { ok: boolean; diffs: string[]; totals: PeriodTotal[] }

/** Only allocation confirmed_at is compared (as an instant); other timestamps are not, so both files are restored with the same fixed "now". */
const FIXED_NOW = '2000-01-01T00:00:00.000Z'

const MISSING_NEW = 'ไม่มีในไฟล์ใหม่'
const MISSING_OLD = 'มีเฉพาะในไฟล์ใหม่'

/** JSON with sorted object keys, so key order never counts as a difference. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`
  }
  return JSON.stringify(v === undefined ? null : v)
}

const amt = (s: number | null | undefined) => (s === null || s === undefined ? '(ว่าง)' : formatAmount(s))
const txt = (s: string | null | undefined) => (s === null || s === undefined ? '(ว่าง)' : JSON.stringify(s))
const sortedUnion = (a: Iterable<string>, b: Iterable<string>) => [...new Set([...a, ...b])].sort()

export function compareBackups(oldJson: unknown, newJson: unknown): CompareResult {
  const o = restoreJson(oldJson, FIXED_NOW)
  const n = restoreJson(newJson, FIXED_NOW)
  const diffs: string[] = []

  // groups
  const oGrp = new Map(o.groups.map((g) => [g.code, g]))
  const nGrp = new Map(n.groups.map((g) => [g.code, g]))
  for (const code of sortedUnion(oGrp.keys(), nGrp.keys())) {
    const a = oGrp.get(code), b = nGrp.get(code)
    if (!a || !b) {
      diffs.push(`กลุ่ม ${code}: ${a ? MISSING_NEW : MISSING_OLD}`)
      continue
    }
    for (const f of ['name_th', 'sort_order', 'is_active', 'description'] as const) {
      if ((a[f] ?? null) !== (b[f] ?? null)) diffs.push(`กลุ่ม ${code} ${f}: ${JSON.stringify(a[f])} → ${JSON.stringify(b[f])}`)
    }
  }

  // periods (the set of months, including months without any balance)
  const oPer = new Set(o.periods.map((p) => p.period))
  const nPer = new Set(n.periods.map((p) => p.period))
  for (const p of sortedUnion(oPer, nPer)) {
    if (!oPer.has(p) || !nPer.has(p)) diffs.push(`รายการเดือน ${p}: ${oPer.has(p) ? MISSING_NEW : MISSING_OLD}`)
  }

  // accounts
  const oAcc = new Map(o.accounts.map((a) => [a.id, a]))
  const nAcc = new Map(n.accounts.map((a) => [a.id, a]))
  const accName = (id: string) => oAcc.get(id)?.name ?? nAcc.get(id)?.name ?? id
  for (const id of sortedUnion(oAcc.keys(), nAcc.keys())) {
    const a = oAcc.get(id), b = nAcc.get(id)
    if (!a || !b) {
      diffs.push(`บัญชี ${id} (${accName(id)}): ${a ? MISSING_NEW : MISSING_OLD}`)
      continue
    }
    for (const f of ['name', 'group_code', 'role', 'is_active', 'sort_order', 'note'] as const) {
      if ((a[f] ?? null) !== (b[f] ?? null)) diffs.push(`บัญชี ${id} ${f}: ${JSON.stringify(a[f])} → ${JSON.stringify(b[f])}`)
    }
  }

  // balances
  const key = (x: { account_id: string; period: string }) => `${x.account_id}@${x.period}`
  const oBal = new Map(o.balances.map((x) => [key(x), x]))
  const nBal = new Map(n.balances.map((x) => [key(x), x]))
  for (const k of sortedUnion(oBal.keys(), nBal.keys())) {
    const a = oBal.get(k), b = nBal.get(k)
    const [id, period] = k.split('@')
    const where = `${accName(id)} ${period}`
    if (!a || !b) {
      diffs.push(`ยอด ${where}: ${a ? `${MISSING_NEW} (เดิม ${amt(a.amount_satang)})` : `${MISSING_OLD} (${amt(b!.amount_satang)})`}`)
      continue
    }
    if (a.amount_satang !== b.amount_satang) diffs.push(`ยอด ${where}: ${amt(a.amount_satang)} → ${amt(b.amount_satang)}`)
    if (a.source !== b.source) diffs.push(`ที่มา ${where}: ${a.source} → ${b.source}`)
    if ((a.note ?? null) !== (b.note ?? null)) diffs.push(`หมายเหตุ ${where}: ${txt(a.note)} → ${txt(b.note)}`)
  }

  // allocations
  const oAl = new Map(o.allocations.map((x) => [x.period, x]))
  const nAl = new Map(n.allocations.map((x) => [x.period, x]))
  for (const p of sortedUnion(oAl.keys(), nAl.keys())) {
    const a = oAl.get(p), b = nAl.get(p)
    if (!a || !b) {
      diffs.push(`จัดสรร ${p}: ${a ? MISSING_NEW : MISSING_OLD}`)
      continue
    }
    for (const f of ['transfers', 'inputs_satang'] as const) {
      const x = stable(a.calc?.[f]), y = stable(b.calc?.[f])
      if (x !== y) diffs.push(`จัดสรร ${p} calc.${f}: ${x} → ${y}`)
    }
    if (stable(a.inputs) !== stable(b.inputs)) diffs.push(`จัดสรร ${p} inputs: ${stable(a.inputs)} → ${stable(b.inputs)}`)
    // restoreJson already gave naive timestamps the Bangkok offset; compare the instants
    if (Date.parse(a.confirmed_at) !== Date.parse(b.confirmed_at)) {
      diffs.push(`จัดสรร ${p} confirmed_at: ${a.confirmed_at} → ${b.confirmed_at}`)
    }
  }

  // computed totals and changes
  const oSum = new Map(compute(o).summary.map((s) => [s.period, s]))
  const nSum = new Map(compute(n).summary.map((s) => [s.period, s]))
  const totals: PeriodTotal[] = []
  for (const p of sortedUnion(oSum.keys(), nSum.keys())) {
    const a = oSum.get(p), b = nSum.get(p)
    totals.push({ period: p, old: a?.total_satang ?? null, new: b?.total_satang ?? null })
    if (!a || !b) {
      // a month missing from the period list is already reported above
      if (oPer.has(p) && nPer.has(p)) diffs.push(`เดือน ${p}: ${a ? MISSING_NEW : MISSING_OLD}`)
      continue
    }
    if (a.total_satang !== b.total_satang) diffs.push(`รวม ${p}: ${amt(a.total_satang)} → ${amt(b.total_satang)}`)
    if (a.change_satang !== b.change_satang) {
      diffs.push(`เปลี่ยนแปลง ${p}: ${amt(a.change_satang)} → ${amt(b.change_satang)}`)
    }
    if (a.prev_period !== b.prev_period) diffs.push(`เทียบกับเดือน ${p}: ${a.prev_period} → ${b.prev_period}`)
    for (const g of sortedUnion(Object.keys(a.group_totals_satang), Object.keys(b.group_totals_satang))) {
      const x = a.group_totals_satang[g] ?? null, y = b.group_totals_satang[g] ?? null
      if (x !== y) diffs.push(`รวมกลุ่ม ${g} ${p}: ${amt(x)} → ${amt(y)}`)
    }
  }

  return { ok: diffs.length === 0, diffs, totals }
}

/** Counts per table, handy for a quick sanity check without printing any amounts. */
export function rowCounts(s: FinanceState): string {
  return `กลุ่ม ${s.groups.length} · บัญชี ${s.accounts.length} · เดือน ${s.periods.length} · ยอด ${s.balances.length}`
    + ` · จัดสรร ${s.allocations.length}`
}

export function readJsonFile(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function main(argv: string[]): number {
  if (argv.length !== 2) {
    console.error('usage: npx tsx scripts/compare-backups.ts old.json new.json')
    return 2
  }
  const [oldJson, newJson] = argv.map(readJsonFile)
  const r = compareBackups(oldJson, newJson)
  console.log(`เดิม: ${rowCounts(restoreJson(oldJson, FIXED_NOW))}`)
  console.log(`ใหม่: ${rowCounts(restoreJson(newJson, FIXED_NOW))}`)
  console.log('')
  console.log(['เดือน', 'รวม (เดิม)', 'รวม (ใหม่)', ''].join('\t'))
  for (const t of r.totals) {
    console.log([t.period, amt(t.old), amt(t.new), t.old === t.new ? 'ตรง' : 'ไม่ตรง'].join('\t'))
  }
  console.log('')
  if (r.ok) {
    console.log('ตรงกันทั้งหมด')
    return 0
  }
  console.log(`ไม่ตรงกัน ${r.diffs.length} รายการ:`)
  for (const d of r.diffs) console.log(`- ${d}`)
  return 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e))
    process.exitCode = 2
  }
}
