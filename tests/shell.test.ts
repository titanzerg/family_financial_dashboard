import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { exportJson } from '../src/core/backup'
import { emptyState } from '../src/core/draft'
import type { ChangeSet, FinanceState } from '../src/core/types'
import { createLegacyApi } from '../src/legacy/api'
import { startApp } from '../src/legacy/app.js'
import { LEGACY_MARKUP } from '../src/legacy/markup'
import { createDownloads, startShell, type ShellAuth, type ShellDeps } from '../src/shell'
import { Mem } from './helpers'

const flush = () => new Promise((r) => setTimeout(r, 0))

function fakeAuth(session: { user: { email: string } } | null) {
  return {
    getSession: vi.fn(async () => ({ data: { session }, error: null })),
    signInWithPassword: vi.fn(async () => ({ error: null })),
    signInWithOAuth: vi.fn(async () => ({ error: null })),
    signOut: vi.fn(async () => ({ error: null })),
    onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe() {} } } })),
  }
}

const member = { user: { email: 'wife@example.com' } }

function deps(over: Partial<ShellDeps> & { auth: ReturnType<typeof fakeAuth> }): ShellDeps {
  return {
    isMember: vi.fn(async () => true),
    startApp: vi.fn(),
    devLogin: null,
    reload: vi.fn(),
    ...over,
    auth: over.auth as unknown as ShellAuth,
  }
}

let root: HTMLElement
beforeEach(() => {
  document.body.innerHTML = ''
  root = document.createElement('div')
  document.body.appendChild(root)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('startShell', () => {
  it('no session shows the Google button and clicking it calls signInWithOAuth with redirectTo location.origin', async () => {
    const auth = fakeAuth(null)
    const d = deps({ auth })
    await startShell(root, d)
    expect(root.textContent).toContain('สรุปสินทรัพย์ครอบครัว')
    expect(root.textContent).toContain('เข้าสู่ระบบเพื่อดูข้อมูลการเงินของครอบครัว')
    const btn = [...root.querySelectorAll('button')].find((b) => b.textContent === 'เข้าสู่ระบบด้วย Google')!
    expect(btn).toBeTruthy()
    btn.click()
    await flush()
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({ provider: 'google', options: { redirectTo: location.origin } })
    expect(d.isMember).not.toHaveBeenCalled()
    expect(d.startApp).not.toHaveBeenCalled()
  })

  it('non-member sees the no-access text, the email and a sign-out button; startApp is never called', async () => {
    const auth = fakeAuth(member)
    const d = deps({ auth, isMember: vi.fn(async () => false) })
    await startShell(root, d)
    expect(root.textContent).toContain('บัญชีนี้ไม่ได้รับอนุญาตให้เข้าถึงข้อมูล')
    expect(root.textContent).toContain('wife@example.com')
    const out = [...root.querySelectorAll('button')].find((b) => b.textContent === 'ออกจากระบบ')!
    expect(out).toBeTruthy()
    out.click()
    await flush()
    expect(auth.signOut).toHaveBeenCalled()
    expect(d.startApp).not.toHaveBeenCalled()
  })

  it('member: startApp is called once with an api function and the original markup', async () => {
    const auth = fakeAuth(member)
    const d = deps({ auth })
    await startShell(root, d)
    expect(d.startApp).toHaveBeenCalledTimes(1)
    const [api, helpers] = (d.startApp as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(typeof api).toBe('function')
    expect(typeof helpers.signOut).toBe('function')
    expect(typeof helpers.download.monthlyCsv).toBe('function')
    expect(typeof helpers.download.balancesCsv).toBe('function')
    expect(typeof helpers.download.backupJson).toBe('function')
    const html = root.innerHTML
    for (const tab of ['ตารางรายเดือน', 'แดชบอร์ด', 'จัดการบัญชี', 'สำรอง / ส่งออก', 'ออกจากระบบ']) expect(html).toContain(tab)
    expect(html).not.toContain('ประวัติการแก้ไข')
    expect(html).not.toContain('/api/export/')
    expect(html).not.toContain('ระบบสำรองฐานข้อมูลอัตโนมัติ') // no server backups on the cloud app
    expect(html).toContain('ระบบจะดาวน์โหลดข้อมูลปัจจุบันเก็บไว้ให้ก่อนเสมอ')
    expect(root.textContent).toContain('wife@example.com')
  })

  it('membership query error shows โหลดข้อมูลไม่สำเร็จ with a retry that re-checks', async () => {
    const auth = fakeAuth(member)
    const isMember = vi.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(true)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const d = deps({ auth, isMember })
    await startShell(root, d)
    expect(root.textContent).toContain('โหลดข้อมูลไม่สำเร็จ')
    expect(d.startApp).not.toHaveBeenCalled()
    const retry = [...root.querySelectorAll('button')].find((b) => b.textContent === 'ลองอีกครั้ง')!
    retry.click()
    await vi.waitFor(() => expect(d.startApp).toHaveBeenCalledTimes(1))
    expect(isMember).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('signing out elsewhere reloads the page', async () => {
    const auth = fakeAuth(member)
    const d = deps({ auth })
    await startShell(root, d)
    const cb = (auth.onAuthStateChange.mock.calls[0] as unknown as [(e: string, s: unknown) => void])[0]
    cb('TOKEN_REFRESHED', member)
    expect(d.reload).not.toHaveBeenCalled()
    cb('SIGNED_OUT', null)
    expect(d.reload).toHaveBeenCalled()
  })
})

describe('createDownloads', () => {
  it('fetches fresh state and names files with the local date', async () => {
    const save = vi.fn()
    const load = vi.fn(async () => emptyState())
    const dl = createDownloads(load, save, () => new Date(2026, 0, 5, 23, 59))
    await dl.monthlyCsv()
    await dl.balancesCsv()
    await dl.backupJson()
    expect(load).toHaveBeenCalledTimes(3)
    expect(save.mock.calls.map((c) => c[0])).toEqual([
      'monthly-summary-2026-01-05.csv', 'balances-2026-01-05.csv', 'finance-backup-2026-01-05.json',
    ])
    expect(save.mock.calls[0][1].startsWith('﻿')).toBe(true)
    expect(JSON.parse(save.mock.calls[2][1]).format).toBe('family-finance-dashboard/backup')
  })

  it('a failed load (through the adapter snapshot) becomes an Error with Thai text; nothing is saved', async () => {
    const api = createLegacyApi({
      loadState: async () => { throw new Error('Failed to fetch') },
      applyChangesRemote: vi.fn(), replaceAllRemote: vi.fn(),
    })
    const save = vi.fn()
    await expect(createDownloads(api.snapshot, save).backupJson()).rejects.toThrow('ไม่มีการเชื่อมต่ออินเทอร์เน็ต')
    expect(save).not.toHaveBeenCalled()
  })

  it('a download issued right after a slow write includes that write (same FIFO queue)', async () => {
    const mem = new Mem(emptyState())
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const api = createLegacyApi({
      loadState: async () => structuredClone(mem.state),
      applyChangesRemote: async (c: ChangeSet) => { await gate; mem.apply(structuredClone(c)) },
      replaceAllRemote: vi.fn(),
    })
    const save = vi.fn()
    const write = api('POST', '/api/accounts', { name: 'บัญชีช้า', group_code: 'A' })
    const download = createDownloads(api.snapshot, save).backupJson()
    await flush()
    expect(save).not.toHaveBeenCalled() // still waiting behind the write
    release()
    await write
    await download
    expect(JSON.parse(save.mock.calls[0][1]).accounts.map((a: { name: string }) => a.name)).toContain('บัญชีช้า')
  })
})

/** Injects the original markup and starts app.js against `api`; resolves once the table is drawn. */
async function startLegacy(api: (m: string, u: string, b?: unknown) => Promise<unknown>, helpers: Parameters<typeof startApp>[1]) {
  document.body.innerHTML = LEGACY_MARKUP
  // jsdom has no named form controls (form.period); browsers do and app.js uses them
  for (const f of document.forms)
    for (const c of [...f.elements] as HTMLInputElement[])
      if (c.name && !(c.name in f)) Object.defineProperty(f, c.name, { get: () => f.elements.namedItem(c.name) })
  startApp(api, helpers)
  await vi.waitFor(() => expect(document.querySelector('table.grid')).not.toBeNull())
}

function chooseRestoreFile(json: unknown) {
  const input = document.querySelector<HTMLInputElement>('#restore-file')!
  const file = { name: 'old.json', text: async () => JSON.stringify(json) }
  Object.defineProperty(input, 'files', { value: [file], configurable: true })
  input.dispatchEvent(new Event('change', { bubbles: true }))
}

async function seededApi() {
  const mem = new Mem(emptyState())
  const real = createLegacyApi({
    loadState: async () => structuredClone(mem.state),
    applyChangesRemote: async (c: ChangeSet) => mem.apply(structuredClone(c)),
    replaceAllRemote: async (s: FinanceState) => { mem.state = structuredClone(s) },
  })
  const { id } = (await real('POST', '/api/accounts', { name: 'เงินเดือน', group_code: 'A' })) as { id: string }
  await real('POST', '/api/periods', { period: '2026-10', carry_groups: [] })
  await real('PUT', '/api/balances', { account_id: id, period: '2026-10', amount: '1000' })
  return { real, backup: exportJson(mem.state) }
}

describe('legacy app.js data tab', () => {
  it('restore flow downloads the current backup before calling POST /api/restore', async () => {
    const { real, backup } = await seededApi()
    const order: string[] = []
    let loads = 0 // GET /api/state answers whose render has run
    const api = vi.fn((m: string, u: string, b?: unknown) => {
      if (m !== 'GET') order.push(`${m} ${u}`)
      const r = real(m, u, b)
      if (m === 'GET') void r.then(() => setTimeout(() => loads++, 0))
      return r
    })
    const helpers = {
      signOut: vi.fn(),
      download: {
        monthlyCsv: vi.fn(async () => {}),
        balancesCsv: vi.fn(async () => {}),
        backupJson: vi.fn(async () => {
          order.push('backupJson:start')
          await flush()
          order.push('backupJson:done')
        }),
      },
    }
    vi.stubGlobal('confirm', vi.fn(() => true))
    await startLegacy(api, helpers)
    chooseRestoreFile(backup)
    await vi.waitFor(() => expect(order).toContain('POST /api/restore'))

    expect(confirm).toHaveBeenCalledTimes(1)
    expect(order).toEqual(['backupJson:start', 'backupJson:done', 'POST /api/restore'])
    await vi.waitFor(() => expect(document.querySelector('#toast')!.textContent).toBe('กู้คืนข้อมูลเรียบร้อย'))
    await vi.waitFor(() => expect(loads).toBe(2)) // reloaded after the restore

    // the export buttons call the helpers, and the sign-out link calls signOut
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('#tab-data button')]
    buttons.find((b) => b.textContent === 'ตารางรายเดือน (CSV เปิดใน Excel)')!.click()
    buttons.find((b) => b.textContent === 'ยอดทั้งหมดแบบรายการ (CSV)')!.click()
    buttons.find((b) => b.textContent === 'ไฟล์สำรองข้อมูลครบชุด (JSON)')!.click()
    buttons.find((b) => b.textContent === 'ดาวน์โหลดไฟล์สำรอง (JSON)')!.click()
    expect(helpers.download.monthlyCsv).toHaveBeenCalledTimes(1)
    expect(helpers.download.balancesCsv).toHaveBeenCalledTimes(1)
    expect(helpers.download.backupJson).toHaveBeenCalledTimes(3)
    document.querySelector<HTMLAnchorElement>('#sign-out')!.click()
    expect(helpers.signOut).toHaveBeenCalledTimes(1)
  })

  it('if the pre-restore download fails, POST /api/restore is never sent and the error is toasted', async () => {
    const { real, backup } = await seededApi()
    const sent: string[] = []
    const api = vi.fn((m: string, u: string, b?: unknown) => {
      sent.push(`${m} ${u}`)
      return real(m, u, b)
    })
    const fail = new Error('ไม่มีการเชื่อมต่ออินเทอร์เน็ต — ต้องออนไลน์เพื่อโหลดและบันทึกข้อมูล')
    const helpers = {
      signOut: vi.fn(),
      download: { monthlyCsv: vi.fn(), balancesCsv: vi.fn(), backupJson: vi.fn(async () => { throw fail }) },
    }
    vi.stubGlobal('confirm', vi.fn(() => true))
    // app.js's run() rethrows after toasting (as the original does), so the rejection is unhandled there;
    // capture it here instead of letting it fail the run
    const saved = process.listeners('unhandledRejection')
    process.removeAllListeners('unhandledRejection')
    const unhandled: unknown[] = []
    process.on('unhandledRejection', (r) => unhandled.push(r))
    try {
      await startLegacy(api, helpers)
      chooseRestoreFile(backup)
      await vi.waitFor(() => expect(document.querySelector('#toast')!.className).toBe('show error'))
      expect(document.querySelector('#toast')!.textContent).toBe(fail.message)
      await flush()
      await flush()
      expect(helpers.download.backupJson).toHaveBeenCalledTimes(1)
      expect(sent).not.toContain('POST /api/restore')
      expect(unhandled).toEqual([fail])
    } finally {
      process.removeAllListeners('unhandledRejection')
      for (const l of saved) process.on('unhandledRejection', l)
    }
  })
})
