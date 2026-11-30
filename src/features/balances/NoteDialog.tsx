import { useState } from 'react'
import { Button } from '../../components/Button'
import { t } from '../../strings'

/** Edit the note of one balance. An empty note removes it (app.js contextmenu prompt). */
export default function NoteDialog({ title, initial, onSave, onClose }: {
  title?: string
  initial: string | null
  onSave(note: string): void | Promise<unknown>
  onClose(): void
}) {
  const [note, setNote] = useState(initial ?? '')
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-4 sm:items-center"
      onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <form role="dialog" aria-modal="true" aria-labelledby="note-title"
        className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl"
        onSubmit={async (e) => {
          e.preventDefault()
          await onSave(note)
          onClose()
        }}>
        {title && <p className="mb-1 font-semibold text-stone-800">{title}</p>}
        <label id="note-title" htmlFor="note-text" className="text-sm text-stone-600">หมายเหตุสำหรับยอดนี้ (เว้นว่างเพื่อลบ):</label>
        <textarea id="note-text" autoFocus rows={3} value={note} onChange={(e) => setNote(e.target.value)}
          className="mt-2 w-full rounded-xl border border-stone-300 p-2" />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>{t.actions.cancel}</Button>
          <Button type="submit">{t.actions.save}</Button>
        </div>
      </form>
    </div>
  )
}
