import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useFinance } from '../../api/FinanceContext'
import { CenteredMessage } from '../../components/CenteredMessage'
import { useConfirm } from '../../components/ConfirmDialog'
import { MoneyInput } from '../../components/MoneyInput'
import { useToast } from '../../components/Toast'
import { carryForward, deletePeriod, editWarnings, setBalance, setBalanceNote } from '../../core/balances'
import { ROLES } from '../../core/constants'
import { Draft } from '../../core/draft'
import { ValidationError } from '../../core/errors'
import { formatTHB, parseAmount, signedTHB } from '../../core/money'
import { currentPeriod, monthLabel, nextMonth, parsePeriod, prevMonth } from '../../core/period'
import { cellStatus, compute, type CellStatus } from '../../core/summary'
import type { Account, Balance, FinanceState } from '../../core/types'
import { t } from '../../strings'
import AddMonthForm from './AddMonthForm'
import NoteDialog from './NoteDialog'
import { groupColor, groupLabel } from './groupColor'

function validPeriod(v: string | null): string | null {
  if (!v) return null
  try {
    return parsePeriod(v)
  } catch {
    return null
  }
}

/** Latest earlier period whose balance was not carried (app.js carriedFrom). */
function carriedFrom(s: FinanceState, accountId: string, period: string): string | null {
  const rows = s.balances.filter((b) => b.account_id === accountId && b.period < period && b.source !== 'carried')
  return rows.length ? rows.reduce((x, y) => (x.period > y.period ? x : y)).period : null
}

const INPUT_STYLE: Record<CellStatus, string> = {
  entered: 'border-stone-300 bg-amber-50/40',
  allocated: 'border-sky-300 bg-sky-50',
  carried: 'border-sky-300 bg-sky-50',
  missing: 'border-red-300 bg-red-50 placeholder:text-red-500',
  not_yet: 'border-stone-200 bg-stone-50 placeholder:text-stone-400',
  closed: 'border-stone-200 bg-stone-100',
}
const PLACEHOLDER: Record<CellStatus, string> = {
  entered: '', allocated: '', carried: '', missing: 'ยังไม่กรอก', not_yet: 'ยังไม่มี', closed: '',
}

/** Mobile balances screen: one month at a time (mockup A). */
export default function MonthView() {
  const { state, isLoading, run } = useFinance()
  const toast = useToast()
  const confirm = useConfirm()
  const [params, setParams] = useSearchParams()
  const [menuOpen, setMenuOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [noteFor, setNoteFor] = useState<{ account: Account; entry: Balance } | null>(null)

  const info = useMemo(() => (state ? compute(state) : null), [state])
  const draft = useMemo(() => (state ? new Draft(state, '') : null), [state])

  if (!state || !info || !draft) {
    return <CenteredMessage>{isLoading ? t.states.loading : t.states.loadFailed}</CenteredMessage>
  }

  const m = validPeriod(params.get('m')) ?? info.latest_period ?? currentPeriod()
  const go = (p: string) => {
    setMenuOpen(false)
    setParams({ m: p })
  }
  const periods = draft.periods()
  const exists = periods.includes(m)
  const sum = info.summary.find((x) => x.period === m) ?? null
  const prevP = [...info.summary].reverse().find((x) => x.period < m && x.has_data)?.period ?? null
  const byKey = new Map(state.balances.map((b) => [`${b.account_id}@${b.period}`, b]))
  const groups = draft.groups()
  const accounts = draft.accounts()

  /** Commit rules from app.js focusout (setupTableEvents). Returns false to keep the typed text. */
  const commit = async (a: Account, text: string, cur: Balance | undefined): Promise<boolean> => {
    let satang: number | null
    try {
      satang = parseAmount(text)
    } catch (e) {
      toast.show(e instanceof ValidationError ? e.message : String(e), true)
      return false
    }
    const old = cur ? cur.amount_satang : null
    const isAuto = cur !== undefined && cur.source !== 'manual'
    // retyping the same number on an automatic cell confirms it (becomes manual)
    if (satang === old && !isAuto) return true
    if (satang === null && old !== null && !(await confirm('ล้างยอดของช่องนี้ (กลับเป็น “ยังไม่บันทึก”)?'))) return true
    const w = editWarnings(state, a.id, m)
    if (w.length && !(await confirm(`การแก้ไขนี้มีผลกับค่าอื่น:\n${w.join('\n')}\n\nบันทึกต่อ?`))) return true
    const saved = await run((s) => setBalance(s, a.id, m, text, null, true),
      (r) => 'บันทึกแล้ว' + (r.propagated.length
        ? ` · อัปเดตยอดอัตโนมัติ ${r.propagated.map((x) => monthLabel(x.period)).join(', ')} แล้ว` : ''))
    // a failed save keeps the typed text in the field so the user can retry
    return saved !== undefined
  }

  const openNote = (account: Account, entry: Balance | undefined) => {
    if (!entry) return toast.show('กรอกยอดก่อน แล้วจึงใส่หมายเหตุได้', true)
    setNoteFor({ account, entry })
  }

  const carry = async () => {
    setMenuOpen(false)
    if (await confirm(`เติมช่องที่ว่างของ ${m} ด้วยยอดล่าสุดของแต่ละบัญชี?\nยอดเหล่านี้จะถูกทำเครื่องหมาย “ยกมา” จนกว่าคุณจะกรอกยอดจริง`))
      await run((s) => carryForward(s, m), (n) => `ยกยอด ${n} บัญชี`)
  }
  const remove = async () => {
    setMenuOpen(false)
    if (await confirm(`ลบเดือน ${m} (ยังไม่มียอดบันทึก)?`)) await run((s) => deletePeriod(s, m), 'ลบเดือนแล้ว')
  }
  const canDelete = exists && sum !== null && !sum.has_data && !sum.allocation

  return (
    <div className="mx-auto max-w-xl px-3 pb-6">
      <header className="sticky top-0 z-10 -mx-3 border-b border-stone-200 bg-stone-100/95 px-3 pb-2 pt-3 backdrop-blur">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold">ยอดรายเดือน</h1>
          <div className="relative">
            <button type="button" aria-label="เมนูเดือน" aria-haspopup="menu" aria-expanded={menuOpen}
              className="min-h-11 min-w-11 rounded-xl text-xl text-stone-600 active:bg-stone-200"
              onClick={() => setMenuOpen((v) => !v)}>⋯</button>
            {menuOpen && (
              <div role="menu" className="absolute right-0 z-20 mt-1 w-64 overflow-hidden rounded-xl border border-stone-200 bg-white shadow-lg">
                {exists && (
                  <button type="button" role="menuitem" className="block w-full px-4 py-3 text-left active:bg-stone-100"
                    onClick={carry}>เติมช่องที่ว่างด้วยยอดล่าสุด</button>
                )}
                {canDelete && (
                  <button type="button" role="menuitem" className="block w-full px-4 py-3 text-left text-red-600 active:bg-stone-100"
                    onClick={remove}>ลบเดือนนี้</button>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="mt-2 flex items-center justify-between">
          <button type="button" aria-label="เดือนก่อนหน้า" onClick={() => go(prevMonth(m))}
            className="min-h-11 min-w-11 rounded-xl bg-stone-200 text-xl active:bg-stone-300">‹</button>
          <div className="text-center">
            <div className="font-semibold">{monthLabel(m)}</div>
            {!exists && <div className="text-xs text-stone-500">ยังไม่ได้เพิ่มเดือนนี้ — กรอกยอดเพื่อเริ่มเดือนนี้</div>}
          </div>
          <button type="button" aria-label="เดือนถัดไป" onClick={() => go(nextMonth(m))}
            className="min-h-11 min-w-11 rounded-xl bg-stone-200 text-xl active:bg-stone-300">›</button>
        </div>
      </header>

      {accounts.length === 0 ? (
        <p className="py-10 text-center text-stone-500">
          ยังไม่มีบัญชี — เริ่มจากเพิ่มบัญชีใน <Link className="font-semibold text-amber-700 underline" to="/more/accounts">จัดการบัญชี</Link>
        </p>
      ) : (
        groups.map((g) => {
          const accs = accounts.filter((a) => a.group_code === g.code && (a.is_active || byKey.has(`${a.id}@${m}`)))
          if (!accs.length) return null
          const color = groupColor(g.code, groups)
          const gTotal = sum?.group_totals_satang[g.code] ?? null
          return (
            <section key={g.code} className="mt-3">
              <h2 title={g.description ?? undefined}
                className={`flex justify-between rounded-lg border-l-4 px-2 py-1 text-xs font-semibold ${color.head}`}>
                <span>{groupLabel(g)}</span>
                {gTotal !== null && <span className="tabular-nums text-stone-600">{formatTHB(gTotal)}</span>}
              </h2>
              <ul>
                {accs.map((a) => {
                  const e = byKey.get(`${a.id}@${m}`)
                  const meta = info.account_meta[a.id]
                  const st = cellStatus(a, m, e, meta.first_period, meta.last_period)
                  const prev = prevP ? byKey.get(`${a.id}@${prevP}`) : undefined
                  const change = e && prev ? e.amount_satang - prev.amount_satang : null
                  const from = st === 'carried' ? carriedFrom(state, a.id, m) : null
                  return (
                    <li key={a.id} className={`flex items-center gap-2 border-b border-stone-200 py-2 pl-2 ${a.is_active ? '' : 'opacity-60'}`}>
                      <div className="min-w-0 flex-1">
                        <div className="truncate" title={a.note ?? undefined}>{a.name}</div>
                        <div className="flex flex-wrap items-center gap-x-2 text-xs text-stone-500">
                          {a.role && (
                            <span className="rounded bg-stone-200 px-1.5 font-medium text-stone-700" title={ROLES[a.role].desc}>
                              {ROLES[a.role].label}
                            </span>
                          )}
                          {change !== null && prevP && (
                            <span className={change > 0 ? 'text-green-700' : change < 0 ? 'text-red-600' : ''}>
                              {signedTHB(change)} จาก {monthLabel(prevP)}
                            </span>
                          )}
                          {e?.note && <span className="truncate italic">{e.note}</span>}
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <MoneyInput
                          key={`${a.id}@${m}`}
                          aria-label={`${a.name} ${m}`}
                          value={e ? e.amount_satang : null}
                          placeholder={PLACEHOLDER[st]}
                          onCommit={(text) => commit(a, text, e)}
                          className={`min-h-11 w-36 rounded-xl border px-2 text-right tabular-nums ${INPUT_STYLE[st]} ${e && e.amount_satang < 0 ? 'text-red-600' : ''}`}
                        />
                        <span className="w-4 text-center text-sky-700">
                          {st === 'allocated' && <span title="ระบบเติมให้จากการจัดสรรเงินเดือน — เทียบกับแอปธนาคาร แล้วแก้ได้">⇄</span>}
                          {st === 'carried' && (
                            <span title={`ยอดยกมาจาก ${from ? monthLabel(from) : 'เดือนก่อน'} — ยังไม่ได้ตรวจยอดใหม่ (พิมพ์ยอดเพื่อยืนยัน)`}>↻</span>
                          )}
                        </span>
                        <button type="button" aria-label={`หมายเหตุ ${a.name}`} onClick={() => openNote(a, e)}
                          className={`min-h-11 min-w-9 rounded-lg text-lg ${e?.note ? 'text-amber-700' : 'text-stone-400'} active:bg-stone-200`}>
                          ✎
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })
      )}

      <div data-testid="month-total" className="mt-4 flex items-center justify-between rounded-xl bg-stone-800 px-4 py-3 text-white">
        <span>รวม {monthLabel(m)}</span>
        <span className="font-semibold tabular-nums">{sum?.total_satang != null ? formatTHB(sum.total_satang) : '–'}</span>
      </div>
      {sum && (
        <div className="mt-2 flex flex-wrap gap-x-3 px-1 text-xs text-stone-600">
          {sum.prev_period && <span>{signedTHB(sum.change_satang)} เทียบ {monthLabel(sum.prev_period)}</span>}
          {sum.missing_accounts.length > 0 && <span className="text-red-600">ขาด {sum.missing_accounts.length} บัญชี</span>}
          {sum.allocated_count > 0 && <span className="text-sky-700">⇄ ระบบเติม {sum.allocated_count}</span>}
          {sum.carried_count > 0 && <span className="text-sky-700">↻ ยกมา {sum.carried_count}</span>}
        </div>
      )}
      {adding ? (
        <AddMonthForm periods={periods} groups={groups} onCancel={() => setAdding(false)} />
      ) : (
        <button type="button" onClick={() => setAdding(true)}
          className="mt-4 min-h-11 w-full rounded-xl border border-dashed border-stone-400 text-stone-700 active:bg-stone-200">
          + เพิ่มเดือน
        </button>
      )}

      {noteFor && (
        <NoteDialog
          title={`${noteFor.account.name} · ${monthLabel(m)}`}
          initial={noteFor.entry.note}
          onSave={(note) => run((s) => setBalanceNote(s, noteFor.account.id, m, note), 'บันทึกหมายเหตุแล้ว')}
          onClose={() => setNoteFor(null)}
        />
      )}
    </div>
  )
}
