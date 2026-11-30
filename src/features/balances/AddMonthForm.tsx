import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useFinance } from '../../api/FinanceContext'
import { Button } from '../../components/Button'
import { addPeriod } from '../../core/balances'
import { currentPeriod, monthLabel, nextMonth } from '../../core/period'
import type { Group } from '../../core/types'
import { t } from '../../strings'

/** Add a month (app.js add-period-form), then open its salary allocation. */
export default function AddMonthForm({ periods, groups, onCancel }: {
  periods: string[]
  groups: Group[]
  onCancel(): void
}) {
  const { run, pending } = useFinance()
  const navigate = useNavigate()
  const [period, setPeriod] = useState(periods.length ? nextMonth(periods[periods.length - 1]) : currentPeriod())
  const [carry, setCarry] = useState(true)
  const hasC = groups.some((g) => g.code === 'C' && g.is_active)

  return (
    <form className="mt-4 space-y-3 rounded-xl border border-stone-300 bg-white p-4"
      onSubmit={async (e) => {
        e.preventDefault()
        const r = await run((s) => addPeriod(s, period, hasC && carry ? ['C'] : []),
          (x) => `เพิ่มเดือน ${monthLabel(x.period)} แล้ว` + (x.carried ? ` (ยกยอด ${x.carried} บัญชี)` : ''))
        if (r) navigate(`/alloc/${r.period}`)
      }}>
      <label className="flex items-center justify-between gap-3">
        <span>เดือน</span>
        <input type="month" required value={period} onChange={(e) => setPeriod(e.target.value)}
          className="min-h-11 rounded-xl border border-stone-300 px-2" />
      </label>
      {hasC && (
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={carry} onChange={(e) => setCarry(e.target.checked)} className="h-5 w-5" />
          <span>ยกยอดกลุ่มลงทุนจากเดือนก่อน</span>
        </label>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onCancel}>{t.actions.cancel}</Button>
        <Button type="submit" pending={pending}>เพิ่ม</Button>
      </div>
    </form>
  )
}
