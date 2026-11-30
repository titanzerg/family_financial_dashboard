import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useFinance } from '../../api/FinanceContext'
import { Button } from '../../components/Button'
import { CenteredMessage } from '../../components/CenteredMessage'
import { useConfirm } from '../../components/ConfirmDialog'
import { useToast } from '../../components/Toast'
import { confirmAllocation, deleteAllocation, previewAllocation, type PreviewRow } from '../../core/allocation'
import { ALLOC_INPUTS, ROLES } from '../../core/constants'
import { ValidationError } from '../../core/errors'
import { formatAmount, formatTHB, parseAmount } from '../../core/money'
import { currentPeriod, monthLabel, nextMonth, parsePeriod, prevMonth } from '../../core/period'
import type { FinanceState, Role } from '../../core/types'
import { t } from '../../strings'
import { groupColor, groupLabel } from '../balances/groupColor'

type InputKey = keyof typeof ALLOC_INPUTS
type Inputs = Record<InputKey, string>
const FIELDS: InputKey[] = ['salary', 'a2', 'a3', 'keep']
const fmt = formatTHB

function validPeriod(v: string | undefined): string | null {
  if (!v) return null
  try {
    return parsePeriod(v)
  } catch {
    return null
  }
}

/** Without a period: the latest month if it has no allocation yet, else the month after it. */
function defaultPeriod(s: FinanceState): string {
  const periods = s.periods.map((p) => p.period).sort()
  const latest = periods[periods.length - 1]
  if (!latest) return currentPeriod()
  return s.allocations.some((a) => a.period === latest) ? nextMonth(latest) : latest
}

/** Salary allocation — จัดสรรเงินเดือน, step by step (mockup A): inputs → transfers → review balances. */
export default function AllocationPage() {
  const { state, isLoading } = useFinance()
  const params = useParams()
  if (!state) return <CenteredMessage>{isLoading ? t.states.loading : t.states.loadFailed}</CenteredMessage>
  const period = validPeriod(params.period) ?? defaultPeriod(state)
  return <Wizard key={period} period={period} state={state} />
}

/** app.js rowSource: where the proposed balance comes from. */
function rowSource(r: PreviewRow): { text: string; kind: 'manual' | 'transfer' | 'auto' } {
  const w = r.why
  if (r.keeps_manual) {
    return { kind: 'manual', text: `กรอกเองไว้ — คงค่าเดิม (ระบบคำนวณได้ ${r.default_satang == null ? '–' : fmt(r.default_satang)})` }
  }
  if (r.default_source === 'allocated') {
    if (w.role === 'A2' || w.role === 'A3') return { kind: 'transfer', text: `⇄ เติมให้ครบ ${fmt(r.default_satang)}` }
    if (w.role === 'SAL') return { kind: 'transfer', text: '⇄ เงินที่ค้างไว้ในบัญชีเงินเดือน' }
    if (w.base_satang == null) {
      return { kind: 'manual', text: `ไม่มียอดเดือนก่อน — กรอกเอง (ยอดโอน ${fmt(w.transfer_satang ?? null)})` }
    }
    return {
      kind: 'transfer',
      text: `⇄ ยอด ${monthLabel(w.base_period)} ${fmt(w.base_satang)} + โอน ${fmt(w.transfer_satang ?? null)}`,
    }
  }
  if (w.base_satang == null) return { kind: 'manual', text: 'ไม่มียอดก่อนหน้า — กรอกเองได้' }
  return { kind: 'auto', text: `↳ ยกจาก ${monthLabel(w.base_period)}` }
}

const SRC_STYLE = { manual: 'text-amber-700', transfer: 'text-sky-700', auto: 'text-stone-500' } as const

/** True when the typed value would change the saved one (app.js markChangedRows). */
function isChanged(text: string, orig: number | null): boolean {
  if (orig === null) return false
  try {
    return parseAmount(text) !== orig
  } catch {
    return true
  }
}

function Wizard({ period, state }: { period: string; state: FinanceState }) {
  const { run, pending } = useFinance()
  const confirm = useConfirm()
  const toast = useToast()
  const navigate = useNavigate()
  const saving = useRef(false)
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [inputs, setInputs] = useState<Inputs>(() => {
    const al = state.allocations.find((a) => a.period === period)
    const init: Inputs = { salary: '', a2: '', a3: '', keep: '0' }
    if (al) for (const k of FIELDS) init[k] = al.inputs[k] ?? init[k]
    return init
  })
  // step-3 values the user typed (account id -> text); unlisted accounts show the proposed value
  const [edits, setEdits] = useState<Record<string, string>>({})

  const pv = useMemo(() => {
    try {
      return { ok: previewAllocation(state, period, inputs), error: null }
    } catch (e) {
      return { ok: null, error: e instanceof ValidationError ? e.message : String(e) }
    }
  }, [state, period, inputs])

  const preview = pv.ok
  const calc = preview?.calc ?? null
  const complete = !!calc?.complete
  const shown = complete ? step : 1
  const allocation = state.allocations.find((a) => a.period === period)
  const roleName = (r: Role) => state.accounts.find((a) => a.role === r)?.name || 'ยังไม่ได้กำหนด'
  const help: Record<InputKey, string> = {
    salary: roleName('SAL'), a2: roleName('A2'), a3: roleName('A3'), keep: 'ปกติ 0 = โอนที่เหลือไป LH ทั้งหมด',
  }
  const rowValue = (r: PreviewRow) => edits[r.account_id] ?? formatAmount(r.proposed_satang)
  const goBalances = () => navigate(`/balances?m=${period}`)

  const setInput = (k: InputKey, v: string) => {
    setInputs((x) => ({ ...x, [k]: v }))
    setEdits({}) // the proposed balances change with the inputs (app.js re-renders the rows)
  }
  const onInputKey = (e: KeyboardEvent<HTMLInputElement>, i: number) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const next = document.getElementById(`alloc-in-${FIELDS[i + 1]}`)
    if (next) next.focus()
    else e.currentTarget.blur()
  }

  const applyDefaults = () => {
    if (!preview) return
    setEdits(Object.fromEntries(preview.rows.map((r) => [r.account_id, formatAmount(r.default_satang)])))
  }

  const changedCount = preview
    ? preview.rows.filter((r) => isChanged(rowValue(r), r.existing ? r.existing.amount_satang : null)).length
    : 0

  // One save/remove at a time. The guard is released only when the user cancels or the write
  // fails: after a successful write the page is leaving (navigate runs in a transition, so the
  // wizard stays mounted for a moment) and a second click must not start a second save.
  const [leaving, setLeaving] = useState(false)
  const guardedAction = async (action: () => Promise<boolean>) => {
    if (saving.current) return
    saving.current = true
    let done = false
    try {
      done = await action()
    } finally {
      if (done) setLeaving(true)
      else saving.current = false
    }
    if (done) goBalances()
  }

  const save = () => guardedAction(async () => {
    if (!preview || !calc?.complete) return false
    const negatives = calc.negatives
    const balances = Object.fromEntries(preview.rows.map((r) => [r.account_id, rowValue(r)]))
    // invalid text first: otherwise it counts as a changed row and is only reported after the confirms
    for (const r of preview.rows) {
      try {
        parseAmount(rowValue(r))
      } catch (e) {
        toast.show(`${r.account_name}: ${e instanceof ValidationError ? e.message : String(e)}`, true)
        return false
      }
    }
    if (negatives.length && !(await confirm(`ยอดโอนติดลบ (${negatives.join(', ')})\nยืนยันบันทึกตามนี้?`))) return false
    if (changedCount && !(await confirm(`มี ${changedCount} บัญชีที่ยอดเดิมจะถูกเปลี่ยน (ไฮไลต์ไว้) — ยืนยัน?`))) return false
    const res = await run(
      (s) => confirmAllocation(s, period, inputs, balances, negatives.length > 0),
      (r) => `บันทึกยอด ${monthLabel(period)} แล้ว`
        + (r.propagated.length ? ` · อัปเดตยอดอัตโนมัติเดือนถัดไป ${r.propagated.length} ช่อง` : ''),
    )
    return res !== undefined
  })

  const remove = () => guardedAction(async () => {
    const ok = await confirm(
      `ลบการจัดสรรเงินเดือนของ ${monthLabel(period)}?\nยอดเงินทุกช่องยังอยู่ครบ (ช่องที่ระบบเติมจะกลายเป็น “กรอกเอง”)`)
    if (!ok) return false
    const done = await run((s) => {
      const r = deleteAllocation(s, period)
      return { changes: r.changes, result: true }
    }, 'ลบการจัดสรรแล้ว')
    return !!done
  })

  const problems = pv.error ? [pv.error] : calc?.problems ?? []
  const groups = new Map(state.groups.map((g) => [g.code, g]))

  return (
    <div className="mx-auto max-w-2xl px-4 py-4">
      <div className="mb-1 flex items-start justify-between gap-3">
        <h1 className="text-lg font-semibold text-stone-900">จัดสรรเงินเดือน · ยอดเดือน {monthLabel(period, 'long')}</h1>
        <span className="shrink-0 pt-1 text-sm text-stone-500">{shown} / 3</span>
      </div>
      <p className="text-sm text-stone-500">
        ใช้เงินเดือนที่เข้าปลาย {monthLabel(prevMonth(period), 'long')} · ทำหลังจ่ายบัตรเครดิตจาก A-2/A-3 แล้ว
        {allocation && (
          <> · <b>ยืนยันไว้แล้วเมื่อ {new Date(allocation.confirmed_at).toLocaleString('th-TH', {
            dateStyle: 'medium', timeStyle: 'short' })}</b></>
        )}
      </p>
      <div className="my-3 flex gap-1" aria-hidden>
        {[1, 2, 3].map((n) => (
          <span key={n} data-testid="step-bar"
            className={`h-1 flex-1 rounded-full ${n <= shown ? 'bg-amber-600' : 'bg-stone-200'}`} />
        ))}
      </div>

      {shown === 1 && (
        <section>
          <StepHeading n={1}>กรอกยอดจากแอปธนาคาร</StepHeading>
          <div className="space-y-3">
            {FIELDS.map((k, i) => (
              <div key={k}>
                <label htmlFor={`alloc-in-${k}`} className="block text-sm text-stone-700">{ALLOC_INPUTS[k]}</label>
                <small id={`alloc-help-${k}`} className="block text-xs text-stone-500">{help[k]}</small>
                <input id={`alloc-in-${k}`} inputMode="decimal" autoComplete="off" placeholder="0.00"
                  aria-describedby={`alloc-help-${k}`} value={inputs[k]}
                  onChange={(e) => setInput(k, e.target.value)} onKeyDown={(e) => onInputKey(e, i)}
                  className="mt-1 w-full rounded-xl border border-stone-300 bg-amber-50/40 px-3 py-2 text-right text-lg tabular-nums" />
              </div>
            ))}
          </div>
          <Problems items={problems} />
          <Button className="mt-4 w-full" disabled={!complete} onClick={() => setStep(2)}>ถัดไป</Button>
          {preview?.confirmed && (
            <Button variant="ghost" className="mt-2 w-full text-red-700" disabled={pending || leaving}
              title="ลบการจัดสรรของเดือนนี้ (ยอดเงินยังอยู่ครบ)" onClick={() => void remove()}>
              ลบการจัดสรร
            </Button>
          )}
        </section>
      )}

      {shown === 2 && calc && (
        <section>
          <StepHeading n={2}>รายการโอน (ทำตามลำดับในแอปธนาคาร)</StepHeading>
          <ol className="space-y-2">
            {calc.items.map((it, n) => (
              <li key={it.role} data-testid="transfer"
                className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-3 ${
                  it.negative ? 'border-red-300 bg-red-50' : 'border-stone-200 bg-white'}`}>
                <div className="flex min-w-0 items-center gap-3">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-600 text-sm font-semibold text-white">
                    {n + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold" data-testid="transfer-label">{it.label}</div>
                    <div className="truncate text-xs text-stone-500">
                      {it.account_id ? it.account_name : <span className="text-red-600">ยังไม่ได้กำหนด</span>}
                    </div>
                    <div className="text-xs text-stone-400">{it.formula}</div>
                  </div>
                </div>
                <b data-testid="transfer-amount"
                  className={`shrink-0 text-2xl tabular-nums ${it.negative ? 'text-red-700' : 'text-stone-900'}`}>
                  {it.amount_satang == null ? '–' : (it.negative ? '⚠ ' : '') + fmt(it.amount_satang)}
                </b>
              </li>
            ))}
          </ol>
          <div className="mt-3 flex items-center justify-between border-t border-stone-200 pt-3" data-testid="transfer-total">
            <span className="text-sm text-stone-600">รวมโอนออกจากบัญชีเงินเดือน (เหลือ {fmt(calc.inputs_satang.keep)})</span>
            <b className="text-lg tabular-nums">{fmt(calc.total_out_satang)}</b>
          </div>
          {calc.negatives.length > 0 && (
            <Problems items={[`⚠ ยอดโอนติดลบ: ${calc.negatives.join(', ')} — ระบบไม่ปรับเป็น 0 ให้ ตรวจตัวเลขที่กรอกก่อนยืนยัน`]} />
          )}
          <Button className="mt-4 w-full" onClick={() => setStep(3)}>โอนเสร็จแล้ว → ตรวจยอด</Button>
          <BackLink onClick={() => setStep(1)}>‹ กลับไปแก้ตัวเลข</BackLink>
        </section>
      )}

      {shown === 3 && preview && calc && (
        <section>
          <StepHeading n={3}>โอนเสร็จแล้ว → ตรวจยอดเดือน {monthLabel(period)} ทุกบัญชี</StepHeading>
          <p className="mb-2 text-xs text-stone-500">
            ระบบเติมให้ล่วงหน้า เทียบกับแอปธนาคารแล้วแก้ได้ทุกช่อง · ค่าที่ต่างจากที่ระบบคำนวณจะบันทึกเป็น “กรอกเอง”
            และจะไม่ถูกเขียนทับอัตโนมัติ · ช่องว่าง = ไม่บันทึกยอด
          </p>
          <Button variant="secondary" className="mb-3" onClick={applyDefaults}>ใช้ค่าที่ระบบคำนวณทุกช่อง</Button>
          <div className="space-y-3">
            {groupRows(preview.rows).map(([code, rows]) => {
              const g = groups.get(code)
              const color = groupColor(code, state.groups)
              return (
                <div key={code} className={`overflow-hidden rounded-xl border-l-4 bg-white ${color.row}`}>
                  <div className={`px-3 py-1.5 text-sm font-semibold ${color.head}`}>{g ? groupLabel(g) : code}</div>
                  {rows.map((r) => {
                    const ex = r.existing
                    const value = rowValue(r)
                    const changed = isChanged(value, ex ? ex.amount_satang : null)
                    const src = rowSource(r)
                    return (
                      <div key={r.account_id} data-testid={`row-${r.account_name}`} data-changed={changed || undefined}
                        title={changed && ex ? `จะเปลี่ยนจากยอดที่บันทึกไว้ ${fmt(ex.amount_satang)}` : undefined}
                        className={`flex items-center gap-3 border-t border-stone-100 px-3 py-2 ${changed ? 'bg-amber-100' : ''}`}>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm text-stone-800">
                            {r.account_name}
                            {r.role && (
                              <span className="ml-1 rounded bg-stone-200 px-1 text-xs text-stone-700">{ROLES[r.role].label}</span>
                            )}
                          </div>
                          <div className={`text-xs ${SRC_STYLE[src.kind]}`}>{src.text}</div>
                          <div className="text-xs text-stone-400">ยอดที่บันทึกอยู่ {ex ? fmt(ex.amount_satang) : '–'}</div>
                        </div>
                        <input aria-label={r.account_name} inputMode="decimal" autoComplete="off" placeholder="—"
                          value={value} onChange={(e) => setEdits((x) => ({ ...x, [r.account_id]: e.target.value }))}
                          className="w-36 shrink-0 rounded-lg border border-stone-300 px-2 py-1.5 text-right tabular-nums" />
                      </div>
                    )
                  })}
                </div>
              )
            })}
          </div>
          <Button className="mt-4 w-full" pending={pending} disabled={leaving} onClick={() => void save()}>
            โอนเสร็จแล้ว — บันทึกยอด
          </Button>
          <BackLink onClick={() => setStep(2)}>‹ กลับไปดูรายการโอน</BackLink>
        </section>
      )}
    </div>
  )
}

/** Preview rows come in group order; split them into consecutive runs per group. */
function groupRows(rows: PreviewRow[]): [string, PreviewRow[]][] {
  const out: [string, PreviewRow[]][] = []
  for (const r of rows) {
    const last = out[out.length - 1]
    if (last && last[0] === r.group_code) last[1].push(r)
    else out.push([r.group_code, [r]])
  }
  return out
}

function StepHeading({ n, children }: { n: number; children: ReactNode }) {
  return (
    <h2 className="mb-3 flex items-center gap-2 font-semibold text-stone-900">
      <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-stone-800 text-xs text-white">{n}</span>
      {children}
    </h2>
  )
}

function Problems({ items }: { items: string[] }) {
  if (!items.length) return null
  return (
    <div className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
      {items.map((p) => <div key={p}>{p}</div>)}
    </div>
  )
}

function BackLink({ onClick, children }: { onClick(): void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="mt-3 block w-full py-2 text-center text-sm text-stone-500">
      {children}
    </button>
  )
}
