import { MAX_SATANG as MAX } from './constants'
import { ValidationError } from './errors'

const NOT_NUMBER = 'ยอดเงินต้องเป็นตัวเลข'
const MAX_SATANG = BigInt(MAX)
const NF = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function pyRepr(v: string): string {
  return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

/** Parse user input into satang. Empty/null -> null (not recorded). Integer arithmetic only. */
export function parseAmount(v: unknown): number | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'boolean') throw new ValidationError(NOT_NUMBER)
  let text: string
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new ValidationError(NOT_NUMBER)
    if (Math.abs(v) >= 1e16) throw new ValidationError('ยอดเงินมากเกินไป')
    text = String(v)
    if (/e/i.test(text)) {
      // only tiny magnitudes reach here (e.g. 1e-7): never representable in 2 decimals unless 0
      if (v === 0) return 0
      throw new ValidationError('ยอดเงินมีทศนิยมได้ไม่เกิน 2 ตำแหน่ง')
    }
  } else if (typeof v === 'string') {
    text = v.trim().replace(/[,฿\s]/g, '')
    if (text === '') return null
  } else {
    throw new ValidationError(NOT_NUMBER)
  }
  if (/^[+-]?(nan|inf|infinity)$/i.test(text)) throw new ValidationError(NOT_NUMBER)
  const m = /^([+-])?(\d*)(?:\.(\d*))?$/.exec(text)
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) {
    throw new ValidationError(typeof v === 'string' ? `${NOT_NUMBER}: ${pyRepr(v)}` : NOT_NUMBER)
  }
  const neg = m[1] === '-'
  const intPart = m[2] || '0'
  const frac = m[3] ?? ''
  if (/[^0]/.test(frac.slice(2))) throw new ValidationError('ยอดเงินมีทศนิยมได้ไม่เกิน 2 ตำแหน่ง')
  const satang = BigInt(intPart) * 100n + BigInt(frac.slice(0, 2).padEnd(2, '0'))
  if (satang > MAX_SATANG) throw new ValidationError('ยอดเงินมากเกินไป')
  const n = Number(satang)
  return neg && n !== 0 ? -n : n
}

export function formatAmount(s: number | null): string {
  if (s === null) return ''
  const sign = s < 0 ? '-' : ''
  const a = Math.abs(s)
  return `${sign}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`
}

export function formatTHB(s: number | null): string {
  return s === null ? '' : NF.format(s / 100)
}

export function signedTHB(s: number | null): string {
  if (s === null) return '–'
  if (s > 0) return '+' + formatTHB(s)
  if (s < 0) return '−' + formatTHB(-s)
  return '0.00'
}
