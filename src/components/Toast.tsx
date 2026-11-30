import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'

interface ToastApi {
  show(msg: string, isError?: boolean): void
}
interface ToastItem {
  id: number
  msg: string
  isError: boolean
}

const ToastContext = createContext<ToastApi | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const next = useRef(1)
  const show = useCallback((msg: string, isError = false) => {
    const id = next.current++
    setItems((xs) => [...xs, { id, msg, isError }])
    setTimeout(() => setItems((xs) => xs.filter((x) => x.id !== id)), isError ? 6000 : 3000)
  }, [])
  const api = useMemo(() => ({ show }), [show])
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 px-4" aria-live="polite">
        {items.map((x) => (
          <div
            key={x.id}
            role={x.isError ? 'alert' : 'status'}
            className={`pointer-events-auto max-w-md rounded-xl px-4 py-2 text-sm text-white shadow-lg ${x.isError ? 'bg-red-600' : 'bg-stone-800'}`}
          >
            {x.msg}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside ToastProvider')
  return ctx
}
