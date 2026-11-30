import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { useFinance } from '../../api/FinanceContext'
import { CenteredMessage } from '../../components/CenteredMessage'
import { useConfirm } from '../../components/ConfirmDialog'
import { MoneyInput } from '../../components/MoneyInput'
import { useToast } from '../../components/Toast'
import { carryForward, deletePeriod, setBalanceNote } from '../../core/balances'
import { ROLES } from '../../core/constants'
import { Draft } from '../../core/draft'
import { formatTHB, signedTHB } from '../../core/money'
import { monthLabel, prevMonth } from '../../core/period'
import { cellStatus, compute, type CellStatus, type MonthSummary } from '../../core/summary'
import type { Account, Balance, FinanceState } from '../../core/types'
import { t } from '../../strings'
import AddMonthForm from './AddMonthForm'
import NoteDialog from './NoteDialog'
import { groupColor, groupLabel } from './groupColor'
import { useBalanceEdit } from './useBalanceEdit'

const COLLAPSED_KEY = 'ffd-collapsed'

function loadCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) || '[]') as string[])
  } catch {
    return new Set()
  }
}
function saveCollapsed(s: Set<string>): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...s]))
  } catch {
    // storage unavailable: folding just does not persist
  }
}

/** Latest earlier period whose balance was not carried (app.js carriedFrom). */
function carriedFrom(s: FinanceState, accountId: string, period: string): string | null {
  const rows = s.balances.filter((b) => b.account_id === accountId && b.period < period && b.source !== 'carried')
  return rows.length ? rows.reduce((x, y) => (x.period > y.period ? x : y)).period : null
}

const CELL_TITLE: Record<CellStatus, string> = {
  missing: 'ยังไม่ได้กรอกยอด',
  not_yet: 'ยังไม่มีบัญชีนี้ในเดือนนี้ (ไม่ใช่ 0)',
  closed: 'บัญชีปิดใช้งานแล้ว',
  entered: '',
  allocated: 'ระบบเติมให้จากการจัดสรรเงินเดือน — เทียบกับแอปธนาคาร แล้วแก้ได้',
  carried: '',
}
/** Literal class strings (style.css td.cell.*) so Tailwind keeps them. */
const INPUT_STYLE: Record<CellStatus, string> = {
  entered: 'bg-transparent',
  allocated: 'bg-sky-50 text-sky-800',
  carried: 'bg-violet-50 text-violet-800',
  missing: 'bg-transparent outline-dashed outline-1 -outline-offset-4 outline-red-400',
  not_yet: 'bg-transparent placeholder:text-stone-300',
  closed: 'bg-transparent placeholder:text-stone-300',
}

/** Footer allocation cell (app.js allocCell). */
function AllocCell({ s }: { s: MonthSummary }) {
  const al = s.allocation
  if (!al) {
    return (
      <Link to={`/alloc/${s.period}`} title={`ใช้เงินเดือนที่เข้าปลาย ${monthLabel(prevMonth(s.period))}`}
        className="inline-block rounded-lg bg-amber-600 px-2 py-1 text-xs font-semibold text-white hover:bg-amber-700">
        จัดสรรเงินเดือน
      </Link>
    )
  }
  const tr = al.calc.transfers
  return (
    <>
      <span title={`A-2 ${formatTHB(tr.A2)} · A-3 ${formatTHB(tr.A3)} · A-1 ${formatTHB(tr.A1)} · LH ${formatTHB(tr.LH)}`}>
        LH {formatTHB(tr.LH)} ✓
      </span>
      <br />
      <Link to={`/alloc/${s.period}`} className="text-xs text-amber-700 underline">เปิด</Link>
    </>
  )
}

/** Desktop balances screen: every month as a column (app.js renderTable / setupTableEvents). */
export default function MonthTable() {
  const { state, isLoading, run } = useFinance()
  const toast = useToast()
  const confirm = useConfirm()
  const { commit } = useBalanceEdit()
  const [collapsed, setCollapsed] = useState<Set<string>>(loadCollapsed)
  const [showInactive, setShowInactive] = useState(false)
  const [adding, setAdding] = useState(false)
  const [noteFor, setNoteFor] = useState<{ account: Account; period: string; entry: Balance } | null>(null)
  const tableRef = useRef<HTMLTableElement>(null)

  const info = useMemo(() => (state ? compute(state) : null), [state])
  const draft = useMemo(() => (state ? new Draft(state, '') : null), [state])

  if (!state || !info || !draft) {
    return <CenteredMessage>{isLoading ? t.states.loading : t.states.loadFailed}</CenteredMessage>
  }

  const P = draft.periods()
  const groups = draft.groups()
  const accounts = draft.accounts()
  const sum = new Map(info.summary.map((s) => [s.period, s]))
  const byKey = new Map(state.balances.map((b) => [`${b.account_id}@${b.period}`, b]))

  const updateCollapsed = (next: Set<string>) => {
    setCollapsed(next)
    saveCollapsed(next)
  }
  const toggleFold = (code: string) => {
    const next = new Set(collapsed)
    if (next.has(code)) next.delete(code)
    else next.add(code)
    updateCollapsed(next)
  }
  const foldAll = () => {
    const codes = groups.map((g) => g.code)
    updateCollapsed(new Set(codes.every((c) => collapsed.has(c)) ? [] : codes))
  }

  /** Enter / ↓ / ↑ move within the same month's column (app.js keydown). Esc is MoneyInput's revert. */
  const onCellKey = (e: KeyboardEvent<HTMLInputElement>, p: string) => {
    if (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const col = [...(tableRef.current?.querySelectorAll<HTMLInputElement>(`input[data-p="${p}"]`) ?? [])]
    const next = col[col.indexOf(e.currentTarget) + (e.key === 'ArrowUp' ? -1 : 1)]
    if (next) next.focus()
    else e.currentTarget.blur()
  }

  const openNote = (account: Account, period: string, entry: Balance | undefined) => {
    if (!entry) return toast.show('กรอกยอดก่อน แล้วจึงใส่หมายเหตุได้', true)
    setNoteFor({ account, period, entry })
  }
  const carry = async (p: string) => {
    if (await confirm(`เติมช่องที่ว่างของ ${p} ด้วยยอดล่าสุดของแต่ละบัญชี?\nยอดเหล่านี้จะถูกทำเครื่องหมาย “ยกมา” จนกว่าคุณจะกรอกยอดจริง`))
      await run((s) => carryForward(s, p), (n) => `ยกยอด ${n} บัญชี`)
  }
  const remove = async (p: string) => {
    if (await confirm(`ลบเดือน ${p} (ยังไม่มียอดบันทึก)?`)) await run((s) => deletePeriod(s, p), 'ลบเดือนแล้ว')
  }

  let body
  if (!accounts.length) {
    body = (
      <p className="py-10 text-center text-stone-500">
        ยังไม่มีบัญชี — เริ่มจากเพิ่มบัญชีใน <Link className="font-semibold text-amber-700 underline" to="/more/accounts">จัดการบัญชี</Link>
      </p>
    )
  } else if (!P.length) {
    body = <p className="py-10 text-center text-stone-500">ยังไม่มีเดือน — เลือกเดือนแล้วกด <b>+ เพิ่มเดือน</b> ด้านบน</p>
  } else {
    const nameTd = 'sticky left-0 z-[1] whitespace-nowrap px-2 py-1 text-left'
    body = (
      <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
        <table ref={tableRef} className="w-max min-w-full border-collapse text-sm tabular-nums">
          <thead>
            <tr className="border-b border-stone-300 bg-stone-50">
              <th className={`${nameTd} bg-stone-50 font-semibold`}>บัญชี</th>
              {P.map((p) => {
                const s = sum.get(p)!
                return (
                  <th key={p} className="min-w-36 px-2 py-1 text-right font-semibold">
                    {monthLabel(p, 'long')}
                    {!s.has_data && !s.allocation && (
                      <button type="button" aria-label={`ลบเดือน ${p}`} title="ลบเดือนว่างนี้" onClick={() => remove(p)}
                        className="ml-1 rounded px-1 text-stone-400 hover:bg-red-50 hover:text-red-600">✕</button>
                    )}
                  </th>
                )
              })}
            </tr>
          </thead>
          {groups.map((g) => {
            const accs = accounts.filter((a) => a.group_code === g.code)
            if (!g.is_active && !showInactive) return null
            if (!accs.length && !g.is_active) return null
            const visible = accs.filter((a) => a.is_active || showInactive)
            const hidden = accs.length - visible.length
            const shut = collapsed.has(g.code)
            const color = groupColor(g.code, groups)
            const foldTitle = `${shut ? 'แสดง' : 'ซ่อน'}รายการบัญชีในกลุ่มนี้`
            return (
              <tbody key={g.code}>
                <tr className={`border-b border-stone-200 font-semibold ${color.head}`}>
                  <td className={`${nameTd} border-l-4 ${color.row} bg-white`} title={g.description ?? undefined}>
                    <span className={`absolute inset-0 -z-[1] ${color.head}`} aria-hidden />
                    <button type="button" aria-expanded={!shut} title={foldTitle} aria-label={`${foldTitle} ${groupLabel(g)}`}
                      onClick={() => toggleFold(g.code)} className="mr-1 w-5 text-stone-600">{shut ? '▸' : '▾'}</button>
                    {groupLabel(g)}
                    {shut && <span className="ml-1 font-normal text-stone-500">({visible.length} บัญชี)</span>}
                    {!g.is_active && <span className="ml-1 font-normal text-stone-500">(ปิดใช้งาน)</span>}
                    {hidden > 0 && <span className="ml-1 font-normal text-stone-500">(+{hidden} บัญชีที่ซ่อน)</span>}
                  </td>
                  {P.map((p) => (
                    <td key={p} className="px-2 py-1 text-right">{formatTHB(sum.get(p)!.group_totals_satang[g.code] ?? null)}</td>
                  ))}
                </tr>
                {!shut && visible.map((a) => (
                  <tr key={a.id} className="border-b border-stone-100">
                    <td className={`${nameTd} border-l-4 bg-white ${color.row} ${a.is_active ? '' : 'text-stone-400'}`} title={a.note ?? undefined}>
                      {a.name}
                      {a.role && (
                        <span className="ml-1 rounded bg-stone-200 px-1.5 text-xs font-medium text-stone-700" title={ROLES[a.role].desc}>
                          {ROLES[a.role].label}
                        </span>
                      )}
                      {!a.is_active && <span className="ml-1 text-xs"> (ปิดใช้งาน)</span>}
                    </td>
                    {P.map((p) => {
                      const s = sum.get(p)!
                      const e = byKey.get(`${a.id}@${p}`)
                      const meta = info.account_meta[a.id]
                      const st = cellStatus(a, p, e, meta.first_period, meta.last_period)
                      let title = CELL_TITLE[st]
                      if (st === 'carried') {
                        const from = carriedFrom(state, a.id, p)
                        title = `ยอดยกมาจาก ${from ? monthLabel(from) : 'เดือนก่อน'} — ยังไม่ได้ตรวจยอดใหม่ (พิมพ์ยอดเพื่อยืนยัน)`
                      }
                      if (e?.note) title += (title ? '\n' : '') + 'หมายเหตุ: ' + e.note
                      const ph = st === 'not_yet' ? 'ยังไม่มี' : st === 'closed' ? '' : '—'
                      const neg = e !== undefined && e.amount_satang < 0
                      const c = s.allocation?.calc
                      const lhNote = c && c.accounts.LH === a.id && c.transfers.LH != null ? c.transfers.LH : null
                      return (
                        <td key={p} title={title || undefined}
                          className={`cell ${st}${e?.note ? ' has-note' : ''}${neg ? ' neg' : ''} relative p-0`}
                          onContextMenu={(ev) => {
                            ev.preventDefault()
                            openNote(a, p, e)
                          }}>
                          {st === 'allocated' && <span aria-hidden className="pointer-events-none absolute left-1 top-1.5 text-xs text-sky-700">⇄</span>}
                          {st === 'carried' && <span aria-hidden className="pointer-events-none absolute left-1 top-1.5 text-xs text-violet-700">↻</span>}
                          {e?.note && <span aria-hidden className="pointer-events-none absolute right-0 top-0 border-[5px] border-transparent border-r-amber-500 border-t-amber-500" />}
                          <MoneyInput
                            key={`${a.id}@${p}`}
                            data-p={p}
                            aria-label={`${a.name} ${p}`}
                            value={e ? e.amount_satang : null}
                            placeholder={ph}
                            onCommit={(text) => commit(a.id, p, text, e)}
                            onKeyDown={(ev) => onCellKey(ev, p)}
                            className={`w-full px-2 py-1 text-right focus:bg-amber-50 focus:outline focus:outline-2 focus:outline-amber-500 ${INPUT_STYLE[st]} ${neg ? 'text-red-600' : ''}`}
                          />
                          {lhNote !== null && (
                            <span className="block px-2 pb-0.5 text-right text-[10.5px] leading-tight text-sky-700"
                              title="ยอดโอนไป LH จากการจัดสรรเงินเดือนของเดือนนี้">(โอน {formatTHB(lhNote)})</span>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            )
          })}
          <tfoot className="border-t-2 border-stone-300">
            <tr className="bg-stone-800 font-semibold text-white">
              <td className={`${nameTd} bg-stone-800`}>รวมสินทรัพย์</td>
              {P.map((p) => <td key={p} className="px-2 py-1 text-right">{formatTHB(sum.get(p)!.total_satang) || '–'}</td>)}
            </tr>
            <tr className="border-b border-stone-200">
              <td className={`${nameTd} bg-white`}>เปลี่ยนแปลงจากเดือนก่อนหน้า</td>
              {P.map((p) => {
                const s = sum.get(p)!
                return s.prev_period ? (
                  <td key={p} className={`px-2 py-1 text-right ${s.change_satang! > 0 ? 'text-green-700' : s.change_satang! < 0 ? 'text-red-600' : ''}`}>
                    {signedTHB(s.change_satang)}
                    <span className="block text-[11px] text-stone-500">เทียบ {monthLabel(s.prev_period)}</span>
                  </td>
                ) : (
                  <td key={p} className="px-2 py-1 text-right text-stone-500">{s.has_data ? 'เดือนแรก' : '–'}</td>
                )
              })}
            </tr>
            <tr className="border-b border-stone-200">
              <td className={`${nameTd} bg-white`}>
                จัดสรรเงินเดือน<span className="block text-[11px] text-stone-500">เงินเดือนที่เข้าปลายเดือนก่อนหน้า</span>
              </td>
              {P.map((p) => <td key={p} className="px-2 py-1 text-right"><AllocCell s={sum.get(p)!} /></td>)}
            </tr>
            <tr>
              <td className={`${nameTd} bg-white`}>สถานะ</td>
              {P.map((p) => {
                const s = sum.get(p)!
                const ok = !s.missing_accounts.length && !s.allocated_count && !s.carried_count && s.has_data
                return (
                  <td key={p} className="px-2 py-1 text-right text-xs">
                    {s.missing_accounts.length > 0 && (
                      <div>
                        <span className="text-red-600">ขาด {s.missing_accounts.length} บัญชี</span>{' '}
                        <button type="button" title="เติมช่องที่ว่างด้วยยอดล่าสุด (ทำเครื่องหมายว่ายกมา)" onClick={() => carry(p)}
                          className="rounded px-1 text-amber-700 underline hover:bg-amber-50">ยกยอด</button>
                      </div>
                    )}
                    {s.allocated_count > 0 && <div className="text-sky-700">⇄ ระบบเติม {s.allocated_count}</div>}
                    {s.carried_count > 0 && <div className="text-violet-700">↻ ยกมา {s.carried_count}</div>}
                    {ok && <div className="text-stone-500">ครบ</div>}
                  </td>
                )
              })}
            </tr>
          </tfoot>
        </table>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-screen-2xl px-4 py-4">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-lg font-semibold">ยอดรายเดือน</h1>
        <span className="rounded bg-sky-50 px-2 py-0.5 text-xs text-sky-700">⇄ ระบบเติมจากการจัดสรร</span>
        <span className="rounded bg-violet-50 px-2 py-0.5 text-xs text-violet-700">↻ ยกมา</span>
        <span className="rounded px-2 py-0.5 text-xs text-red-600 outline-dashed outline-1 outline-red-400">ยังไม่ได้กรอก</span>
        <button type="button" title="ซ่อน/แสดงรายการบัญชีทุกกลุ่ม" onClick={foldAll}
          className="rounded-lg border border-stone-300 px-2 py-1 text-sm hover:bg-stone-100">ซ่อน/แสดงทุกกลุ่ม</button>
        <label className="flex items-center gap-1 text-sm">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
          แสดงบัญชีที่ปิดใช้งาน
        </label>
        {!adding && (
          <button type="button" onClick={() => setAdding(true)}
            className="rounded-lg bg-amber-600 px-3 py-1 text-sm font-semibold text-white hover:bg-amber-700">+ เพิ่มเดือน</button>
        )}
      </div>
      {adding && (
        <div className="mb-3 max-w-md">
          <AddMonthForm periods={P} groups={groups} onCancel={() => setAdding(false)} />
        </div>
      )}
      <p className="mb-2 text-xs text-stone-500">
        กด Enter/Tab เพื่อบันทึก · ช่องว่าง = ยังไม่บันทึก (ไม่นับเป็น 0) · คลิกขวาที่ช่องเพื่อใส่หมายเหตุ
      </p>
      {body}

      {noteFor && (
        <NoteDialog
          title={`${noteFor.account.name} · ${monthLabel(noteFor.period)}`}
          initial={noteFor.entry.note}
          onSave={(note) => run((s) => setBalanceNote(s, noteFor.account.id, noteFor.period, note), 'บันทึกหมายเหตุแล้ว')}
          onClose={() => setNoteFor(null)}
        />
      )}
    </div>
  )
}
