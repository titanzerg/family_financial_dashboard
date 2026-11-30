const needsQuote = /[",\r\n]/
// Text a spreadsheet would run as a formula; numbers such as "-10.00" or "-1,234.50" are left alone.
const formulaStart = /^[=+\-@]/
const numeric = /^[+-]?\d[\d,]*(\.\d+)?$/

function cell(v: string): string {
  const safe = formulaStart.test(v) && !numeric.test(v) ? `'${v}` : v
  return needsQuote.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** RFC 4180 with CRLF, prefixed with a BOM so Excel shows Thai correctly. */
export function toCsv(rows: string[][]): string {
  return '﻿' + rows.map((r) => r.map(cell).join(',') + '\r\n').join('')
}
