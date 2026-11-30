import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useFinance } from '../../api/FinanceContext'
import { CenteredMessage } from '../../components/CenteredMessage'
import { LH_RESERVE_RANGE_SATANG, ROLES, TRANSFER_ORDER } from '../../core/constants'
import { formatTHB, signedTHB } from '../../core/money'
import { monthLabel } from '../../core/period'
import { t } from '../../strings'
import { groupColor } from '../balances/groupColor'
import TrendChart from './TrendChart'
import { dashboardModel } from './dashboardModel'

const fmt = formatTHB
const short = (s: number) => formatTHB(s).replace(/\.00$/, '')

function Card({ id, title, className = '', children }: { id: string; title?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section data-card={id} className={`rounded-xl border border-stone-200 bg-white p-4 ${className}`}>
      {title && <h3 className="mb-2 text-sm font-semibold text-stone-700">{title}</h3>}
      {children}
    </section>
  )
}

/** Dashboard — แดชบอร์ด: stacked cards on mobile, two columns from md. */
export default function DashboardPage() {
  const { state, isLoading } = useFinance()
  const [period, setPeriod] = useState<string | null>(null)
  const m = useMemo(() => (state ? dashboardModel(state, period) : null), [state, period])
  if (!state || !m) return <CenteredMessage>{isLoading ? t.states.loading : t.states.loadFailed}</CenteredMessage>
  if (!m.selected) {
    return (
      <div className="p-4">
        <Card id="empty">ยังไม่มียอดที่บันทึก — กรอกยอดในแท็บ <b>ยอด</b> ก่อน</Card>
      </div>
    )
  }
  const sel = m.selected
  const lhNote = m.lh.status === 'below' ? <> · <b>ต่ำกว่าช่วงที่ตั้งใจไว้</b></>
    : m.lh.status === 'above' ? ' · สูงกว่าช่วงที่ตั้งใจไว้ (รวมเงินค่างวดที่ยังไม่โอนออก)'
    : m.lh.status === 'within' ? ' · อยู่ในช่วงที่ตั้งใจไว้' : ''
  const [lo, hi] = LH_RESERVE_RANGE_SATANG
  const maxAbs = Math.max(1, ...m.groups.map((g) => Math.abs(g.satang ?? 0)))
  const al = m.allocation
  const lhGroup = state.accounts.find((a) => a.role === 'LH')?.group_code
  const lhBorder = lhGroup ? groupColor(lhGroup, state.groups).row : ''

  return (
    <div className="mx-auto max-w-5xl space-y-3 p-4">
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-bold">{t.nav.dashboard}</h2>
        <select
          aria-label="เดือน" value={sel} onChange={(e) => setPeriod(e.target.value)}
          className="ml-auto rounded-lg border border-stone-300 bg-white px-2 py-1"
        >
          {m.periods.map((p) => <option key={p} value={p}>{monthLabel(p, 'long')}</option>)}
        </select>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {m.notices.length > 0 && (
          <Card id="notices" className="border-amber-300 bg-amber-50 text-sm md:col-span-2">
            {m.notices.map((n) => <p key={n}>{n}</p>)}
          </Card>
        )}

        <Card id="total" title={`รวมสินทรัพย์ · ${monthLabel(sel, 'long')}`}>
          <div className="text-2xl font-bold">฿{fmt(m.total)}</div>
          <p className="mt-1 text-xs text-stone-500">
            ผลรวมยอดทุกบัญชี — รวมเงินที่กันไว้ใช้ตามแผน เงินลงทุน และเงินสำรองใน LH <b>ไม่ใช่เงินที่ใช้จ่ายได้ทันทีทั้งหมด</b>
          </p>
          <div className="mt-3 border-t border-stone-100 pt-2">
            <div className="text-xs text-stone-500">
              {m.prev ? `เปลี่ยนแปลงเทียบกับ ${monthLabel(m.prev.period, 'long')}` : 'เปลี่ยนแปลงจากเดือนก่อนหน้า'}
            </div>
            <div className="text-lg font-semibold">{m.prev ? signedTHB(m.change) : '–'}</div>
            <p className="text-xs text-stone-500">
              {m.prev
                ? `฿${fmt(m.prev.total_satang)} → ฿${fmt(m.total)} · เป็นผลต่างของยอดรวมที่บันทึกเท่านั้น ไม่ได้แสดงรายรับ รายจ่าย หรือเงินออม`
                : 'เป็นเดือนแรกที่มีการบันทึก จึงยังไม่มีเดือนให้เปรียบเทียบ'}
            </p>
          </div>
        </Card>

        <div className="grid gap-3 content-start">
          <Card id="lh" title={`LH · ${monthLabel(sel)}`} className={`border-t-4 ${lhBorder}`}>
            <div className="text-2xl font-bold">{m.lh.satang !== null ? `฿${fmt(m.lh.satang)}` : '–'}</div>
            <p className="mt-1 text-xs text-stone-500">
              {m.lh.exists
                ? <>ที่พักเงินค่างวดบ้าน + เงินสำรองฉุกเฉินที่ตั้งใจไว้ {short(lo)}–{short(hi)}{lhNote} (แสดงเป็นข้อมูลเท่านั้น)</>
                : 'ยังไม่ได้กำหนดบัญชี LH'}
            </p>
          </Card>

          <Card id="alloc" title={`จัดสรรเงินเดือน · ${monthLabel(sel)}`}>
            {al ? (
              <>
                <div className="text-2xl font-bold">฿{fmt(al.inputs_satang.salary)}</div>
                <p className="mt-1 text-xs text-stone-500">
                  ยอดบัญชีเงินเดือนหลังเงินเดือนเข้า · โอน{' '}
                  {TRANSFER_ORDER.map((r) => `${ROLES[r].label} ${(al.transfers[r] ?? 0) < 0 ? '⚠ ' : ''}${fmt(al.transfers[r])}`).join(' · ')}{' '}
                  <Link className="font-semibold text-amber-700 underline" to={`/alloc/${sel}`}>เปิด</Link>
                </p>
              </>
            ) : (
              <>
                <div className="text-2xl font-bold">–</div>
                <p className="mt-1 text-xs text-stone-500">
                  ยังไม่ได้จัดสรรเงินเดือนของเดือนนี้{' '}
                  <Link className="font-semibold text-amber-700 underline" to={`/alloc/${sel}`}>จัดสรรเงินเดือน</Link>
                </p>
              </>
            )}
          </Card>
        </div>

        <Card id="groups" title={`ยอดคงเหลือแยกตามกลุ่ม · ${monthLabel(sel)}`}>
          <div className="space-y-3">
            {m.groups.map((g) => {
              const c = groupColor(g.code, state.groups)
              return (
                <div key={g.code}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                    <b className={c.text}>{g.label}</b>
                    <span className="tabular-nums">
                      {g.satang === null ? '–' : `฿${fmt(g.satang)}`}
                      {g.delta !== null && <span className="ml-1 text-xs text-stone-500">({signedTHB(g.delta)})</span>}
                      {g.pct !== null && <span className="ml-1 text-xs text-stone-500">{g.pct}%</span>}
                    </span>
                  </div>
                  <div className="mt-1 h-2 rounded bg-stone-100">
                    <div className={`h-2 rounded ${c.bar}`} style={{ width: `${(Math.abs(g.satang ?? 0) / maxAbs) * 100}%` }} />
                  </div>
                  {g.description && <div className="mt-0.5 text-xs text-stone-500">{g.description}</div>}
                </div>
              )
            })}
          </div>
          {m.prev && <p className="mt-2 text-xs text-stone-500">ตัวเลขในวงเล็บ = เปลี่ยนแปลงเทียบกับ {monthLabel(m.prev.period)}</p>}
        </Card>

        <Card id="trend" title="แนวโน้มสินทรัพย์รวม">
          <TrendChart data={m.trend} selected={sel} />
        </Card>

        <Card id="accounts" title={`ยอดรายบัญชี · ${monthLabel(sel, 'long')}`} className="md:col-span-2">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-stone-500">
                  <th className="py-1">บัญชี</th>
                  <th className="py-1 text-right">ยอด</th>
                  <th className="py-1 text-right">{m.prev ? `เทียบ ${monthLabel(m.prev.period)}` : ''}</th>
                  <th className="py-1 pl-3">ตรวจยอดล่าสุด</th>
                </tr>
              </thead>
              <tbody>
                {state.groups.filter((g) => m.accounts.some((a) => a.group_code === g.code)).sort((x, y) => x.sort_order - y.sort_order).flatMap((g) => {
                  const c = groupColor(g.code, state.groups)
                  const gl = m.groups.find((x) => x.code === g.code)?.label ?? g.name_th
                  return [
                    <tr key={g.code}><td colSpan={4} className={`pt-2 font-semibold ${c.text}`}>{gl}</td></tr>,
                    ...m.accounts.filter((a) => a.group_code === g.code).map((a) => (
                      <tr key={a.id} className="border-t border-stone-100">
                        <td className="py-1">
                          {a.name}
                          {a.roleLabel && <span className="ml-1 rounded bg-stone-100 px-1 text-xs">{a.roleLabel}</span>}
                        </td>
                        <td className="py-1 text-right tabular-nums">
                          {a.satang === null ? <span className="text-stone-400">ไม่มีข้อมูล</span> : fmt(a.satang)}
                          {a.source === 'carried' && <span className="ml-1 text-sky-600" title="ยอดยกมา">↻</span>}
                          {a.source === 'allocated' && <span className="ml-1 text-sky-600" title="ระบบเติมจากการจัดสรร">⇄</span>}
                        </td>
                        <td className="py-1 text-right tabular-nums text-stone-500">{a.delta === null ? '' : signedTHB(a.delta)}</td>
                        <td className="py-1 pl-3 text-stone-500">{a.verified ? monthLabel(a.verified) : '–'}</td>
                      </tr>
                    )),
                  ]
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  )
}
