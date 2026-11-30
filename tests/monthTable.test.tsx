import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Route, Routes } from 'react-router-dom'
import { vi } from 'vitest'
import { emptyState } from '../src/core/draft'
import { setBalance } from '../src/core/balances'
import { formatTHB, signedTHB } from '../src/core/money'
import { monthLabel } from '../src/core/period'
import { compute } from '../src/core/summary'
import type { Allocation, Balance, FinanceState, StoredCalc } from '../src/core/types'
import { Mem, NOW, seedAccounts, setActive } from './helpers'
import { renderWithFinance } from './renderWithFinance'

const desktop = vi.hoisted(() => ({ value: true }))
vi.mock('../src/components/useIsDesktop', () => ({ useIsDesktop: () => desktop.value }))

import MonthTable from '../src/features/balances/MonthTable'
import BalancesPage from '../src/features/balances/BalancesPage'

/**
 * Accounts: a = "กสิกร ไว้ใช้" (A, A2), lh = "LH" (A, role LH), b = "เงินเก็บ" (B), c = "stock" (C),
 * x = "บัญชีเก่า" (B, inactive, only 2026-11).
 * 2026-11: a 36,600 · lh 200,000 · b 90,000 · c 320,000 · x 1,000 (all manual)
 * 2026-12: a 36,600 allocated · lh 205,000 allocated · b missing · c 320,000 carried; allocation LH 5,000
 */
function fixture() {
  const mem = new Mem(emptyState())
  const [a, lh, b, c, x] = seedAccounts(mem,
    [['กสิกร ไว้ใช้', 'A'], ['LH', 'A'], ['เงินเก็บ', 'B'], ['stock', 'C'], ['บัญชีเก่า', 'B']])
  const acc = (id: string) => mem.state.accounts.find((y) => y.id === id)!
  mem.apply({ upsert_accounts: [{ ...acc(a), role: 'A2' }, { ...acc(lh), role: 'LH' }] })
  mem.do((s) => setBalance(s, a, '2026-11', '36600'))
  mem.do((s) => setBalance(s, lh, '2026-11', '200000'))
  mem.do((s) => setBalance(s, b, '2026-11', '90000'))
  mem.do((s) => setBalance(s, c, '2026-11', '320000'))
  mem.do((s) => setBalance(s, x, '2026-11', '1000'))
  setActive(mem, x, false)
  const row = (account_id: string, amount_satang: number, source: Balance['source']): Balance =>
    ({ account_id, period: '2026-12', amount_satang, source, note: null, updated_at: NOW })
  const calc = {
    inputs_satang: { salary: 10_000_000, a2: 0, a3: 0, keep: 0 },
    transfers: { A2: 0, A3: 0, A1: 2_700_000, LH: 500_000 },
    targets: { A2: 3_660_000, A3: 2_400_000 },
    accounts: { A2: a, LH: lh },
    account_names: { A2: 'กสิกร ไว้ใช้', LH: 'LH' },
    total_out_satang: 3_200_000,
    items: [],
    accepted_negative: false,
  } as unknown as StoredCalc
  const alloc: Allocation = {
    period: '2026-12', inputs: { salary: '100000', a2: '', a3: '', keep: '' }, calc, confirmed_at: NOW, updated_at: NOW,
  }
  mem.apply({
    upsert_periods: [{ period: '2026-12', created_at: NOW }],
    upsert_balances: [row(a, 3_660_000, 'allocated'), row(lh, 20_500_000, 'allocated'), row(c, 32_000_000, 'carried')],
    upsert_allocations: [alloc],
  })
  return { state: mem.state, a, lh, b, c, x }
}

const bal = (s: FinanceState, aid: string, p: string) => s.balances.find((y) => y.account_id === aid && y.period === p)
const cells = (rowName: RegExp) => within(screen.getByRole('row', { name: rowName })).getAllByRole('cell')

beforeEach(() => {
  desktop.value = true
  localStorage.clear()
})

test('one column per period, group rows with totals, and total/change rows matching compute', async () => {
  const { state } = fixture()
  renderWithFinance(<MonthTable />, state, { route: '/balances' })
  const headers = await screen.findAllByRole('columnheader')
  expect(headers.map((h) => h.textContent)).toEqual(
    expect.arrayContaining(['บัญชี', expect.stringContaining(monthLabel('2026-11', 'long')), expect.stringContaining(monthLabel('2026-12', 'long'))]))
  expect(headers).toHaveLength(3)

  const sum = compute(state).summary
  const groupA = cells(/A · บัญชีบริหารค่าใช้จ่ายและเงินกันไว้/)
  expect(groupA[1]).toHaveTextContent(formatTHB(sum[0].group_totals_satang.A))
  expect(groupA[2]).toHaveTextContent(formatTHB(sum[1].group_totals_satang.A))

  const total = cells(/รวมสินทรัพย์/)
  expect(total[1]).toHaveTextContent(formatTHB(sum[0].total_satang))
  expect(total[2]).toHaveTextContent(formatTHB(sum[1].total_satang))
  const change = cells(/เปลี่ยนแปลงจากเดือนก่อนหน้า/)
  expect(change[1]).toHaveTextContent('เดือนแรก')
  expect(change[2]).toHaveTextContent(signedTHB(sum[1].change_satang))
  expect(change[2]).toHaveTextContent(`เทียบ ${monthLabel('2026-11')}`)

  expect(screen.getByLabelText('เงินเก็บ 2026-12')).toHaveAttribute('placeholder', '—')
  expect(screen.getByLabelText('เงินเก็บ 2026-12').closest('td')).toHaveClass('cell', 'missing')
  expect(screen.getByLabelText('stock 2026-12').closest('td')).toHaveClass('carried')
  expect(screen.getByLabelText('stock 2026-12').closest('td')).toHaveAttribute('title',
    `ยอดยกมาจาก ${monthLabel('2026-11')} — ยังไม่ได้ตรวจยอดใหม่ (พิมพ์ยอดเพื่อยืนยัน)`)
  expect(screen.getByLabelText('กสิกร ไว้ใช้ 2026-12')).toHaveValue('36,600.00')
  expect(screen.getByText('(โอน 5,000.00)')).toBeInTheDocument()
  expect(screen.getByText('(โอน 5,000.00)').closest('td')).toContainElement(screen.getByLabelText('LH 2026-12'))
  expect(cells(/สถานะ/)[2]).toHaveTextContent('ขาด 1 บัญชี')
})

test('Enter and ↓ move to the next account of the same month, ↑ moves up, Esc reverts', async () => {
  const user = userEvent.setup()
  const { state } = fixture()
  const { api } = renderWithFinance(<MonthTable />, state, { route: '/balances' })
  const a = await screen.findByLabelText('กสิกร ไว้ใช้ 2026-12')
  await user.click(a)
  await user.keyboard('{ArrowDown}')
  expect(screen.getByLabelText('LH 2026-12')).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(screen.getByLabelText('เงินเก็บ 2026-12')).toHaveFocus()
  await user.keyboard('{ArrowUp}')
  expect(screen.getByLabelText('LH 2026-12')).toHaveFocus()
  await user.keyboard('999{Escape}')
  expect(screen.getByLabelText('LH 2026-12')).toHaveValue('205,000.00')
  expect(api.applyChangesRemote).not.toHaveBeenCalled()
})

test('typing and Enter saves through the shared commit and moves down', async () => {
  const user = userEvent.setup()
  const { state, b } = fixture()
  const { mem } = renderWithFinance(<MonthTable />, state, { route: '/balances' })
  const input = await screen.findByLabelText('เงินเก็บ 2026-12')
  await user.click(input)
  await user.type(input, '1,234.5{Enter}')
  await waitFor(() => expect(bal(mem.state, b, '2026-12')).toMatchObject({ amount_satang: 123450, source: 'manual' }))
  expect(await screen.findByText('บันทึกแล้ว')).toBeInTheDocument()
  await waitFor(() => expect(screen.getByLabelText('เงินเก็บ 2026-12')).toHaveValue('1,234.50'))
  expect(screen.getByLabelText('stock 2026-12')).toHaveFocus()
})

test('right-click on a cell opens NoteDialog (or asks for a balance first)', async () => {
  const user = userEvent.setup()
  const { state, a } = fixture()
  const { mem } = renderWithFinance(<MonthTable />, state, { route: '/balances' })
  fireEvent.contextMenu((await screen.findByLabelText('เงินเก็บ 2026-12')).closest('td')!)
  expect(await screen.findByText('กรอกยอดก่อน แล้วจึงใส่หมายเหตุได้')).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).toBeNull()

  fireEvent.contextMenu(screen.getByLabelText('กสิกร ไว้ใช้ 2026-12'))
  const dlg = await screen.findByRole('dialog')
  expect(dlg).toHaveTextContent('หมายเหตุสำหรับยอดนี้ (เว้นว่างเพื่อลบ):')
  await user.type(within(dlg).getByRole('textbox'), 'ตรวจแล้ว')
  await user.click(within(dlg).getByRole('button', { name: 'บันทึก' }))
  await waitFor(() => expect(bal(mem.state, a, '2026-12')?.note).toBe('ตรวจแล้ว'))
  await waitFor(() => expect(screen.getByLabelText('กสิกร ไว้ใช้ 2026-12').closest('td')).toHaveClass('has-note'))
})

test('group folding persists in localStorage ffd-collapsed', async () => {
  const user = userEvent.setup()
  const { state } = fixture()
  const first = renderWithFinance(<MonthTable />, state, { route: '/balances' })
  const fold = await screen.findByRole('button', { name: /ซ่อนรายการบัญชีในกลุ่มนี้ A ·/ })
  expect(fold).toHaveAttribute('aria-expanded', 'true')
  await user.click(fold)
  expect(screen.queryByLabelText('กสิกร ไว้ใช้ 2026-12')).toBeNull()
  expect(screen.getByText('(2 บัญชี)')).toBeInTheDocument()
  expect(JSON.parse(localStorage.getItem('ffd-collapsed')!)).toEqual(['A'])
  first.view.unmount()

  renderWithFinance(<MonthTable />, state, { route: '/balances' })
  expect(await screen.findByLabelText('เงินเก็บ 2026-12')).toBeInTheDocument()
  expect(screen.queryByLabelText('กสิกร ไว้ใช้ 2026-12')).toBeNull()
  await user.click(screen.getByRole('button', { name: /แสดงรายการบัญชีในกลุ่มนี้ A ·/ }))
  expect(screen.getByLabelText('กสิกร ไว้ใช้ 2026-12')).toBeInTheDocument()
  expect(JSON.parse(localStorage.getItem('ffd-collapsed')!)).toEqual([])

  await user.click(screen.getByRole('button', { name: 'ซ่อน/แสดงทุกกลุ่ม' }))
  expect(screen.queryByLabelText('เงินเก็บ 2026-12')).toBeNull()
  expect(JSON.parse(localStorage.getItem('ffd-collapsed')!)).toEqual(['A', 'B', 'C', 'D'])
})

test('the แสดงบัญชีที่ปิดใช้งาน toggle shows inactive accounts', async () => {
  const user = userEvent.setup()
  const { state } = fixture()
  renderWithFinance(<MonthTable />, state, { route: '/balances' })
  await screen.findByLabelText('เงินเก็บ 2026-11')
  expect(screen.queryByLabelText('บัญชีเก่า 2026-11')).toBeNull()
  expect(screen.getByText('(+1 บัญชีที่ซ่อน)')).toBeInTheDocument()
  await user.click(screen.getByLabelText('แสดงบัญชีที่ปิดใช้งาน'))
  expect(screen.getByLabelText('บัญชีเก่า 2026-11')).toHaveValue('1,000.00')
  expect(screen.getByLabelText('บัญชีเก่า 2026-12').closest('td')).toHaveClass('closed')
  expect(screen.queryByText('(+1 บัญชีที่ซ่อน)')).toBeNull()
})

test('each column footer links to its allocation', async () => {
  const { state } = fixture()
  renderWithFinance(<MonthTable />, state, { route: '/balances' })
  const plan = await screen.findByRole('row', { name: /เงินเดือนที่เข้าปลายเดือนก่อนหน้า/ })
  const [, nov, dec] = within(plan).getAllByRole('cell')
  const link = within(nov).getByRole('link', { name: 'จัดสรรเงินเดือน' })
  expect(link).toHaveAttribute('href', '/alloc/2026-11')
  expect(link).toHaveAttribute('title', `ใช้เงินเดือนที่เข้าปลาย ${monthLabel('2026-10')}`)
  expect(dec).toHaveTextContent('LH 5,000.00 ✓')
  expect(within(dec).getByRole('link', { name: 'เปิด' })).toHaveAttribute('href', '/alloc/2026-12')
})

test('ยกยอด in the status row carries forward after the app.js confirm', async () => {
  const user = userEvent.setup()
  const { state, b } = fixture()
  const { mem } = renderWithFinance(<MonthTable />, state, { route: '/balances' })
  await user.click(within((await screen.findByRole('row', { name: /สถานะ/ }))).getByRole('button', { name: 'ยกยอด' }))
  const dlg = await screen.findByRole('dialog')
  expect(dlg).toHaveTextContent('เติมช่องที่ว่างของ 2026-12 ด้วยยอดล่าสุดของแต่ละบัญชี?')
  await user.click(within(dlg).getByRole('button', { name: 'ตกลง' }))
  await waitFor(() => expect(bal(mem.state, b, '2026-12')).toMatchObject({ amount_satang: 9_000_000, source: 'carried' }))
  expect(await screen.findByText('ยกยอด 1 บัญชี')).toBeInTheDocument()
})

test('an empty month has a ✕ in its header that deletes it after confirm', async () => {
  const user = userEvent.setup()
  const { state } = fixture()
  const withEmpty = { ...state, periods: [...state.periods, { period: '2027-01', created_at: NOW }] }
  const { mem } = renderWithFinance(<MonthTable />, withEmpty, { route: '/balances' })
  await screen.findByLabelText('เงินเก็บ 2027-01')
  expect(screen.getAllByRole('button', { name: /^ลบเดือน/ })).toHaveLength(1)
  await user.click(screen.getByRole('button', { name: 'ลบเดือน 2027-01' }))
  const dlg = await screen.findByRole('dialog')
  expect(dlg).toHaveTextContent('ลบเดือน 2027-01 (ยังไม่มียอดบันทึก)?')
  await user.click(within(dlg).getByRole('button', { name: 'ตกลง' }))
  await waitFor(() => expect(mem.state.periods.map((p) => p.period)).not.toContain('2027-01'))
})

test('+ เพิ่มเดือน in the toolbar adds a month and opens its allocation', async () => {
  const user = userEvent.setup()
  const { state } = fixture()
  renderWithFinance(
    <Routes>
      <Route path="/balances" element={<MonthTable />} />
      <Route path="/alloc/:period" element={<div>alloc page</div>} />
    </Routes>,
    state, { route: '/balances' },
  )
  await user.click(await screen.findByRole('button', { name: '+ เพิ่มเดือน' }))
  expect(screen.getByLabelText('เดือน')).toHaveValue('2027-01')
  await user.click(screen.getByRole('button', { name: 'เพิ่ม' }))
  expect(await screen.findByText('alloc page')).toBeInTheDocument()
})

test('empty states', async () => {
  const mem = new Mem(emptyState())
  const first = renderWithFinance(<MonthTable />, mem.state, { route: '/balances' })
  expect(await screen.findByText(/ยังไม่มีบัญชี/)).toBeInTheDocument()
  first.view.unmount()
  seedAccounts(mem, [['เงินเก็บ', 'B']])
  renderWithFinance(<MonthTable />, mem.state, { route: '/balances' })
  expect(await screen.findByText(/ยังไม่มีเดือน/)).toBeInTheDocument()
})

test('BalancesPage shows MonthTable on desktop', async () => {
  const { state } = fixture()
  renderWithFinance(<BalancesPage />, state, { route: '/balances' })
  expect(await screen.findByRole('row', { name: /รวมสินทรัพย์/ })).toBeInTheDocument()
  expect(screen.queryByTestId('month-total')).toBeNull()
})
