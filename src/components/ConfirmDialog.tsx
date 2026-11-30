import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { Button } from './Button'
import { t } from '../strings'

type Confirm = (text: string) => Promise<boolean>

const ConfirmContext = createContext<Confirm | null>(null)

/**
 * Promise-based confirm modal (`window.confirm` is unreliable in an installed PWA).
 * Opening a new confirm while one is open answers the old one with `false`.
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [text, setText] = useState<string | null>(null)
  const resolver = useRef<((ok: boolean) => void) | null>(null)

  const confirm = useCallback<Confirm>((msg) => {
    resolver.current?.(false)
    setText(msg)
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve
    })
  }, [])

  const answer = useCallback((ok: boolean) => {
    const r = resolver.current
    resolver.current = null
    setText(null)
    r?.(ok)
  }, [])

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {text !== null && <ConfirmModal text={text} onAnswer={answer} />}
    </ConfirmContext.Provider>
  )
}

function ConfirmModal({ text, onAnswer }: { text: string; onAnswer(ok: boolean): void }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-4 sm:items-center"
      onKeyDown={(e) => e.key === 'Escape' && onAnswer(false)}>
      <div role="dialog" aria-modal="true" aria-labelledby="confirm-text"
        className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
        <p id="confirm-text" className="whitespace-pre-line text-stone-800">{text}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => onAnswer(false)}>{t.actions.cancel}</Button>
          <Button autoFocus onClick={() => onAnswer(true)}>{t.actions.ok}</Button>
        </div>
      </div>
    </div>
  )
}

export function useConfirm(): Confirm {
  const ctx = useContext(ConfirmContext)
  if (!ctx) throw new Error('useConfirm must be used inside ConfirmProvider')
  return ctx
}
