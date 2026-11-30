import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { emptyState } from '../src/core/draft'
import type { ChangeSet, FinanceState } from '../src/core/types'
import { createLegacyApi } from '../src/legacy/api'
import { startApp } from '../src/legacy/app.js'
import { LEGACY_MARKUP } from '../src/legacy/markup'
import { Mem } from './helpers'

type Api = ReturnType<typeof createLegacyApi>

async function seed(): Promise<Api> {
  const mem = new Mem(emptyState())
  const api = createLegacyApi({
    loadState: async () => structuredClone(mem.state),
    applyChangesRemote: async (c: ChangeSet) => mem.apply(structuredClone(c)),
    replaceAllRemote: async (s: FinanceState) => {
      mem.state = structuredClone(s)
    },
  })
  const mk = async (name: string) => ((await api('POST', '/api/accounts', { name, group_code: 'A' })) as { id: string }).id
  const a1 = await mk('หนึ่ง')
  const a2 = await mk('สอง')
  const a3 = await mk('สาม')
  const a4 = await mk('สี่')
  await api('PATCH', `/api/accounts/${a1}`, { role: 'SAL' })
  await api('POST', '/api/periods', { period: '2026-11', carry_groups: [] })
  await api('POST', '/api/periods', { period: '2026-12', carry_groups: [] })
  const set = (id: string, amount: string) => api('PUT', '/api/balances', { account_id: id, period: '2026-12', amount })
  await set(a1, '36600')
  await set(a2, '1234.50')
  await set(a3, '-500')
  await set(a4, '-123.45')
  return api
}

async function start(api: Api) {
  document.body.innerHTML = LEGACY_MARKUP
  for (const f of document.forms)
    for (const c of [...f.elements] as HTMLInputElement[])
      if (c.name && !(c.name in f)) Object.defineProperty(f, c.name, { get: () => f.elements.namedItem(c.name) })
  startApp(api as never, { signOut: vi.fn(), download: { saveBlob: vi.fn() } } as never)
  await vi.waitFor(() => expect(document.querySelector('table.grid td.cell input')).not.toBeNull())
}

const cellVals = () => [...document.querySelectorAll<HTMLInputElement>('table.grid td.cell input')].map((i) => i.value)

describe('legacy monthly table', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('table cells show 36,600 / 1,234.50 / -500 / -123.45', async () => {
    await start(await seed())
    const v = cellVals()
    expect(v).toContain('36,600')
    expect(v).toContain('1,234.50')
    expect(v).toContain('-500')
    expect(v).toContain('-123.45')
    expect(v).not.toContain('36,600.00')
  })

  it('focusing a cell shows the raw value 36600.00 for editing', async () => {
    await start(await seed())
    const i = [...document.querySelectorAll<HTMLInputElement>('table.grid td.cell input')].find((x) => x.value === '36,600')!
    i.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    expect(i.value).toBe('36600.00')
  })

  it('table headers are short months like ธ.ค. 69', async () => {
    await start(await seed())
    const heads = [...document.querySelectorAll('table.grid thead th')].map((t) => t.textContent)
    expect(heads.some((t) => t!.includes('ธ.ค. 69'))).toBe(true)
    expect(heads.some((t) => t!.includes('พ.ย. 69'))).toBe(true)
    expect(heads.join('')).not.toContain('ธันวาคม')
  })

  it('no .badge inside the monthly table or the dashboard account table; the allocation dialog still shows the role badge', async () => {
    await start(await seed())
    expect(document.querySelector('table.grid .badge')).toBeNull()
    document.querySelector<HTMLElement>('nav button[data-tab="dashboard"]')?.click()
    await vi.waitFor(() => expect(document.querySelector('table.simple')).not.toBeNull())
    expect(document.querySelector('table.simple .badge')).toBeNull()
    const dlg = document.querySelector('#alloc-dialog') as HTMLDialogElement
    dlg.showModal = () => {
      dlg.open = true
    } // jsdom has no showModal
    document.querySelector<HTMLElement>('[data-alloc]')!.click()
    const salary = document.querySelector<HTMLInputElement>('#alloc-in-salary')!
    salary.value = '50000'
    salary.dispatchEvent(new Event('input', { bubbles: true }))
    await vi.waitFor(() => expect(document.querySelector('#alloc-rows .badge')).not.toBeNull())
  })

  it('name cells carry the full label as a title; css truncates names on phones', async () => {
    await start(await seed())
    const names = [...document.querySelectorAll<HTMLElement>('table.grid .name')]
    const head = document.querySelector<HTMLElement>('table.grid tr.group-head .name')!
    expect(head.title).not.toContain('A · ')
    expect(head.title.split('\n')[0]).toBe(head.textContent!.replace(/[▸▾]/g, '').trim())
    expect(names.find((n) => n.textContent!.startsWith('เปลี่ยนแปลงจากเดือนก่อนหน้า'))!.title).toBe('เปลี่ยนแปลงจากเดือนก่อนหน้า')
    const css = readFileSync('src/legacy/style.css', 'utf8')
    const m = /@media \(max-width: 720px\) \{[^}]*\.grid \.name[^}]*text-overflow: ellipsis/.exec(css)
    expect(m).not.toBeNull()
  })

  it('group head has no code prefix; accounts tab shows "A - name"', async () => {
    await start(await seed())
    const head = document.querySelector<HTMLElement>('table.grid tr.group-head .name')!
    expect(head.textContent).not.toContain('A ·')
    expect(head.textContent).not.toContain('A -')
    document.querySelector<HTMLElement>('nav button[data-tab="accounts"]')!.click()
    await vi.waitFor(() => expect(document.querySelector('.acc-group')).not.toBeNull())
    const gname = document.querySelector<HTMLInputElement>('.acc-group[data-group="A"] input[name="name_th"]')!.value
    expect(document.querySelector('.acc-group[data-group="A"] h3')!.textContent).toContain('A - ')
    expect(document.querySelector('.acc-group[data-group="A"] input[name="name_th"]')!.previousElementSibling!.textContent).toBe('A - ')
    const opts = [...document.querySelectorAll<HTMLOptionElement>('#new-account-group option, select option')].map((o) => o.textContent)
    expect(opts).toContain(`A - ${gname}`)
    expect(document.querySelectorAll('#new-account-group option')[0].textContent).toBe(`A - ${gname}`)
  })

  it('style.css contains no prefers-color-scheme: dark', () => {
    expect(readFileSync('src/legacy/style.css', 'utf8')).not.toContain('prefers-color-scheme')
  })
})
