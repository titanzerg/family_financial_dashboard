/// <reference types="node" />
// Turns a backup file (schema v1–v4, e.g. the Python app's export) into one SQL script that restores it
// through public.replace_all, signed in as a household member.
// Usage: npx tsx scripts/migrate.ts data/migration/old.json you@gmail.com > data/migration/migrate.sql
//        psql "$(cat db_connect.txt)" -X -v ON_ERROR_STOP=1 -f data/migration/migrate.sql
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { restoreJson } from '../src/core/backup'
import type { FinanceState } from '../src/core/types'
import { readJsonFile, rowCounts } from './compare-backups'

const sqlString = (s: string) => `'${s.replace(/'/g, "''")}'`

/** A dollar-quote tag that does not occur in `body`, so the literal cannot end early. */
function dollarTag(body: string): string {
  for (let i = 0; ; i++) {
    const tag = i === 0 ? '$migrate$' : `$migrate${i}$`
    if (!body.includes(tag)) return tag
  }
}

/**
 * Validates `data` with restoreJson (throws its ValidationError) and returns one transaction:
 * act as `authenticated` with `email` in the JWT claims, so replace_all's membership check and RLS apply.
 */
export function buildMigrationSql(data: unknown, email: string, now: string = new Date().toISOString()): string {
  return sqlForState(restoreJson(data, now), email)
}

/** The SQL for an already-validated state. */
function sqlForState(state: FinanceState, email: string): string {
  const e = email.trim()
  if (!e) throw new Error('ต้องระบุอีเมลที่อยู่ใน allowed_emails')
  const json = JSON.stringify(state)
  const tag = dollarTag(json)
  return [
    'begin;',
    'set local role authenticated;',
    `select set_config('request.jwt.claims', json_build_object('email', ${sqlString(e)})::text, true);`,
    `select public.replace_all(${tag}${json}${tag}::jsonb);`,
    'commit;',
    '',
  ].join('\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2)
  if (args.length !== 2) {
    console.error('usage: npx tsx scripts/migrate.ts data/migration/old.json you@gmail.com > data/migration/migrate.sql')
    process.exitCode = 2
  } else {
    try {
      const state = restoreJson(readJsonFile(args[0]))
      process.stdout.write(sqlForState(state, args[1]))
      console.error(`migrate.sql: ${rowCounts(state)}`)
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err))
      process.exitCode = 2
    }
  }
}
