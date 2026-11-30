import { vi } from 'vitest'
import { downloadText } from '../src/lib/download'

test('downloadText keeps the blob URL alive for a while before revoking it', () => {
  vi.useFakeTimers()
  const create = vi.fn(() => 'blob:x')
  const revoke = vi.fn()
  Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke })
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  try {
    downloadText('a.csv', 'x', 'text/csv')
    expect(click).toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(revoke).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10_000)
    expect(revoke).toHaveBeenCalledWith('blob:x')
  } finally {
    click.mockRestore()
    vi.useRealTimers()
  }
})
