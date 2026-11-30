import { screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { createAccount } from '../src/core/accounts'
import { setBalance } from '../src/core/balances'
import { exportJson, restoreJson } from '../src/core/backup'
import { emptyState } from '../src/core/draft'
import BackupPage from '../src/features/more/BackupPage'
import { downloadText } from '../src/lib/download'
import { Mem } from './helpers'
import { renderWithFinance } from './renderWithFinance'

vi.mock('../src/lib/download', () => ({ downloadText: vi.fn() }))

function seeded() {
  const mem = new Mem(emptyState())
  const a = mem.do((s) => createAccount(s, 'ออม', 'A'))
  mem.do((s) => setBalance(s, a, '2026-10', '100'))
  mem.do((s) => setBalance(s, a, '2026-11', '200'))
  return mem.state
}
// jsdom's File lacks text(); browsers have it.
const file = (text: string, name = 'b.json') => {
  const f = new File([text], name, { type: 'application/json' })
  f.text = async () => text
  return f
}
const dl = vi.mocked(downloadText)

describe('BackupPage', () => {
  beforeEach(() => dl.mockClear())

  it('downloads the three exports in order', async () => {
    const u = userEvent.setup()
    renderWithFinance(<BackupPage />, seeded())
    await u.click(await screen.findByRole('button', { name: /สรุปรายเดือน/ }))
    await u.click(screen.getByRole('button', { name: /ยอดคงเหลือ/ }))
    await u.click(screen.getByRole('button', { name: /สำรองข้อมูล/ }))
    expect(dl.mock.calls.map((c) => c[0])).toEqual([
      expect.stringMatching(/^monthly-summary-\d{4}-\d{2}-\d{2}\.csv$/),
      expect.stringMatching(/^balances-\d{4}-\d{2}-\d{2}\.csv$/),
      expect.stringMatching(/^finance-backup-\d{4}-\d{2}-\d{2}\.json$/),
    ])
    expect(dl.mock.calls[0][1].startsWith('﻿')).toBe(true)
    expect(dl.mock.calls[2][2]).toBe('application/json')
  })

  it('restore dialog: download first keeps dialog open, then restores', async () => {
    const u = userEvent.setup()
    const src = seeded()
    const backup = JSON.stringify(exportJson(src))
    const { api } = renderWithFinance(<BackupPage />, emptyState())
    await u.upload(await screen.findByLabelText('เลือกไฟล์สำรอง'), file(backup))
    const dlg = await screen.findByRole('dialog')
    expect(within(dlg).getByText('ข้อมูลปัจจุบันจะถูกแทนที่ทั้งหมด')).toBeInTheDocument()
    await u.click(within(dlg).getByRole('button', { name: 'ดาวน์โหลดข้อมูลปัจจุบันก่อน' }))
    expect(dl).toHaveBeenCalledTimes(1)
    expect(dl.mock.calls[0][0]).toMatch(/^finance-backup-/)
    expect(JSON.parse(dl.mock.calls[0][1]).format).toBe('family-finance-dashboard/backup')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await u.click(within(dlg).getByRole('button', { name: 'กู้คืน' }))
    await screen.findByText('กู้คืนแล้ว: 1 บัญชี · 2 เดือน · 2 ยอด')
    expect(api.replaceAllRemote).toHaveBeenCalledTimes(1)
    expect(api.replaceAllRemote.mock.calls[0][0]).toEqual(restoreJson(JSON.parse(backup)))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('cancel closes without restoring', async () => {
    const u = userEvent.setup()
    const { api } = renderWithFinance(<BackupPage />, emptyState())
    await u.upload(await screen.findByLabelText('เลือกไฟล์สำรอง'), file(JSON.stringify(exportJson(seeded()))))
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'ยกเลิก' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.replaceAllRemote).not.toHaveBeenCalled()
  })

  it('invalid files show an error and never restore', async () => {
    const u = userEvent.setup()
    const { api } = renderWithFinance(<BackupPage />, emptyState())
    const input = await screen.findByLabelText('เลือกไฟล์สำรอง')
    await u.upload(input, file('not json'))
    expect(await screen.findByText('ไฟล์ไม่ใช่ไฟล์สำรองข้อมูลของโปรแกรมนี้')).toBeInTheDocument()
    await u.upload(input, file('{"format":"x"}'))
    expect(await screen.findAllByText('ไฟล์ไม่ใช่ไฟล์สำรองข้อมูลของโปรแกรมนี้')).not.toHaveLength(0)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.replaceAllRemote).not.toHaveBeenCalled()
  })
})
