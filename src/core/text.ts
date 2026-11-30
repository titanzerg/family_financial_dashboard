import { ValidationError } from './errors'

export function cleanText(
  v: unknown,
  field: string,
  required = false,
  maxLen = 500,
): string | null {
  if (v === null || v === undefined) {
    if (required) throw new ValidationError(`กรุณาระบุ${field}`)
    return null
  }
  if (typeof v !== 'string') throw new ValidationError(`${field}ไม่ถูกต้อง`)
  const t = v.trim()
  if (required && !t) throw new ValidationError(`กรุณาระบุ${field}`)
  if (t.length > maxLen) throw new ValidationError(`${field}ยาวเกินไป`)
  return t || null
}
