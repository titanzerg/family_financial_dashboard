import { screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createAccount, updateAccount } from '../src/core/accounts'
import { setBalance } from '../src/core/balances'
import { emptyState } from '../src/core/draft'
import AccountsPage from '../src/features/more/AccountsPage'
import { Mem } from './helpers'
import { renderWithFinance } from './renderWithFinance'

function seeded() {
  const mem = new Mem(emptyState())
  const a = mem.do((s) => createAccount(s, 'เงินเดือน-บัญชี', 'A'))
  const b = mem.do((s) => createAccount(s, 'ออม', 'A'))
  mem.do((s) => setBalance(s, a, '2026-09', '100'))
  mem.do((s) => setBalance(s, a, '2026-10', '100'))
  return { mem, a, b }
}
const row = async (id: string) => within(await screen.findByTestId(`acc-${id}`))
const okDialog = async (u: ReturnType<typeof userEvent.setup>) =>
  u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'ตกลง' }))

describe('AccountsPage', () => {
  it('lists the 5 roles with rules and unset text', async () => {
    const { mem: seed, a } = seeded()
    seed.do((s) => updateAccount(s, a, { role: 'SAL' }))
    renderWithFinance(<AccountsPage />, seed.state)
    const sum = within(await screen.findByTestId('roles-summary'))
    expect(sum.getByText(/โอน 27,000\.00 ทุกเดือน/)).toBeInTheDocument()
    expect(sum.getByText(/เติมให้ครบ 36,600\.00/)).toBeInTheDocument()
    expect(sum.getByText(/เติมให้ครบ 24,000\.00/)).toBeInTheDocument()
    expect(sum.getByText('(ต้นทางของการโอน)')).toBeInTheDocument()
    expect(sum.getByText('(รับเงินที่เหลือทั้งหมด)')).toBeInTheDocument()
    expect(sum.getByText(/→ เงินเดือน-บัญชี/)).toBeInTheDocument()
    expect(sum.getAllByText(/ยังไม่ได้กำหนดบัญชี/)).toHaveLength(4)
    expect(screen.getByText(/มียอด 2026-09 ถึง 2026-10/)).toBeInTheDocument()
    expect(screen.getByText(/ยังไม่มียอด/)).toBeInTheDocument()
  })

  it('adds a group and an account', async () => {
    const u = userEvent.setup()
    const { mem: seed } = seeded()
    const { mem } = renderWithFinance(<AccountsPage />, seed.state)
    await u.type(await screen.findByLabelText('ชื่อกลุ่มใหม่'), 'กลุ่มใหม่')
    await u.click(screen.getByRole('button', { name: '+ เพิ่มกลุ่ม' }))
    await screen.findByText('เพิ่มกลุ่มแล้ว')
    expect(mem.state.groups.some((g) => g.name_th === 'กลุ่มใหม่')).toBe(true)
    expect(screen.getByLabelText('ชื่อกลุ่มใหม่')).toHaveValue('')
    await u.type(screen.getByLabelText('ชื่อบัญชีใหม่'), 'บัญชีใหม่')
    await u.selectOptions(screen.getByLabelText('กลุ่มของบัญชีใหม่'), 'B')
    await u.click(screen.getByRole('button', { name: '+ เพิ่ม' }))
    await screen.findByText('เพิ่มบัญชีแล้ว')
    expect(mem.state.accounts.find((x) => x.name === 'บัญชีใหม่')?.group_code).toBe('B')
  })

  it('renames on blur only when changed', async () => {
    const u = userEvent.setup()
    const { mem: seed, a } = seeded()
    const { api, mem } = renderWithFinance(<AccountsPage />, seed.state)
    const input = await (await row(a)).findByLabelText('ชื่อบัญชี')
    await u.click(input)
    await u.tab()
    expect(api.applyChangesRemote).not.toHaveBeenCalled()
    await u.clear(input)
    await u.type(input, 'ชื่อใหม่')
    await u.tab()
    await screen.findByText(/เปลี่ยนชื่อแล้ว/)
    expect(mem.state.accounts.find((x) => x.id === a)!.name).toBe('ชื่อใหม่')
  })

  it('resets the input to the stored name when the rename fails', async () => {
    const u = userEvent.setup()
    const { mem: seed, a } = seeded()
    const { mem } = renderWithFinance(<AccountsPage />, seed.state)
    const input = await (await row(a)).findByLabelText('ชื่อบัญชี')
    await u.clear(input)
    await u.tab()
    await waitFor(() => expect(input).toHaveValue('เงินเดือน-บัญชี'))
    expect(mem.state.accounts.find((x) => x.id === a)!.name).toBe('เงินเดือน-บัญชี')
  })

  it('moves a role between accounts after confirming', async () => {
    const u = userEvent.setup()
    const { mem: seed, a, b } = seeded()
    seed.do((s) => updateAccount(s, a, { role: 'A1' }))
    const { mem } = renderWithFinance(<AccountsPage />, seed.state)
    await u.selectOptions((await row(b)).getByLabelText('บทบาท'), 'A1')
    await okDialog(u)
    await screen.findByText('บันทึกบทบาทแล้ว')
    const accs = mem.state.accounts
    expect(accs.find((x) => x.id === b)!.role).toBe('A1')
    expect(accs.find((x) => x.id === a)!.role).toBeNull()
  })

  it('shows the core error when deactivating a role holder', async () => {
    const u = userEvent.setup()
    const { mem: seed, a } = seeded()
    seed.do((s) => updateAccount(s, a, { role: 'A1' }))
    const { mem } = renderWithFinance(<AccountsPage />, seed.state)
    await u.click((await row(a)).getByRole('button', { name: 'ปิดใช้งาน' }))
    await okDialog(u)
    expect(await screen.findByText(/ยกเลิกบทบาทก่อนปิดใช้งาน/)).toBeInTheDocument()
    expect(mem.state.accounts.find((x) => x.id === a)!.is_active).toBe(true)
  })

  it('reorders accounts; first up is disabled', async () => {
    const u = userEvent.setup()
    const { mem: seed, a, b } = seeded()
    const { mem } = renderWithFinance(<AccountsPage />, seed.state)
    expect((await row(a)).getByRole('button', { name: 'เลื่อนขึ้น' })).toBeDisabled()
    expect((await row(b)).getByRole('button', { name: 'เลื่อนลง' })).toBeDisabled()
    await u.click((await row(b)).getByRole('button', { name: 'เลื่อนขึ้น' }))
    await waitFor(() => expect(mem.state.accounts.find((x) => x.id === b)!.sort_order).toBe(1))
    expect(mem.state.accounts.find((x) => x.id === a)!.sort_order).toBe(2)
  })

  it('reorders groups; first up is disabled', async () => {
    const u = userEvent.setup()
    const { mem } = renderWithFinance(<AccountsPage />, emptyState())
    const g = within(await screen.findByTestId('group-A'))
    expect(g.getByRole('button', { name: 'เลื่อนกลุ่มขึ้น' })).toBeDisabled()
    await u.click(within(screen.getByTestId('group-B')).getByRole('button', { name: 'เลื่อนกลุ่มขึ้น' }))
    await waitFor(() => expect(mem.state.groups.find((x) => x.code === 'B')!.sort_order).toBe(1))
    expect(mem.state.groups.find((x) => x.code === 'A')!.sort_order).toBe(2)
  })

  it('shows the core error when a group with active accounts is deactivated', async () => {
    const u = userEvent.setup()
    const { mem: seed } = seeded()
    const { mem } = renderWithFinance(<AccountsPage />, seed.state)
    await u.click(within(await screen.findByTestId('group-A')).getByRole('button', { name: 'ปิดใช้งานกลุ่ม' }))
    await okDialog(u)
    expect(await screen.findByText(/ปิดใช้งานกลุ่มไม่ได้ เพราะยังมีบัญชีที่ใช้งานอยู่ 2 บัญชี/)).toBeInTheDocument()
    expect(mem.state.groups.find((g) => g.code === 'A')!.is_active).toBe(true)
  })
})
