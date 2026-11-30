import { describe, expect, it } from 'vitest'
import { ValidationError } from '../src/core/errors'
import { formatAmount, formatTHB, parseAmount, signedTHB } from '../src/core/money'
import { currentPeriod, monthLabel, nextMonth, parsePeriod, prevMonth } from '../src/core/period'
import { cleanText } from '../src/core/text'
import { emptyChangeSet, isEmptyChangeSet } from '../src/core/types'
import { NotFoundError } from '../src/core/errors'

describe('parseAmount', () => {
  it('parses valid amounts', () => {
    expect(parseAmount('1,234.56')).toBe(123456)
    expect(parseAmount('-500')).toBe(-50000)
    expect(parseAmount('0')).toBe(0)
    expect(parseAmount(12.3)).toBe(1230)
    expect(parseAmount('')).toBeNull()
    expect(parseAmount(null)).toBeNull()
    expect(parseAmount(' ฿500 ')).toBe(50000)
    expect(parseAmount('.5')).toBe(50)
    expect(parseAmount('1.230')).toBe(123)
    expect(parseAmount('1.1')).toBe(110)
  })
  it('rejects bad input', () => {
    for (const bad of ['abc', '1.234', 'nan', 'inf', true, [1], '-', '.', '1e3x']) {
      expect(() => parseAmount(bad), String(bad)).toThrow(ValidationError)
    }
  })
  it('uses exact messages', () => {
    expect(() => parseAmount('1.234')).toThrow('ยอดเงินมีทศนิยมได้ไม่เกิน 2 ตำแหน่ง')
    expect(() => parseAmount('abc')).toThrow("ยอดเงินต้องเป็นตัวเลข: 'abc'")
    expect(() => parseAmount('-')).toThrow('ยอดเงินต้องเป็นตัวเลข')
    expect(() => parseAmount('nan')).toThrow(/^ยอดเงินต้องเป็นตัวเลข$/)
    expect(() => parseAmount(true)).toThrow(/^ยอดเงินต้องเป็นตัวเลข$/)
    expect(() => parseAmount([1])).toThrow(/^ยอดเงินต้องเป็นตัวเลข$/)
    expect(() => parseAmount('99999999999999999')).toThrow('ยอดเงินมากเกินไป')
  })
})

describe('formatting', () => {
  it('formatAmount', () => {
    expect(formatAmount(123456)).toBe('1234.56')
    expect(formatAmount(-5)).toBe('-0.05')
    expect(formatAmount(null)).toBe('')
  })
  it('formatTHB / signedTHB', () => {
    expect(formatTHB(123456)).toBe('1,234.56')
    expect(formatTHB(null)).toBe('')
    expect(signedTHB(100000)).toBe('+1,000.00')
    expect(signedTHB(-100000)).toBe('−1,000.00')
    expect(signedTHB(0)).toBe('0.00')
    expect(signedTHB(null)).toBe('–')
  })
})

describe('periods', () => {
  it('parsePeriod', () => {
    expect(parsePeriod('2026-01')).toBe('2026-01')
    for (const bad of ['2026-13', '2026-00', '26-01', '2026/01', '2569-01x', 202601]) {
      expect(() => parsePeriod(bad), String(bad)).toThrow(ValidationError)
    }
  })
  it('prev/next month', () => {
    expect(prevMonth('2026-01')).toBe('2025-12')
    expect(prevMonth('2026-03')).toBe('2026-02')
    expect(nextMonth('2026-12')).toBe('2027-01')
    expect(nextMonth('2026-03')).toBe('2026-04')
  })
  it('monthLabel', () => {
    expect(monthLabel('2026-12')).toBe('ธ.ค. 2569')
    expect(monthLabel(null)).toBe('–')
    expect(monthLabel('2026-12', 'long')).toContain('ธันวาคม')
  })
  it('currentPeriod', () => {
    expect(currentPeriod(new Date(2026, 10, 30))).toBe('2026-11')
  })
})

describe('cleanText', () => {
  it('validates', () => {
    expect(() => cleanText('  ', 'ชื่อบัญชี', true)).toThrow('กรุณาระบุชื่อบัญชี')
    expect(() => cleanText(null, 'ชื่อบัญชี', true)).toThrow('กรุณาระบุชื่อบัญชี')
    expect(cleanText('  ', 'หมายเหตุ')).toBeNull()
    expect(cleanText(' x ', 'หมายเหตุ')).toBe('x')
    expect(() => cleanText(5, 'หมายเหตุ')).toThrow('หมายเหตุไม่ถูกต้อง')
    expect(() => cleanText('a'.repeat(501), 'หมายเหตุ')).toThrow('หมายเหตุยาวเกินไป')
  })
})

describe('misc', () => {
  it('change sets and errors', () => {
    expect(isEmptyChangeSet(emptyChangeSet())).toBe(true)
    const c = emptyChangeSet()
    c.delete_periods.push('2026-01')
    expect(isEmptyChangeSet(c)).toBe(false)
    expect(new NotFoundError('x')).toBeInstanceOf(ValidationError)
  })
})
