import { describe, expect, it } from 'vitest'
import { restoreJson } from '../src/core/backup'
import { buildMigrationSql } from '../scripts/migrate'

const NASTY = `it's $$ a $m$ "quoted" \\ note $migrate$ ;`

function backup(note: string = NASTY) {
  return {
    format: 'family-finance-dashboard/backup', schema_version: 3, exported_at: '2026-11-03T21:55:23',
    groups: [{ code: 'A', name_th: 'ก', name_en: 'a', sort_order: 1, description: null, is_active: 1 }],
    accounts: [{ id: 'acc_1', name: 'บัญชี', group_code: 'A', sort_order: 1, note: null, is_active: 1,
      created_at: '2026-01-01T10:00:00', updated_at: '2026-01-01T10:00:00', role: null }],
    periods: [{ period: '2026-11', created_at: '2026-11-03T21:55:23' }],
    balances: [{ account_id: 'acc_1', period: '2026-11', amount_satang: 12345, source: 'manual', note,
      updated_at: '2026-11-03T21:55:23' }],
    allocations: [],
  }
}

/** Pulls the dollar-quoted literal out of `public.replace_all($tag$...$tag$::jsonb)`. */
function literal(sql: string): { tag: string; body: string } {
  const m = /public\.replace_all\((\$[A-Za-z_0-9]*\$)([\s\S]*?)\1::jsonb\)/.exec(sql)
  if (!m) throw new Error('no dollar-quoted literal')
  return { tag: m[1], body: m[2] }
}

describe('buildMigrationSql', () => {
  it('builds one transaction that calls replace_all as the given member', () => {
    const sql = buildMigrationSql(backup(), 'me@example.com')
    expect(sql.trimStart().startsWith('begin;')).toBe(true)
    expect(sql.trimEnd().endsWith('commit;')).toBe(true)
    expect(sql).toContain('set local role authenticated;')
    expect(sql).toContain(
      "select set_config('request.jwt.claims', json_build_object('email', 'me@example.com')::text, true);")
    expect(sql).toContain('select public.replace_all(')
  })

  it('quotes the state safely even when the data contains quotes and $', () => {
    const sql = buildMigrationSql(backup(), 'me@example.com')
    const { tag, body } = literal(sql)
    expect(body).not.toContain(tag)
    const state = JSON.parse(body)
    expect(state).toEqual(JSON.parse(JSON.stringify(restoreJson(backup(), state.balances[0].updated_at))))
    expect(state.balances[0].note).toBe(NASTY)
  })

  it('picks another tag when the default one appears in the data', () => {
    const first = literal(buildMigrationSql(backup('plain'), 'me@example.com')).tag
    const sql = buildMigrationSql(backup(`x ${first} y`), 'me@example.com')
    const { tag, body } = literal(sql)
    expect(tag).not.toBe(first)
    expect(JSON.parse(body).balances[0].note).toBe(`x ${first} y`)
  })

  it('escapes single quotes in the email', () => {
    const sql = buildMigrationSql(backup(), "o'brien@example.com")
    expect(sql).toContain("json_build_object('email', 'o''brien@example.com')")
  })

  it('rejects an invalid backup with the restoreJson error', () => {
    expect(() => buildMigrationSql({ format: 'nope' }, 'me@example.com'))
      .toThrow('ไฟล์ไม่ใช่ไฟล์สำรองข้อมูลของโปรแกรมนี้')
    expect(() => buildMigrationSql({ ...backup(), balances: [{ account_id: 'zzz', period: '2026-11' }] },
      'me@example.com')).toThrow('ยอดเงินอ้างอิงบัญชีหรือเดือนที่ไม่มีอยู่')
  })

  it('requires an email', () => {
    expect(() => buildMigrationSql(backup(), '  ')).toThrow()
  })
})
