import { useLayoutEffect, useRef, useState, type InputHTMLAttributes } from 'react'
import { formatAmount, formatTHB } from '../core/money'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'defaultValue'> & {
  value: number | null
  /**
   * Called with the typed text when the user presses Enter or leaves an edited field.
   * Return `false` to keep the typed text in the field (e.g. invalid input); anything
   * else ends the edit and shows `value` again.
   */
  onCommit(text: string): Promise<boolean | void> | boolean | void
}

/** Amount field: formatted THB when idle, the raw amount while focused. Enter commits, Esc reverts. */
export function MoneyInput({ value, onCommit, onFocus, onBlur, onKeyDown, ...rest }: Props) {
  const [draft, setDraft] = useState<string | null>(null)
  const text = useRef('')
  const dirty = useRef(false)
  const busy = useRef(false)
  const ref = useRef<HTMLInputElement>(null)
  const selectAll = useRef(false)

  // select the raw value once it is rendered, so typing replaces it
  useLayoutEffect(() => {
    if (selectAll.current && document.activeElement === ref.current) ref.current?.select()
    selectAll.current = false
  })

  const commit = async (): Promise<boolean> => {
    if (busy.current) return true
    if (!dirty.current) {
      setDraft(null)
      return true
    }
    busy.current = true
    dirty.current = false
    try {
      if ((await onCommit(text.current)) === false) {
        dirty.current = true
        return false
      }
      setDraft(null)
      return true
    } finally {
      busy.current = false
    }
  }

  return (
    <input
      ref={ref}
      inputMode="decimal"
      autoComplete="off"
      {...rest}
      value={draft ?? formatTHB(value)}
      onFocus={(e) => {
        if (draft === null) {
          text.current = formatAmount(value)
          setDraft(text.current)
        }
        selectAll.current = true
        onFocus?.(e)
      }}
      onChange={(e) => {
        dirty.current = true
        text.current = e.target.value
        setDraft(e.target.value)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          void commit().then((ok) => {
            if (ok) ref.current?.blur()
          })
        } else if (e.key === 'Escape') {
          e.preventDefault()
          dirty.current = false
          setDraft(null)
          ref.current?.blur()
        }
        onKeyDown?.(e)
      }}
      onBlur={(e) => {
        void commit()
        onBlur?.(e)
      }}
    />
  )
}
