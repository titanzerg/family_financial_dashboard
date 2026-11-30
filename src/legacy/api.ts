/**
 * The original static/app.js talks to `api(method, url, body)`. This answers those calls like
 * server.py `_api` did, on top of the TS core and Supabase: load fresh state → core op →
 * one applyChangesRemote. Calls run one at a time, in the order they were made.
 * Errors reject with an Error whose message is the Thai text app.js shows in its toast.
 */
import { errorMessage } from '../api/errors'
import { createAccount, createGroup, moveAccount, moveGroup, updateAccount, updateGroup } from '../core/accounts'
import { confirmAllocation, deleteAllocation, previewAllocation } from '../core/allocation'
import { restoreJson } from '../core/backup'
import { addPeriod, carryForward, deletePeriod, setBalance, setBalanceNote } from '../core/balances'
import { ValidationError } from '../core/errors'
import type { ChangeSet, FinanceState, OpResult } from '../core/types'
import { legacyState } from './state'

export interface LegacyDeps {
  loadState(): Promise<FinanceState>
  applyChangesRemote(c: ChangeSet): Promise<void>
  replaceAllRemote(s: FinanceState): Promise<void>
}

type Body = Record<string, any>

interface Ctx {
  /** Fresh state from the server. */
  load(): Promise<FinanceState>
  /** Load fresh state, run a core op on it, send its changes; returns the op's result. */
  write<T>(op: (s: FinanceState) => OpResult<T>): Promise<T>
  /** Run a Supabase call; its failure becomes an Error with the Thai text. */
  remote<T>(f: () => Promise<T>): Promise<T>
  deps: LegacyDeps
}

type Handler = (m: string[], b: Body, ctx: Ctx) => Promise<unknown>

const ok = { ok: true }

/** [method, path regex, handler] — same paths as server.py `_api`. */
const ROUTES: [string, RegExp, Handler][] = [
  ['GET', /^\/api\/state$/, async (_m, _b, c) => legacyState(await c.load())],

  ['POST', /^\/api\/accounts$/, async (_m, b, c) =>
    ({ id: await c.write((s) => createAccount(s, b.name, b.group_code, b.note ?? null)) })],
  ['PATCH', /^\/api\/accounts\/([\w-]+)$/, (m, b, c) => c.write((s) => updateAccount(s, m[1], b))],
  ['POST', /^\/api\/accounts\/([\w-]+)\/move$/, async (m, b, c) => {
    await c.write((s) => moveAccount(s, m[1], b.direction))
    return ok
  }],

  ['POST', /^\/api\/groups$/, async (_m, b, c) =>
    ({ code: await c.write((s) => createGroup(s, b.name, b.note ?? null)) })],
  ['PATCH', /^\/api\/groups\/([\w-]+)$/, (m, b, c) => c.write((s) => updateGroup(s, m[1], b))],
  ['POST', /^\/api\/groups\/([\w-]+)\/move$/, async (m, b, c) => {
    await c.write((s) => moveGroup(s, m[1], b.direction))
    return ok
  }],

  ['POST', /^\/api\/periods$/, (_m, b, c) => c.write((s) => addPeriod(s, b.period, b.carry_groups || []))],
  ['DELETE', /^\/api\/periods\/([\d-]+)$/, async (m, _b, c) => {
    await c.write((s) => deletePeriod(s, m[1]))
    return ok
  }],
  ['POST', /^\/api\/periods\/([\d-]+)\/carry$/, async (m, b, c) =>
    ({ carried: await c.write((s) => carryForward(s, m[1], b.account_ids ?? undefined)) })],

  ['PUT', /^\/api\/balances$/, async (_m, b, c) => {
    if ('note' in b && !('amount' in b)) {
      await c.write((s) => setBalanceNote(s, b.account_id, b.period, b.note))
      return ok
    }
    const res = await c.write((s) =>
      setBalance(s, b.account_id, b.period, b.amount, b.note ?? null, !('note' in b)))
    return { ok: true, ...res }
  }],

  // preview is a pure read: never written back
  ['POST', /^\/api\/allocations\/([\d-]+)\/preview$/, async (m, b, c) =>
    previewAllocation(await c.load(), m[1], b.inputs)],
  ['POST', /^\/api\/allocations\/([\d-]+)\/confirm$/, (m, b, c) =>
    c.write((s) => confirmAllocation(s, m[1], b.inputs, b.balances, Boolean(b.accept_negative)))],
  ['DELETE', /^\/api\/allocations\/([\d-]+)$/, async (m, _b, c) => {
    await c.write((s) => deleteAllocation(s, m[1]))
    return ok
  }],

  ['POST', /^\/api\/restore$/, async (_m, b, c) => {
    const st = restoreJson(b) // validates everything first; throws before any write
    await c.remote(() => c.deps.replaceAllRemote(st))
    return { accounts: st.accounts.length, periods: st.periods.length, balances: st.balances.length }
  }],
]

/** Remote (Supabase) failures → Error with the Thai text from errorMessage. */
const wrapped = new WeakSet<Error>()
async function remote<T>(f: () => Promise<T>): Promise<T> {
  try {
    return await f()
  } catch (e) {
    const err = new Error(errorMessage(e))
    wrapped.add(err)
    throw err
  }
}

/** app.js's api(), plus snapshot(): fresh state read in the same FIFO queue (for downloads). */
export type LegacyApi = ((method: string, url: string, body?: unknown) => Promise<unknown>) & {
  snapshot(): Promise<FinanceState>
}

export function createLegacyApi(deps: LegacyDeps): LegacyApi {
  const ctx: Ctx = {
    deps,
    remote,
    load: () => remote(() => deps.loadState()),
    async write(op) {
      const r = op(await ctx.load())
      await remote(() => deps.applyChangesRemote(r.changes))
      return r.result
    },
  }
  // FIFO: each call starts after the previous one settles; the chain itself never rejects.
  let queue: Promise<unknown> = Promise.resolve()
  const enqueue = <T>(f: () => Promise<T>): Promise<T> => {
    const run = queue.then(f)
    queue = run.then(() => undefined, () => undefined)
    return run
  }

  const api = (method: string, url: string, body?: unknown): Promise<unknown> => {
    const path = url.split('?')[0]
    let hit: { h: Handler; m: string[] } | null = null
    for (const [meth, re, h] of ROUTES) {
      const m = meth === method ? re.exec(path) : null
      if (m) {
        hit = { h, m }
        break
      }
    }
    if (!hit) return Promise.reject(new Error('not found'))
    const { h, m } = hit
    // like fetch + JSON: the handler sees a plain JSON copy of the body, app.js a plain JSON result
    const b: Body = body == null ? {} : JSON.parse(JSON.stringify(body))
    return enqueue(async () => {
      try {
        return JSON.parse(JSON.stringify(await h(m, b, ctx)))
      } catch (e) {
        if (e instanceof ValidationError) throw new Error(e.message)
        if (e instanceof Error && wrapped.has(e)) throw e
        throw new Error(errorMessage(e))
      }
    })
  }
  // runs after every call made before it, so a download includes writes still in the queue
  return Object.assign(api, { snapshot: () => enqueue(() => ctx.load()) })
}
