/** Types for src/legacy/app.js (the original static/app.js, kept as plain JS). */
export type LegacyApiFn = (method: string, url: string, body?: unknown) => Promise<unknown>

export interface AppHelpers {
  signOut(): void
  download: {
    monthlyCsv(): Promise<void>
    balancesCsv(): Promise<void>
    backupJson(): Promise<void>
  }
}

/** Runs the original setup and first load against `api` instead of fetch. */
export function startApp(api: LegacyApiFn, helpers: AppHelpers): void
