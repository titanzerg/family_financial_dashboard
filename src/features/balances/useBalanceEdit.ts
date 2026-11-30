import { useFinance } from '../../api/FinanceContext'
import { useConfirm } from '../../components/ConfirmDialog'
import { useToast } from '../../components/Toast'
import { editWarnings, setBalance } from '../../core/balances'
import { ValidationError } from '../../core/errors'
import { parseAmount } from '../../core/money'
import { monthLabel } from '../../core/period'
import type { Balance } from '../../core/types'

/**
 * Balance edit commit rules from app.js focusout (setupTableEvents), shared by MonthView and MonthTable.
 * `commit` returns false to keep the typed text in the field (invalid input or a failed save).
 */
export function useBalanceEdit(): {
  commit(accountId: string, period: string, text: string, current: Balance | undefined): Promise<boolean>
} {
  const { state, run } = useFinance()
  const toast = useToast()
  const confirm = useConfirm()

  const commit = async (accountId: string, period: string, text: string, cur: Balance | undefined): Promise<boolean> => {
    if (!state) return false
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
    const w = editWarnings(state, accountId, period)
    if (w.length && !(await confirm(`การแก้ไขนี้มีผลกับค่าอื่น:\n${w.join('\n')}\n\nบันทึกต่อ?`))) return true
    const saved = await run((s) => setBalance(s, accountId, period, text, null, true),
      (r) => 'บันทึกแล้ว' + (r.propagated.length
        ? ` · อัปเดตยอดอัตโนมัติ ${r.propagated.map((x) => monthLabel(x.period)).join(', ')} แล้ว` : ''))
    // a failed save keeps the typed text in the field so the user can retry
    return saved !== undefined
  }

  return { commit }
}
