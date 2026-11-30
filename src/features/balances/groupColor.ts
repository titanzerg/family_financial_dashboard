import type { Group } from '../../core/types'

/** Literal class strings so Tailwind keeps them. */
const TOKENS = {
  gA: { head: 'bg-gA/15 border-gA', row: 'border-gA', bar: 'bg-gA', text: 'text-gA' },
  gB: { head: 'bg-gB/15 border-gB', row: 'border-gB', bar: 'bg-gB', text: 'text-gB' },
  gC: { head: 'bg-gC/15 border-gC', row: 'border-gC', bar: 'bg-gC', text: 'text-gC' },
  gD: { head: 'bg-gD/15 border-gD', row: 'border-gD', bar: 'bg-gD', text: 'text-gD' },
  gE: { head: 'bg-gE/15 border-gE', row: 'border-gE', bar: 'bg-gE', text: 'text-gE' },
  gF: { head: 'bg-gF/15 border-gF', row: 'border-gF', bar: 'bg-gF', text: 'text-gF' },
  gG: { head: 'bg-gG/15 border-gG', row: 'border-gG', bar: 'bg-gG', text: 'text-gG' },
} as const
type Token = keyof typeof TOKENS
const FIXED: Record<string, Token> = { A: 'gA', B: 'gB', C: 'gC', D: 'gD' }
const EXTRA: Token[] = ['gE', 'gF', 'gG']

/** Colour classes of a group, as app.js gcolor: A–D fixed, other groups cycle E, F, G. */
export function groupColor(code: string, groups: Group[]): { head: string; row: string; bar: string; text: string } {
  const fixed = FIXED[code]
  if (fixed) return TOKENS[fixed]
  const extra = groups.filter((g) => !FIXED[g.code]).map((g) => g.code)
  const i = Math.max(0, extra.indexOf(code))
  return TOKENS[EXTRA[i % EXTRA.length]]
}

/** Group heading, as app.js gLabel. */
export const groupLabel = (g: Group): string => (g.code.length === 1 ? `${g.code} · ` : '') + g.name_th
