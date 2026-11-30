const needsQuote = /[",\r\n]/

function cell(v: string): string {
  return needsQuote.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

/** RFC 4180 with CRLF, prefixed with a BOM so Excel shows Thai correctly. */
export function toCsv(rows: string[][]): string {
  return '﻿' + rows.map((r) => r.map(cell).join(',') + '\r\n').join('')
}
