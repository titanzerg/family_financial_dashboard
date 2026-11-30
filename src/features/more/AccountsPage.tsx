import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useFinance } from '../../api/FinanceContext'
import { Button } from '../../components/Button'
import { CenteredMessage } from '../../components/CenteredMessage'
import { useConfirm } from '../../components/ConfirmDialog'
import { moveAccount, moveGroup, createAccount, createGroup, updateAccount, updateGroup } from '../../core/accounts'
import { ROLES, ROLE_ORDER } from '../../core/constants'
import { formatTHB } from '../../core/money'
import { compute } from '../../core/summary'
import type { Account, Group, Role } from '../../core/types'
import { t } from '../../strings'
import { groupColor, groupLabel } from '../balances/groupColor'

const inputCls = 'min-h-11 w-full rounded-lg border border-stone-300 bg-white px-3'
const mvBtn = 'min-h-11 min-w-11 px-0'

/**
 * Text input that commits on blur only when the value changed. If the save fails
 * (commit resolves false) the input is reset to the stored value, so it never shows
 * an unsaved text silently; the error toast is shown by `run`.
 */
function CommitInput({ value, label, placeholder, maxLength, onCommit, disabled }: {
  value: string; label: string; placeholder?: string; maxLength: number
  onCommit(v: string): Promise<boolean>; disabled?: boolean
}) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return (
    <input className={inputCls} aria-label={label} placeholder={placeholder} maxLength={maxLength}
      value={text} disabled={disabled} onChange={(e) => setText(e.target.value)}
      onBlur={async () => {
        if (text.trim() === value) { setText(value); return }
        if (!(await onCommit(text))) setText(value)
      }} />
  )
}

function Hint() {
  return (
    <p className="text-sm text-stone-600">
      การเปลี่ยนชื่อ เรียงลำดับ ย้ายกลุ่ม หรือปิดใช้งาน จะไม่ลบหรือสร้างประวัติใหม่ — ยอดเดิมยังผูกกับ ID เดิม ·{' '}
      <b>บทบาท</b> ใช้ระบุบัญชีเงินเดือน, A-1, A-2, A-3 และ LH สำหรับการจัดสรรเงินเดือน (ผูกกับ ID ของบัญชี ไม่ใช่ชื่อ)
    </p>
  )
}

function ruleText(r: Role): string {
  const ro = ROLES[r]
  if (ro.fixed_satang != null) return `โอน ${formatTHB(ro.fixed_satang)} ทุกเดือน`
  if (ro.target_satang != null) return `เติมให้ครบ ${formatTHB(ro.target_satang)}`
  return r === 'SAL' ? 'ต้นทางของการโอน' : 'รับเงินที่เหลือทั้งหมด'
}

/** Account and group management — จัดการบัญชี. */
export default function AccountsPage() {
  const { state, isLoading, run, pending } = useFinance()
  const confirm = useConfirm()
  const meta = useMemo(() => (state ? compute(state).account_meta : {}), [state])
  const [gName, setGName] = useState('')
  const [gNote, setGNote] = useState('')
  const [aName, setAName] = useState('')
  const [aNote, setANote] = useState('')
  const [aGroup, setAGroup] = useState('')
  if (!state) return <CenteredMessage>{isLoading ? t.states.loading : t.states.loadFailed}</CenteredMessage>

  const groups = [...state.groups].sort((a, b) => a.sort_order - b.sort_order || (a.code < b.code ? -1 : 1))
  const activeGroups = groups.filter((g) => g.is_active)
  const accountsOf = (code: string) => state.accounts.filter((a) => a.group_code === code)
    .sort((a, b) => a.sort_order - b.sort_order || (a.id < b.id ? -1 : 1))
  const newGroup = activeGroups.some((g) => g.code === aGroup) ? aGroup : activeGroups[0]?.code ?? ''
  const ok = async (p: Promise<unknown>) => (await p) !== undefined

  const patchAcc = (id: string, ch: Parameters<typeof updateAccount>[2], msg: string) =>
    ok(run((s) => updateAccount(s, id, ch), msg))
  const patchGrp = (code: string, ch: Parameters<typeof updateGroup>[2], msg: string) =>
    ok(run((s) => updateGroup(s, code, ch), msg))

  const submitGroup = async (e: FormEvent) => {
    e.preventDefault()
    if (await ok(run((s) => createGroup(s, gName, gNote), 'เพิ่มกลุ่มแล้ว'))) { setGName(''); setGNote('') }
  }
  const submitAccount = async (e: FormEvent) => {
    e.preventDefault()
    if (await ok(run((s) => createAccount(s, aName, newGroup, aNote), 'เพิ่มบัญชีแล้ว'))) { setAName(''); setANote('') }
  }

  const changeGroup = async (a: Account, code: string) => {
    const g = state.groups.find((x) => x.code === code)!
    if (!(await confirm(`ย้าย “${a.name}” ไปกลุ่ม “${g.name_th}”?\nประวัติยอดทั้งหมดจะย้ายไปด้วย (ยอดรวมกลุ่มของเดือนก่อน ๆ จะเปลี่ยนตาม)`))) return
    await patchAcc(a.id, { group_code: code }, 'ย้ายกลุ่มแล้ว')
  }
  const changeRole = async (a: Account, r: string) => {
    const holder = r ? state.accounts.find((x) => x.role === r && x.id !== a.id) : undefined
    const label = (x: string) => ROLES[x as Role].label
    const msg = r
      ? `กำหนด “${a.name}” เป็นบัญชี ${label(r)} สำหรับการจัดสรรเงินเดือน?` + (holder ? `\n(“${holder.name}” จะไม่เป็น ${label(r)} อีกต่อไป)` : '')
      : `ยกเลิกบทบาท ${a.role ? label(a.role) : ''} ของ “${a.name}”?`
    if (!(await confirm(msg + '\n\nการจัดสรรที่ยืนยันไปแล้วยังใช้บัญชีเดิมตามที่บันทึกไว้'))) return
    await patchAcc(a.id, { role: (r || null) as Role | null }, 'บันทึกบทบาทแล้ว')
  }
  const toggleAcc = async (a: Account) => {
    const msg = a.is_active
      ? `ปิดใช้งาน “${a.name}”?\nประวัติยอดเดิมยังเก็บไว้และนับในยอดรวมของเดือนที่บันทึกไว้ แต่จะไม่ถูกนับว่า “ขาด” ในเดือนถัดไป`
      : `เปิดใช้งาน “${a.name}” อีกครั้ง?`
    if (await confirm(msg)) await patchAcc(a.id, { is_active: !a.is_active }, a.is_active ? 'ปิดใช้งานแล้ว' : 'เปิดใช้งานแล้ว')
  }
  const toggleGroup = async (g: Group) => {
    const msg = g.is_active
      ? `ปิดใช้งานกลุ่ม “${g.name_th}”?\nประวัติยอดของบัญชีในกลุ่มยังเก็บไว้ครบ (ต้องย้ายหรือปิดใช้งานบัญชีที่ใช้งานอยู่ก่อน)`
      : `เปิดใช้งานกลุ่ม “${g.name_th}” อีกครั้ง?`
    if (await confirm(msg)) await patchGrp(g.code, { is_active: !g.is_active }, g.is_active ? 'ปิดใช้งานกลุ่มแล้ว' : 'เปิดใช้งานกลุ่มแล้ว')
  }

  return (
    <div className="mx-auto max-w-3xl space-y-3 px-3 py-4">
      <div className="flex items-center gap-2">
        <Link to="/more" aria-label="กลับ" className="flex min-h-11 min-w-11 items-center justify-center">‹</Link>
        <h1 className="text-lg font-semibold">จัดการบัญชี</h1>
      </div>

      <form onSubmit={submitGroup} className="space-y-2 rounded-xl border border-stone-200 bg-white p-3">
        <strong>เพิ่มกลุ่ม</strong>
        <input className={inputCls} aria-label="ชื่อกลุ่มใหม่" placeholder="ชื่อกลุ่ม" required maxLength={100}
          value={gName} onChange={(e) => setGName(e.target.value)} />
        <input className={inputCls} aria-label="หมายเหตุกลุ่มใหม่" placeholder="หมายเหตุกลุ่ม (ถ้ามี)" maxLength={500}
          value={gNote} onChange={(e) => setGNote(e.target.value)} />
        <Button type="submit" disabled={pending}>+ เพิ่มกลุ่ม</Button>
      </form>

      <form onSubmit={submitAccount} className="space-y-2 rounded-xl border border-stone-200 bg-white p-3">
        <strong>เพิ่มบัญชี</strong>
        <input className={inputCls} aria-label="ชื่อบัญชีใหม่" placeholder="ชื่อบัญชี" required maxLength={100}
          value={aName} onChange={(e) => setAName(e.target.value)} />
        <select className={inputCls} aria-label="กลุ่มของบัญชีใหม่" value={newGroup} onChange={(e) => setAGroup(e.target.value)}>
          {activeGroups.map((g) => <option key={g.code} value={g.code}>{groupLabel(g)}</option>)}
        </select>
        <input className={inputCls} aria-label="หมายเหตุบัญชีใหม่" placeholder="หมายเหตุ (ถ้ามี)" maxLength={500}
          value={aNote} onChange={(e) => setANote(e.target.value)} />
        <Button type="submit" disabled={pending}>+ เพิ่ม</Button>
      </form>

      <Hint />

      <div data-testid="roles-summary" className="space-y-2">
        {ROLE_ORDER.map((r) => {
          const a = state.accounts.find((x) => x.role === r)
          return (
            <div key={r} data-role={r} className={`rounded-lg border border-stone-200 bg-white p-3 text-sm ${a ? '' : 'text-stone-500'}`}>
              <b>{ROLES[r].label}</b> {ROLES[r].desc} <span className="text-stone-500">({ruleText(r)})</span>
              <br />{a ? `→ ${a.name}` : 'ยังไม่ได้กำหนดบัญชี'}
            </div>
          )
        })}
      </div>

      {groups.map((g, gi) => {
        const accs = accountsOf(g.code)
        const c = groupColor(g.code, state.groups)
        return (
          <section key={g.code} data-testid={`group-${g.code}`} aria-label={groupLabel(g)}
            className={`rounded-xl border-l-4 bg-white p-3 ${c.row} ${g.is_active ? '' : 'opacity-60'}`}>
            <div className="space-y-2">
              <div className="flex gap-1">
                <Button variant="ghost" className={mvBtn} aria-label="เลื่อนกลุ่มขึ้น" title="เลื่อนกลุ่มขึ้น" disabled={pending || gi === 0}
                  onClick={() => void run((s) => moveGroup(s, g.code, 'up'))}>↑</Button>
                <Button variant="ghost" className={mvBtn} aria-label="เลื่อนกลุ่มลง" title="เลื่อนกลุ่มลง" disabled={pending || gi === groups.length - 1}
                  onClick={() => void run((s) => moveGroup(s, g.code, 'down'))}>↓</Button>
              </div>
              <CommitInput label="ชื่อกลุ่ม" maxLength={100} value={g.name_th}
                onCommit={(v) => patchGrp(g.code, { name_th: v }, 'เปลี่ยนชื่อกลุ่มแล้ว — ประวัติยังผูกกับกลุ่มเดิม')} />
              <CommitInput label="หมายเหตุกลุ่ม" placeholder="หมายเหตุกลุ่ม" maxLength={500} value={g.description ?? ''}
                onCommit={(v) => patchGrp(g.code, { description: v }, 'บันทึกหมายเหตุกลุ่มแล้ว')} />
              <Button variant="secondary" disabled={pending} onClick={() => void toggleGroup(g)}>
                {g.is_active ? 'ปิดใช้งานกลุ่ม' : 'เปิดใช้งานกลุ่ม'}
              </Button>
              <div className="font-mono text-xs text-stone-500">ID: {g.code}{g.is_active ? '' : ' · ปิดใช้งาน'}</div>
            </div>
            {!accs.length && <p className="mt-2 text-sm text-stone-500">ยังไม่มีบัญชีในกลุ่มนี้</p>}
            {accs.map((a, i) => {
              const m = meta[a.id]
              return (
                <div key={a.id} data-testid={`acc-${a.id}`} className={`mt-3 space-y-2 border-t border-stone-200 pt-3 ${a.is_active ? '' : 'opacity-60'}`}>
                  <div className="flex gap-1">
                    <Button variant="ghost" className={mvBtn} aria-label="เลื่อนขึ้น" title="เลื่อนขึ้น" disabled={pending || i === 0}
                      onClick={() => void run((s) => moveAccount(s, a.id, 'up'))}>↑</Button>
                    <Button variant="ghost" className={mvBtn} aria-label="เลื่อนลง" title="เลื่อนลง" disabled={pending || i === accs.length - 1}
                      onClick={() => void run((s) => moveAccount(s, a.id, 'down'))}>↓</Button>
                  </div>
                  <CommitInput label="ชื่อบัญชี" maxLength={100} value={a.name}
                    onCommit={(v) => patchAcc(a.id, { name: v }, 'เปลี่ยนชื่อแล้ว — ประวัติยอดยังผูกกับบัญชีเดิม')} />
                  <div className="font-mono text-xs text-stone-500">
                    {a.id}{m?.first_period ? ` · มียอด ${m.first_period} ถึง ${m.last_period}` : ' · ยังไม่มียอด'}
                  </div>
                  <select className={inputCls} aria-label="กลุ่ม" value={a.group_code} disabled={pending}
                    onChange={(e) => void changeGroup(a, e.target.value)}>
                    {groups.filter((x) => x.is_active || x.code === a.group_code)
                      .map((x) => <option key={x.code} value={x.code}>{groupLabel(x)}</option>)}
                  </select>
                  <select className={inputCls} aria-label="บทบาท" value={a.role ?? ''} disabled={pending || !a.is_active}
                    onChange={(e) => void changeRole(a, e.target.value)}>
                    <option value="">— บทบาท —</option>
                    {ROLE_ORDER.map((r) => <option key={r} value={r}>{ROLES[r].label} · {ROLES[r].desc}</option>)}
                  </select>
                  <CommitInput label="หมายเหตุ" placeholder="หมายเหตุ" maxLength={500} value={a.note ?? ''}
                    onCommit={(v) => patchAcc(a.id, { note: v }, 'บันทึกหมายเหตุแล้ว')} />
                  <Button variant="secondary" disabled={pending} onClick={() => void toggleAcc(a)}>
                    {a.is_active ? 'ปิดใช้งาน' : 'เปิดใช้งานอีกครั้ง'}
                  </Button>
                </div>
              )
            })}
          </section>
        )
      })}
    </div>
  )
}
