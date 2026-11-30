import { ValidationError } from './errors'

export function parsePeriod(v: unknown): string {
  if (typeof v !== 'string') throw new ValidationError('รูปแบบเดือนไม่ถูกต้อง (ต้องเป็น YYYY-MM)')
  const m = /^(\d{4})-(\d{2})$/.exec(v.trim())
  if (!m) {
    throw new ValidationError(`รูปแบบเดือนไม่ถูกต้อง: '${v}' (ต้องเป็น YYYY-MM ปี ค.ศ.)`)
  }
  const year = Number(m[1])
  const month = Number(m[2])
  if (year < 1900 || year > 2200) throw new ValidationError(`ปีไม่ถูกต้อง: ${year} (ใช้ปี ค.ศ.)`)
  if (month < 1 || month > 12) throw new ValidationError(`เดือนไม่ถูกต้อง: ${month}`)
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`
}

const pad = (n: number) => String(n).padStart(2, '0')

export function prevMonth(p: string): string {
  const y = Number(p.slice(0, 4))
  const m = Number(p.slice(5, 7))
  return m === 1 ? `${String(y - 1).padStart(4, '0')}-12` : `${p.slice(0, 4)}-${pad(m - 1)}`
}

export function nextMonth(p: string): string {
  const y = Number(p.slice(0, 4))
  const m = Number(p.slice(5, 7))
  return m === 12 ? `${String(y + 1).padStart(4, '0')}-01` : `${p.slice(0, 4)}-${pad(m + 1)}`
}

export function monthLabel(p: string | null, style: 'short' | 'long' = 'short'): string {
  if (!p) return '–'
  const [y, m] = p.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('th-TH', { month: style, year: 'numeric' })
}

export function currentPeriod(now: Date = new Date()): string {
  return `${String(now.getFullYear()).padStart(4, '0')}-${pad(now.getMonth() + 1)}`
}
