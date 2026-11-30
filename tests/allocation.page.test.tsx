import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { createAccount, updateAccount } from '../src/core/accounts'
import { confirmAllocation } from '../src/core/allocation'
import { setBalance } from '../src/core/balances'
import { ALLOC_INPUTS } from '../src/core/constants'
import { emptyState } from '../src/core/draft'
import { monthLabel } from '../src/core/period'
import type { Role } from '../src/core/types'
import AllocationPage from '../src/features/allocation/AllocationPage'
import { Mem } from './helpers'
import { renderWithFinance } from './renderWithFinance'

// AllocBase (as tests/allocation.test.ts): roles assigned, October balances recorded.
let mem: Mem
let sal: string, a1: string, a2: string, a3: string, save: string, gold: string, lh: string
const mk = (name: string, g: string) => mem.do((s) => createAccount(s, name, g))
const set = (id: string, p: string, amt: string) => mem.do((s) => setBalance(s, id, p, amt))
const bal = (id: string, p: string) => mem.state.balances.find((b) => b.account_id === id && b.period === p)

beforeEach(() => {
  mem = new Mem(emptyState())
  sal = mk('กสิกร พี่สัก เงินเดือน', 'A')
  a1 = mk('กรุงเทพ พี่สัก', 'A')
  a2 = mk('กสิกร พี่สัก ไว้ใช้', 'A')
  a3 = mk('กสิกร แวร์ ไว้ใช้', 'A')
  save = mk('เงินเก็บ', 'B')
  gold = mk('gold now', 'C')
  lh = mk('LH', 'D')
  for (const [aid, role] of [[sal, 'SAL'], [a1, 'A1'], [a2, 'A2'], [a3, 'A3'], [lh, 'LH']] as [string, Role][]) {
    mem.do((s) => updateAccount(s, aid, { role }))
  }
  for (const [aid, amt] of [[sal, '1000'], [a1, '147000'], [a2, '36600'], [a3, '24000'],
    [save, '114000'], [gold, '212500'], [lh, '317000']] as [string, string][]) {
    set(aid, '2026-10', amt)
  }
})

const page = (route = '/alloc/2026-11') => {
  const user = userEvent.setup()
  const r = renderWithFinance(
    <Routes><Route path="/alloc/:period?" element={<AllocationPage />} /><Route path="/balances" element={null} /></Routes>, mem.state, { route })
  mem = r.mem // assertions read what the fake api stored
  return { user, ...r }
}
const loc = () => screen.getByTestId('location').textContent
const input = (k: keyof typeof ALLOC_INPUTS) => screen.getByLabelText(ALLOC_INPUTS[k])

async function fill(user: ReturnType<typeof userEvent.setup>, v: { salary: string; a2: string; a3: string }) {
  for (const k of ['salary', 'a2', 'a3'] as const) {
    await user.clear(input(k))
    await user.type(input(k), v[k])
  }
}

const NORMAL = { salary: '135000', a2: '5600', a3: '4000' }

async function toStep3(user: ReturnType<typeof userEvent.setup>, v = NORMAL) {
  await screen.findByRole('heading', { level: 1 })
  await fill(user, v)
  await user.click(screen.getByRole('button', { name: 'ถัดไป' }))
  await user.click(screen.getByRole('button', { name: 'โอนเสร็จแล้ว → ตรวจยอด' }))
}

test('step 1: title, the 4 inputs with role names as help, problems, next gated on a complete calc', async () => {
  const { user } = page()
  expect(await screen.findByRole('heading', { level: 1 }))
    .toHaveTextContent(`จัดสรรเงินเดือน · ยอดเดือน ${monthLabel('2026-11', 'long')}`)
  expect(screen.getByText(new RegExp(`ใช้เงินเดือนที่เข้าปลาย ${monthLabel('2026-10', 'long')}`))).toBeInTheDocument()
  expect(screen.getAllByTestId('step-bar')).toHaveLength(3)
  for (const k of Object.keys(ALLOC_INPUTS) as (keyof typeof ALLOC_INPUTS)[]) {
    expect(input(k)).toHaveAttribute('inputmode', 'decimal')
  }
  expect(input('salary')).toHaveAccessibleDescription('กสิกร พี่สัก เงินเดือน')
  expect(input('a2')).toHaveAccessibleDescription('กสิกร พี่สัก ไว้ใช้')
  expect(input('a3')).toHaveAccessibleDescription('กสิกร แวร์ ไว้ใช้')
  expect(input('keep')).toHaveValue('0')

  const next = screen.getByRole('button', { name: 'ถัดไป' })
  expect(next).toBeDisabled()
  expect(screen.getByText(`ยังไม่ได้กรอก${ALLOC_INPUTS.salary}`)).toBeInTheDocument()
  expect(screen.getByText(`ยังไม่ได้กรอก${ALLOC_INPUTS.a2}`)).toBeInTheDocument()

  await user.type(input('salary'), 'abc')
  expect(screen.getByText("ยอดเงินต้องเป็นตัวเลข: 'abc'")).toBeInTheDocument()
  await fill(user, NORMAL)
  expect(screen.queryByText(/ยังไม่ได้กรอก/)).toBeNull()
  expect(next).toBeEnabled()
})

test('step 2: transfers in bank order with large amounts and the total; back keeps the inputs', async () => {
  const { user } = page()
  await screen.findByRole('heading', { level: 1 })
  await fill(user, NORMAL)
  await user.click(screen.getByRole('button', { name: 'ถัดไป' }))
  const items = screen.getAllByTestId('transfer')
  expect(items.map((i) => within(i).getByTestId('transfer-label').textContent)).toEqual(['A-2', 'A-3', 'A-1', 'LH'])
  expect(items.map((i) => within(i).getByTestId('transfer-amount').textContent))
    .toEqual(['31,000.00', '20,000.00', '27,000.00', '57,000.00'])
  expect(within(items[0]).getByText('กสิกร พี่สัก ไว้ใช้')).toBeInTheDocument()
  expect(screen.getByTestId('transfer-total')).toHaveTextContent('135,000.00')
  expect(screen.queryByText('⚠', { exact: false })).toBeNull()

  await user.click(screen.getByRole('button', { name: '‹ กลับไปแก้ตัวเลข' }))
  expect(input('salary')).toHaveValue('135000')
  expect(input('a3')).toHaveValue('4000')
})

test('negative transfer: ⚠ marker, notice, and an extra confirm before saving', async () => {
  const { user, api } = page()
  await screen.findByRole('heading', { level: 1 })
  await fill(user, { salary: '50000', a2: '40000', a3: '0' })
  await user.click(screen.getByRole('button', { name: 'ถัดไป' }))
  expect(screen.getAllByTestId('transfer-amount')[0]).toHaveTextContent('⚠ -3,400.00')
  expect(screen.getByText('⚠ ยอดโอนติดลบ: A-2 — ระบบไม่ปรับเป็น 0 ให้ ตรวจตัวเลขที่กรอกก่อนยืนยัน')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'โอนเสร็จแล้ว → ตรวจยอด' }))

  await user.click(screen.getByRole('button', { name: 'โอนเสร็จแล้ว — บันทึกยอด' }))
  let dlg = await screen.findByRole('dialog')
  expect(dlg).toHaveTextContent('ยอดโอนติดลบ (A-2) ยืนยันบันทึกตามนี้?')
  await user.click(within(dlg).getByRole('button', { name: 'ยกเลิก' }))
  expect(api.applyChangesRemote).not.toHaveBeenCalled()

  await user.click(screen.getByRole('button', { name: 'โอนเสร็จแล้ว — บันทึกยอด' }))
  dlg = await screen.findByRole('dialog')
  await user.click(within(dlg).getByRole('button', { name: 'ตกลง' }))
  await waitFor(() => expect(loc()).toBe('/balances?m=2026-11'))
  expect(mem.state.allocations[0].calc.accepted_negative).toBe(true)
})

test('step 3: rows grouped with their source, use-defaults resets, changed rows are marked', async () => {
  set(save, '2026-11', '120000') // manual value that differs from the carried 114,000
  const { user } = page()
  await toStep3(user)
  expect(screen.getByText('A · บัญชีบริหารค่าใช้จ่ายและเงินกันไว้')).toBeInTheDocument()
  expect(screen.getByText('D · เงินสำรองโปะบ้าน (ยืดหยุ่น)')).toBeInTheDocument()
  const row = (name: string) => screen.getByTestId(`row-${name}`)
  expect(row('กสิกร พี่สัก เงินเดือน')).toHaveTextContent('⇄ เงินที่ค้างไว้ในบัญชีเงินเดือน')
  expect(row('กสิกร พี่สัก ไว้ใช้')).toHaveTextContent('⇄ เติมให้ครบ 36,600.00')
  expect(row('กรุงเทพ พี่สัก')).toHaveTextContent(`⇄ ยอด ${monthLabel('2026-10')} 147,000.00 + โอน 27,000.00`)
  expect(row('gold now')).toHaveTextContent(`↳ ยกจาก ${monthLabel('2026-10')}`)
  expect(row('เงินเก็บ')).toHaveTextContent('กรอกเองไว้ — คงค่าเดิม (ระบบคำนวณได้ 114,000.00)')

  const saveInput = screen.getByLabelText('เงินเก็บ')
  expect(saveInput).toHaveValue('120000.00')
  expect(screen.getByLabelText('LH')).toHaveValue('374000.00')
  expect(row('เงินเก็บ')).not.toHaveAttribute('data-changed')

  await user.click(screen.getByRole('button', { name: 'ใช้ค่าที่ระบบคำนวณทุกช่อง' }))
  expect(saveInput).toHaveValue('114000.00')
  expect(row('เงินเก็บ')).toHaveAttribute('data-changed')

  await user.clear(saveInput)
  await user.type(saveInput, '120,000')
  expect(row('เงินเก็บ')).not.toHaveAttribute('data-changed')
})

test('saving writes the edited balances, then goes to the month with a toast', async () => {
  const { user, api } = page()
  await toStep3(user)
  const g = screen.getByLabelText('gold now')
  await user.clear(g)
  await user.type(g, '220000')
  await user.click(screen.getByRole('button', { name: 'โอนเสร็จแล้ว — บันทึกยอด' }))
  await waitFor(() => expect(loc()).toBe('/balances?m=2026-11'))
  expect(await screen.findByText(`บันทึกยอด ${monthLabel('2026-11')} แล้ว`)).toBeInTheDocument()
  expect(api.applyChangesRemote).toHaveBeenCalledTimes(1)
  expect(bal(gold, '2026-11')).toMatchObject({ amount_satang: 22_000_000, source: 'manual' })
  expect(bal(lh, '2026-11')).toMatchObject({ amount_satang: 37_400_000, source: 'allocated' })
  expect(mem.state.allocations.map((a) => a.period)).toEqual(['2026-11'])
})

test('a changed saved value asks for confirmation before saving', async () => {
  set(save, '2026-11', '120000')
  const { user, api } = page()
  await toStep3(user)
  await user.click(screen.getByRole('button', { name: 'ใช้ค่าที่ระบบคำนวณทุกช่อง' }))
  await user.click(screen.getByRole('button', { name: 'โอนเสร็จแล้ว — บันทึกยอด' }))
  const dlg = await screen.findByRole('dialog')
  expect(dlg).toHaveTextContent('มี 1 บัญชีที่ยอดเดิมจะถูกเปลี่ยน (ไฮไลต์ไว้) — ยืนยัน?')
  await user.click(within(dlg).getByRole('button', { name: 'ยกเลิก' }))
  expect(api.applyChangesRemote).not.toHaveBeenCalled()
})

test('Review Focus #5: a double click on save makes exactly one applyChangesRemote call', async () => {
  const { user, api } = page()
  await toStep3(user)
  await user.dblClick(screen.getByRole('button', { name: 'โอนเสร็จแล้ว — บันทึกยอด' }))
  await waitFor(() => expect(loc()).toBe('/balances?m=2026-11'))
  expect(api.applyChangesRemote).toHaveBeenCalledTimes(1)
})

test('a confirmed allocation pre-fills the inputs and can be deleted', async () => {
  mem.do((s) => confirmAllocation(s, '2026-11', { ...NORMAL, keep: '500' }))
  const { user, api } = page()
  await screen.findByRole('heading', { level: 1 })
  expect(input('salary')).toHaveValue('135000.00')
  expect(input('a2')).toHaveValue('5600.00')
  expect(input('keep')).toHaveValue('500.00')
  expect(screen.getByText(/ยืนยันไว้แล้วเมื่อ/)).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'ลบการจัดสรร' }))
  const dlg = await screen.findByRole('dialog')
  expect(dlg).toHaveTextContent(
    `ลบการจัดสรรเงินเดือนของ ${monthLabel('2026-11')}? ยอดเงินทุกช่องยังอยู่ครบ (ช่องที่ระบบเติมจะกลายเป็น “กรอกเอง”)`)
  await user.click(within(dlg).getByRole('button', { name: 'ตกลง' }))
  await waitFor(() => expect(mem.state.allocations).toEqual([]))
  expect(api.applyChangesRemote).toHaveBeenCalledTimes(1)
  expect(await screen.findByText('ลบการจัดสรรแล้ว')).toBeInTheDocument()
  expect(bal(lh, '2026-11')?.source).toBe('manual')
})

test('without a period: the latest month if it has no allocation, else the month after it', async () => {
  const first = page('/alloc')
  expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(monthLabel('2026-10', 'long'))
  first.view.unmount()

  mem.do((s) => confirmAllocation(s, '2026-10', NORMAL))
  page('/alloc')
  expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent(monthLabel('2026-11', 'long'))
})

test('Review Focus #5: a double click on ลบการจัดสรร deletes once and shows no error', async () => {
  mem.do((s) => confirmAllocation(s, '2026-11', NORMAL))
  const { user, api } = page()
  await screen.findByRole('heading', { level: 1 })
  const del = screen.getByRole('button', { name: 'ลบการจัดสรร' })
  await user.dblClick(del) // the second click must not open a second confirm
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
  const ok = within(await screen.findByRole('dialog')).getByRole('button', { name: 'ตกลง' })
  // confirm, then click delete again before the navigation away has committed
  await user.pointer([{ keys: '[MouseLeft]', target: ok }, ...Array(4).fill({ keys: '[MouseLeft]', target: del })])
  const again = screen.queryByRole('dialog')
  if (again) await user.click(within(again).getByRole('button', { name: 'ตกลง' }))
  await waitFor(() => expect(loc()).toBe('/balances?m=2026-11'))
  await screen.findByText('ลบการจัดสรรแล้ว')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(api.applyChangesRemote).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('เดือนนี้ยังไม่มีการจัดสรรเงินเดือน')).toBeNull()
})

test('step 3: invalid typed text shows the parse error before any confirm', async () => {
  set(save, '2026-11', '120000') // a saved value, so the bad text would count as a changed row
  const { user, api } = page()
  await toStep3(user)
  const s = screen.getByLabelText('เงินเก็บ')
  await user.clear(s)
  await user.type(s, 'abc')
  await user.click(screen.getByRole('button', { name: 'โอนเสร็จแล้ว — บันทึกยอด' }))
  expect(await screen.findByText("เงินเก็บ: ยอดเงินต้องเป็นตัวเลข: 'abc'")).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(api.applyChangesRemote).not.toHaveBeenCalled()
  // fixing the text lets the save go ahead
  await user.clear(s)
  await user.type(s, '120000')
  await user.click(screen.getByRole('button', { name: 'โอนเสร็จแล้ว — บันทึกยอด' }))
  await waitFor(() => expect(loc()).toBe('/balances?m=2026-11'))
})
