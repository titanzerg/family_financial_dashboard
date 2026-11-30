/**
 * What comes before the original screens: loading, Google sign-in, the allowlist check,
 * and the "no access" / "load failed" screens. Members get the original markup and
 * startApp (src/legacy/app.js) wired to the TS core + Supabase through createLegacyApi.
 */
import { applyChangesRemote, loadState, replaceAllRemote } from './api/finance'
import { errorMessage, unwrap } from './api/errors'
import { exportJson, exportLongRows, exportWideRows } from './core/backup'
import { toCsv } from './core/csv'
import type { FinanceState } from './core/types'
import { createLegacyApi } from './legacy/api'
import type { AppHelpers, LegacyApiFn } from './legacy/app.js'
import { startApp as startLegacyApp } from './legacy/app.js'
import { LEGACY_MARKUP } from './legacy/markup'
import { downloadText } from './lib/download'
import { supabase } from './lib/supabase'

const T = {
  appName: 'สรุปสินทรัพย์ครอบครัว',
  loading: 'กำลังโหลด…',
  signInLine: 'เข้าสู่ระบบเพื่อดูข้อมูลการเงินของครอบครัว',
  signInGoogle: 'เข้าสู่ระบบด้วย Google',
  signInFailed: 'เข้าสู่ระบบไม่สำเร็จ',
  notAllowed: 'บัญชีนี้ไม่ได้รับอนุญาตให้เข้าถึงข้อมูล',
  notAllowedHint: 'ให้ผู้ดูแลเพิ่มอีเมลนี้ในรายชื่อที่อนุญาต',
  signOut: 'ออกจากระบบ',
  loadFailed: 'โหลดข้อมูลไม่สำเร็จ',
  retry: 'ลองอีกครั้ง',
}

type AuthError = { message: string } | null
type SessionLike = { user: { email?: string | null } } | null

/** The part of supabase.auth the shell uses. */
export interface ShellAuth {
  getSession(): Promise<{ data: { session: SessionLike } }>
  signInWithPassword(c: { email: string; password: string }): Promise<{ error: AuthError }>
  signInWithOAuth(o: { provider: 'google'; options: { redirectTo: string } }): Promise<{ error: AuthError }>
  signOut(): Promise<unknown>
  onAuthStateChange(cb: (event: string, session: unknown) => void): unknown
}

export interface ShellDeps {
  auth: ShellAuth
  /** True when the signed-in email is in allowed_emails (RLS shows only the user's own row). */
  isMember(): Promise<boolean>
  startApp(api: LegacyApiFn, helpers: AppHelpers): void
  /** Dev-only auto sign-in (VITE_DEV_LOGIN_*); null in production and tests. */
  devLogin: { email: string; password: string } | null
  reload(): void
}

async function isMemberRemote(): Promise<boolean> {
  const rows = unwrap(await supabase.from('allowed_emails').select('email').limit(1))
  return (rows as unknown[]).length > 0
}

function devLoginFromEnv(): ShellDeps['devLogin'] {
  if (!import.meta.env.DEV) return null
  const email = import.meta.env.VITE_DEV_LOGIN_EMAIL as string | undefined
  const password = import.meta.env.VITE_DEV_LOGIN_PASSWORD as string | undefined
  return email && password ? { email, password } : null
}

function defaultDeps(): ShellDeps {
  return {
    auth: supabase.auth,
    isMember: isMemberRemote,
    startApp: startLegacyApp,
    devLogin: devLoginFromEnv(),
    reload: () => location.reload(),
  }
}

/** YYYY-MM-DD in the device's local time. */
function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

const CSV = 'text/csv;charset=utf-8'

/** The data-tab downloads, always from freshly loaded state; same file names as server.py. */
export function createDownloads(
  load: () => Promise<FinanceState> = () => loadState(),
  save: (filename: string, text: string, mime: string) => void = downloadText,
  now: () => Date = () => new Date(),
): AppHelpers['download'] {
  const fresh = async () => {
    try {
      return await load()
    } catch (e) {
      throw new Error(errorMessage(e))
    }
  }
  return {
    async monthlyCsv() {
      const s = await fresh()
      save(`monthly-summary-${stamp(now())}.csv`, toCsv(exportWideRows(s)), CSV)
    },
    async balancesCsv() {
      const s = await fresh()
      save(`balances-${stamp(now())}.csv`, toCsv(exportLongRows(s)), CSV)
    },
    async backupJson() {
      const s = await fresh()
      save(`finance-backup-${stamp(now())}.json`, JSON.stringify(exportJson(s), null, 1), 'application/json')
    },
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props)
  e.append(...children)
  return e
}

/** A centred card in the old style. */
function screen(root: HTMLElement, ...children: (Node | string)[]): void {
  root.replaceChildren(el('div', { className: 'shell' }, el('div', { className: 'card' }, ...children)))
}

export async function startShell(root: HTMLElement, deps: Partial<ShellDeps> = {}): Promise<void> {
  const d: ShellDeps = { ...defaultDeps(), ...deps }
  const { auth } = d

  const signOut = async () => {
    try {
      await auth.signOut()
    } catch (e) {
      console.warn('signOut failed:', e)
    }
    d.reload()
  }

  screen(root, el('p', { className: 'muted' }, T.loading))

  let session: SessionLike = null
  try {
    session = (await auth.getSession()).data.session
    if (!session && d.devLogin) {
      const { error } = await auth.signInWithPassword(d.devLogin)
      if (error) console.warn('Dev auto-login failed:', error.message)
      else session = (await auth.getSession()).data.session
    }
  } catch (e) {
    // never stay on the loading screen: treat as signed out (the sign-in page lets them retry)
    console.warn('getSession failed:', e)
    session = null
  }

  auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') d.reload()
  })

  if (!session) {
    const error = el('p', { className: 'error', role: 'alert' } as Partial<HTMLParagraphElement>)
    const btn = el('button', { type: 'button' }, T.signInGoogle)
    btn.addEventListener('click', async () => {
      error.textContent = ''
      try {
        const r = await auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin } })
        if (r.error) error.textContent = `${T.signInFailed}: ${r.error.message}`
      } catch (e) {
        error.textContent = `${T.signInFailed}: ${errorMessage(e)}`
      }
    })
    screen(root, el('h1', {}, T.appName), el('p', { className: 'muted' }, T.signInLine), btn, error)
    return
  }

  const email = session.user.email ?? ''

  const check = async (): Promise<void> => {
    screen(root, el('p', { className: 'muted' }, T.loading))
    let ok: boolean
    try {
      ok = await d.isMember()
    } catch (e) {
      console.warn('membership check failed:', e)
      const retry = el('button', { type: 'button' }, T.retry)
      retry.addEventListener('click', () => void check())
      screen(root, el('p', {}, T.loadFailed), retry)
      return
    }
    if (!ok) {
      const out = el('button', { type: 'button', className: 'ghost' }, T.signOut)
      out.addEventListener('click', () => void signOut())
      screen(root,
        el('p', {}, el('b', {}, T.notAllowed)),
        el('p', { className: 'muted' }, email),
        el('p', { className: 'muted' }, T.notAllowedHint),
        out)
      return
    }
    root.innerHTML = LEGACY_MARKUP
    const who = root.querySelector('#user-email')
    if (who) who.textContent = email
    d.startApp(createLegacyApi({ loadState: () => loadState(), applyChangesRemote, replaceAllRemote }), {
      signOut: () => void signOut(),
      download: createDownloads(),
    })
  }
  await check()
}
