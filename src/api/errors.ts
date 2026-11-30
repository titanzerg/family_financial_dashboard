import { t } from '../strings'

export class ApiError extends Error {
  code: string | undefined
  constructor(message: string, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

type PgResult<T> = { data: T | null; error: { message: string; code?: string } | null }

/** Throw on Supabase error, return data otherwise. */
export function unwrap<T>(res: PgResult<T>): T {
  if (res.error) throw new ApiError(res.error.message, res.error.code)
  return res.data as T
}

/** User-facing Thai message for any error thrown by the API layer. */
export function errorMessage(e: unknown): string {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return t.states.offline
  const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined
  const msg =
    typeof e === 'object' && e !== null && typeof (e as { message?: unknown }).message === 'string'
      ? (e as { message: string }).message
      : String(e)
  // RAISE EXCEPTION from our SQL functions: the message is already Thai.
  if (code === 'P0001') return msg
  if (code === '42501') return t.auth.notAllowed
  if (/fetch|network/i.test(msg)) return t.states.offline
  return `${t.states.saveFailed}: ${msg}`
}
