import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { vi } from 'vitest'
import { emptyState } from '../src/core/draft'
import { setBalance } from '../src/core/balances'
import type { Balance, FinanceState } from '../src/core/types'
import { Mem, NOW, seedAccounts } from './helpers'
import { renderWithFinance } from './renderWithFinance'

const desktop = vi.hoisted(() => ({ value: false }))
vi.mock('../src/components/useIsDesktop', () => ({ useIsDesktop: () => desktop.value }))

import MonthView from '../src/features/balances/MonthView'
import BalancesPage from '../src/features/balances/BalancesPage'
import Layout from '../src/components/Layout'

/**
 * Accounts: a = "กสิกร ไว้ใช้" (A, role A2), b = "เงินเก็บ" (B), c = "stock" (C).
 * 2026-11: a 36,600 · b 90,000 · c 320,000 (all manual)
 * 2026-12: a 36,600 allocated · b missing · c 320,000 carried
 */
function fixture(): { state: FinanceState; a: string; b: string; c: string } {
  const mem = new Mem(emptyState())
  const [a, b, c] = seedAccounts(mem, [['กสิกร ไว้ใช้', 'A'], ['เงินเก็บ', 'B'], ['stock', 'C']])
  const acc = mem.state.accounts.find((x) => x.id === a)!
  mem.apply({ upsert_accounts: [{ ...acc, role: 'A2' }] })
  mem.do((s) => setBalance(s, a, '2026-11', '36600'))
  mem.do((s) => setBalance(s, b, '2026-11', '90000'))
  mem.do((s) => setBalance(s, c, '2026-11', '320000'))
  const row = (account_id: string, amount_satang: number, source: Balance['source']): Balance =>
    ({ account_id, period: '2026-12', amount_satang, source, note: null, updated_at: NOW })
  mem.apply({
    upsert_periods: [{ period: '2026-12', created_at: NOW }],
    upsert_balances: [row(a, 3_660_000, 'allocated'), row(c, 32_000_000, 'carried')],
  })
  return { state: mem.state, a, b, c }
}

const bal = (s: FinanceState, aid: string, p: string) => s.balances.find((x) => x.account_id === aid && x.period === p)
const loc = () => screen.getByTestId('location').textContent

beforeEach(() => {
  desktop.value = false
})

test('shows accounts by group with role badge, source markers, missing cells and the month total', async () => {
  const { state } = fixture()
  renderWithFinance(<MonthView />, state, { route: '/balances?m=2026-12' })
  expect(await screen.findByText('A · บัญชีบริหารค่าใช้จ่ายและเงินกันไว้')).toBeInTheDocument()
  expect(screen.getByText('B · เงินฝากและเงินออม')).toBeInTheDocument()
  expect(screen.getByText('กสิกร ไว้ใช้')).toBeInTheDocument()
  expect(screen.getByText('A-2')).toBeInTheDocument()
  expect(screen.getByText('⇄')).toBeInTheDocument()
  expect(screen.getByText('↻')).toBeInTheDocument()
  expect(screen.getByLabelText('เงินเก็บ 2026-12')).toHaveAttribute('placeholder', 'ยังไม่กรอก')
  expect(screen.getByLabelText('เงินเก็บ 2026-12')).toHaveAttribute('inputmode', 'decimal')
  expect(screen.getByLabelText('กสิกร ไว้ใช้ 2026-12')).toHaveValue('36,600.00')
  const total = screen.getByTestId('month-total')
  expect(total).toHaveTextContent(/รวม ธ\.ค\. 2569\s*356,600\.00/)
})

test('defaults to the latest period with data when there is no ?m', async () => {
  const { state } = fixture()
  renderWithFinance(<MonthView />, state, { route: '/balances' })
  expect(await screen.findByTestId('month-total')).toHaveTextContent('รวม ธ.ค. 2569')
})

test('‹ and › change the month and the URL', async () => {
  const user = userEvent.setup()
  const { state } = fixture()
  renderWithFinance(<MonthView />, state, { route: '/balances?m=2026-12' })
  await screen.findByTestId('month-total')
  await user.click(screen.getByRole('button', { name: 'เดือนก่อนหน้า' }))
  expect(loc()).toBe('/balances?m=2026-11')
  expect(screen.getByTestId('month-total')).toHaveTextContent(/รวม พ\.ย\. 2569\s*446,600\.00/)
  await user.click(screen.getByRole('button', { name: 'เดือนถัดไป' }))
  await user.click(screen.getByRole('button', { name: 'เดือนถัดไป' }))
  expect(loc()).toBe('/balances?m=2027-01')
})

test('typing 1,234.5 and Enter saves 123450 as manual', async () => {
  const user = userEvent.setup()
  const { state, b } = fixture()
  const { mem } = renderWithFinance(<MonthView />, state, { route: '/balances?m=2026-12' })
  const input = await screen.findByLabelText('เงินเก็บ 2026-12')
  await user.click(input)
  await user.type(input, '1,234.5{Enter}')
  await waitFor(() => expect(bal(mem.state, b, '2026-12')).toMatchObject({ amount_satang: 123450, source: 'manual' }))
  await waitFor(() => expect(screen.getByLabelText('เงินเก็บ 2026-12')).toHaveValue('1,234.50'))
})

test('more than 2 decimals shows the error, keeps the text and saves nothing', async () => {
  const user = userEvent.setup()
  const { state } = fixture()
  const { api } = renderWithFinance(<MonthView />, state, { route: '/balances?m=2026-12' })
  const input = await screen.findByLabelText('เงินเก็บ 2026-12')
  await user.click(input)
  await user.type(input, '1.234{Enter}')
  expect(await screen.findByText('ยอดเงินมีทศนิยมได้ไม่เกิน 2 ตำแหน่ง')).toBeInTheDocument()
  expect(input).toHaveValue('1.234')
  expect(api.applyChangesRemote).not.toHaveBeenCalled()
})

test('editing a month with a carried later month asks first; cancel saves nothing', async () => {
  const user = userEvent.setup()
  const { state } = fixture()
  const { api } = renderWithFinance(<MonthView />, state, { route: '/balances?m=2026-11' })
  const input = await screen.findByLabelText('stock 2026-11')
  await user.clear(input)
  await user.type(input, '330000{Enter}')
  const dlg = await screen.findByRole('dialog')
  expect(dlg).toHaveTextContent('การแก้ไขนี้มีผลกับค่าอื่น:')
  expect(dlg).toHaveTextContent('• ยอด ธ.ค. 2569 ของบัญชีนี้ (ยกมา) จะถูกคำนวณใหม่ตามยอดนี้')
  expect(dlg).toHaveTextContent('• ยอดรวมและส่วนต่างเทียบเดือนถัดไปจะคำนวณใหม่')
  await user.click(within(dlg).getByRole('button', { name: 'ยกเลิก' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(api.applyChangesRemote).not.toHaveBeenCalled()
  expect(screen.getByLabelText('stock 2026-11')).toHaveValue('320,000.00')
})

test('confirming the warning saves and recalculates the carried month', async () => {
  const user = userEvent.setup()
  const { state, c } = fixture()
  const { mem } = renderWithFinance(<MonthView />, state, { route: '/balances?m=2026-11' })
  const input = await screen.findByLabelText('stock 2026-11')
  await user.clear(input)
  await user.type(input, '330000{Enter}')
  const dlg = await screen.findByRole('dialog')
  await user.click(within(dlg).getByRole('button', { name: 'ตกลง' }))
  await waitFor(() => expect(bal(mem.state, c, '2026-12')?.amount_satang).toBe(33_000_000))
  expect(bal(mem.state, c, '2026-11')).toMatchObject({ amount_satang: 33_000_000, source: 'manual' })
})

test('typing into a month that does not exist yet creates it', async () => {
  const user = userEvent.setup()
  const { state, b } = fixture()
  const { mem } = renderWithFinance(<MonthView />, state, { route: '/balances?m=2027-01' })
  const input = await screen.findByLabelText('เงินเก็บ 2027-01')
  await user.click(input)
  await user.type(input, '500{Enter}')
  await waitFor(() => expect(mem.state.periods.map((p) => p.period)).toContain('2027-01'))
  expect(bal(mem.state, b, '2027-01')?.amount_satang).toBe(50_000)
})

test('clearing a value asks before deleting it', async () => {
  const user = userEvent.setup()
  const { state, b } = fixture()
  const { mem, api } = renderWithFinance(<MonthView />, state, { route: '/balances?m=2026-11' })
  const input = await screen.findByLabelText('เงินเก็บ 2026-11')
  await user.clear(input)
  await user.keyboard('{Enter}')
  const dlg = await screen.findByRole('dialog')
  expect(dlg).toHaveTextContent('ล้างยอดของช่องนี้ (กลับเป็น “ยังไม่บันทึก”)?')
  await user.click(within(dlg).getByRole('button', { name: 'ยกเลิก' }))
  expect(api.applyChangesRemote).not.toHaveBeenCalled()
  await user.clear(screen.getByLabelText('เงินเก็บ 2026-11'))
  await user.keyboard('{Enter}')
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'ตกลง' }))
  await waitFor(() => expect(bal(mem.state, b, '2026-11')).toBeUndefined())
})

test('retyping the same number on an automatic cell saves it as manual', async () => {
  const user = userEvent.setup()
  const { state, a, c } = fixture()
  const { mem } = renderWithFinance(<MonthView />, state, { route: '/balances?m=2026-12' })
  const ia = await screen.findByLabelText('กสิกร ไว้ใช้ 2026-12')
  await user.clear(ia)
  await user.type(ia, '36600{Enter}')
  await waitFor(() => expect(bal(mem.state, a, '2026-12')?.source).toBe('manual'))
  const ic = screen.getByLabelText('stock 2026-12')
  await user.clear(ic)
  await user.type(ic, '320,000.00{Enter}')
  await waitFor(() => expect(bal(mem.state, c, '2026-12')?.source).toBe('manual'))
  expect(bal(mem.state, c, '2026-12')?.amount_satang).toBe(32_000_000)
})

test('retyping the same number on a manual cell saves nothing', async () => {
  const user = userEvent.setup()
  const { state } = fixture()
  const { api } = renderWithFinance(<MonthView />, state, { route: '/balances?m=2026-11' })
  const input = await screen.findByLabelText('เงินเก็บ 2026-11')
  await user.clear(input)
  await user.type(input, '90000{Enter}')
  await waitFor(() => expect(screen.getByLabelText('เงินเก็บ 2026-11')).toHaveValue('90,000.00'))
  expect(api.applyChangesRemote).not.toHaveBeenCalled()
})

test('note button: needs a balance first, otherwise opens NoteDialog and saves the note', async () => {
  const user = userEvent.setup()
  const { state, a } = fixture()
  const { mem, api } = renderWithFinance(<MonthView />, state, { route: '/balances?m=2026-12' })
  await user.click(await screen.findByRole('button', { name: 'หมายเหตุ เงินเก็บ' }))
  expect(await screen.findByText('กรอกยอดก่อน แล้วจึงใส่หมายเหตุได้')).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(api.applyChangesRemote).not.toHaveBeenCalled()

  await user.click(screen.getByRole('button', { name: 'หมายเหตุ กสิกร ไว้ใช้' }))
  const dlg = await screen.findByRole('dialog')
  expect(dlg).toHaveTextContent('หมายเหตุสำหรับยอดนี้ (เว้นว่างเพื่อลบ):')
  await user.type(within(dlg).getByRole('textbox'), 'ตรวจแล้ว')
  await user.click(within(dlg).getByRole('button', { name: 'บันทึก' }))
  await waitFor(() => expect(bal(mem.state, a, '2026-12')?.note).toBe('ตรวจแล้ว'))
  expect(bal(mem.state, a, '2026-12')?.source).toBe('allocated')
})

test('month menu: carry-forward asks with the app.js text and fills empty cells', async () => {
  const user = userEvent.setup()
  const { state, b } = fixture()
  const { mem } = renderWithFinance(<MonthView />, state, { route: '/balances?m=2026-12' })
  await user.click(await screen.findByRole('button', { name: 'เมนูเดือน' }))
  expect(screen.queryByRole('menuitem', { name: 'ลบเดือนนี้' })).toBeNull() // month has data
  await user.click(screen.getByRole('menuitem', { name: 'เติมช่องที่ว่างด้วยยอดล่าสุด' }))
  const dlg = await screen.findByRole('dialog')
  expect(dlg).toHaveTextContent('เติมช่องที่ว่างของ 2026-12 ด้วยยอดล่าสุดของแต่ละบัญชี?')
  expect(dlg).toHaveTextContent('ยอดเหล่านี้จะถูกทำเครื่องหมาย “ยกมา” จนกว่าคุณจะกรอกยอดจริง')
  await user.click(within(dlg).getByRole('button', { name: 'ตกลง' }))
  await waitFor(() => expect(bal(mem.state, b, '2026-12')).toMatchObject({ amount_satang: 9_000_000, source: 'carried' }))
  expect(await screen.findByText('ยกยอด 1 บัญชี')).toBeInTheDocument()
})

test('month menu: delete is offered only for an empty month', async () => {
  const user = userEvent.setup()
  const { state } = fixture()
  const withEmpty = { ...state, periods: [...state.periods, { period: '2027-01', created_at: NOW }] }
  const { mem } = renderWithFinance(<MonthView />, withEmpty, { route: '/balances?m=2027-01' })
  await user.click(await screen.findByRole('button', { name: 'เมนูเดือน' }))
  await user.click(screen.getByRole('menuitem', { name: 'ลบเดือนนี้' }))
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'ตกลง' }))
  await waitFor(() => expect(mem.state.periods.map((p) => p.period)).not.toContain('2027-01'))
})

test('add month: defaults to the month after the last, carries group C and opens the allocation', async () => {
  const user = userEvent.setup()
  const { state, c, b } = fixture()
  const { mem } = renderWithFinance(
    <Routes>
      <Route path="/balances" element={<MonthView />} />
      <Route path="/alloc/:period" element={<div>alloc page</div>} />
    </Routes>,
    state, { route: '/balances?m=2026-12' },
  )
  await user.click(await screen.findByRole('button', { name: '+ เพิ่มเดือน' }))
  const month = screen.getByLabelText('เดือน')
  expect(month).toHaveValue('2027-01')
  expect(screen.getByLabelText('ยกยอดกลุ่มลงทุนจากเดือนก่อน')).toBeChecked()
  await user.click(screen.getByRole('button', { name: 'เพิ่ม' }))
  expect(await screen.findByText('alloc page')).toBeInTheDocument()
  expect(loc()).toBe('/alloc/2027-01')
  expect(bal(mem.state, c, '2027-01')).toMatchObject({ amount_satang: 32_000_000, source: 'carried' })
  expect(bal(mem.state, b, '2027-01')).toBeUndefined()
})

test('BalancesPage shows the month table on desktop', async () => {
  const { state } = fixture()
  desktop.value = true
  renderWithFinance(<BalancesPage />, state, { route: '/balances?m=2026-12' })
  expect(await screen.findByRole('row', { name: /รวมสินทรัพย์/ })).toBeInTheDocument()
  expect(screen.queryByTestId('month-total')).toBeNull()
})

test('Layout has the four nav entries', async () => {
  const { state } = fixture()
  renderWithFinance(<Layout><p>content</p></Layout>, state, { route: '/balances' })
  const nav = screen.getByRole('navigation')
  for (const [name, href] of [['ยอด', '/balances'], ['แดชบอร์ด', '/dashboard'], ['จัดสรร', '/alloc'], ['เพิ่มเติม', '/more']]) {
    expect(within(nav).getByRole('link', { name })).toHaveAttribute('href', href)
  }
  expect(within(nav).getByRole('link', { name: 'ยอด' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getByText('content')).toBeInTheDocument()
})

test('an unsaved invalid draft does not carry over to another month', async () => {
  const user = userEvent.setup()
  const { state } = fixture()
  const { api } = renderWithFinance(<MonthView />, state, { route: '/balances?m=2026-12' })
  const input = await screen.findByLabelText('เงินเก็บ 2026-12')
  await user.click(input)
  await user.type(input, '1.234')
  await user.click(screen.getByRole('button', { name: 'เดือนก่อนหน้า' }))
  expect(loc()).toBe('/balances?m=2026-11')
  expect(screen.getByLabelText('เงินเก็บ 2026-11')).toHaveValue('90,000.00')
  await user.click(screen.getByLabelText('เงินเก็บ 2026-11'))
  await user.tab()
  expect(api.applyChangesRemote).not.toHaveBeenCalled()
})

test('a failed save keeps the typed value in the field and shows the error', async () => {
  const user = userEvent.setup()
  const { state } = fixture()
  const { api } = renderWithFinance(<MonthView />, state, { route: '/balances?m=2026-12' })
  api.applyChangesRemote.mockRejectedValueOnce(new Error('network down'))
  const input = await screen.findByLabelText('เงินเก็บ 2026-12')
  await user.click(input)
  await user.type(input, '500{Enter}')
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(api.applyChangesRemote).toHaveBeenCalledTimes(1)
  expect(screen.getByLabelText('เงินเก็บ 2026-12')).toHaveValue('500')
})

test('editing a second field while the first save is in flight queues it: both saved, no error', async () => {
  const user = userEvent.setup()
  const { state, b, c } = fixture()
  const { api, mem } = renderWithFinance(<MonthView />, state, { route: '/balances?m=2026-12' })
  let release!: () => void
  const gate = new Promise<void>((r) => { release = r })
  const apply = api.applyChangesRemote.getMockImplementation()!
  api.applyChangesRemote.mockImplementationOnce(async (cs) => {
    await gate // the first save is slow
    await apply(cs)
  })
  const ib = await screen.findByLabelText('เงินเก็บ 2026-12')
  await user.click(ib)
  await user.keyboard('1000')
  await user.click(screen.getByLabelText('stock 2026-12')) // blur → save 1 starts and waits
  await user.keyboard('2000') // the raw value is selected on focus, so typing replaces it
  await user.tab() // blur → save 2 while save 1 is still in flight
  expect(api.applyChangesRemote).toHaveBeenCalledTimes(1)
  release()
  await waitFor(() => expect(api.applyChangesRemote).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(screen.getByLabelText('stock 2026-12')).toHaveValue('2,000.00'))
  expect(screen.getByLabelText('เงินเก็บ 2026-12')).toHaveValue('1,000.00')
  expect(bal(mem.state, b, '2026-12')?.amount_satang).toBe(100_000)
  expect(bal(mem.state, c, '2026-12')?.amount_satang).toBe(200_000)
  expect(screen.queryByRole('alert')).toBeNull()
})
