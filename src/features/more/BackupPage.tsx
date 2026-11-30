import { useState, type ChangeEvent } from 'react'
import { useFinance } from '../../api/FinanceContext'
import { Button } from '../../components/Button'
import { useToast } from '../../components/Toast'
import { exportJson, exportLongRows, exportWideRows, restoreJson } from '../../core/backup'
import { toCsv } from '../../core/csv'
import { ValidationError } from '../../core/errors'
import type { FinanceState } from '../../core/types'
import { downloadText } from '../../lib/download'

const NOT_BACKUP = 'ไฟล์ไม่ใช่ไฟล์สำรองข้อมูลของโปรแกรมนี้'
const CSV = 'text/csv;charset=utf-8'

/** YYYY-MM-DD in the device's local time. */
function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export default function BackupPage() {
  const { state, replaceAll, pending } = useFinance()
  const toast = useToast()
  const [restoring, setRestoring] = useState<FinanceState | null>(null)

  const downloadJson = () => {
    if (!state) return
    downloadText(`finance-backup-${stamp()}.json`, JSON.stringify(exportJson(state), null, 2), 'application/json')
  }

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    try {
      let data: unknown
      try {
        data = JSON.parse(await f.text())
      } catch {
        throw new ValidationError(NOT_BACKUP)
      }
      setRestoring(restoreJson(data))
    } catch (err) {
      toast.show(err instanceof ValidationError ? err.message : NOT_BACKUP, true)
    }
  }

  const doRestore = async () => {
    if (!restoring) return
    const s = restoring
    if (await replaceAll(s)) {
      setRestoring(null)
      toast.show(`กู้คืนแล้ว: ${s.accounts.length} บัญชี · ${s.periods.length} เดือน · ${s.balances.length} ยอด`)
    }
  }

  const card = 'rounded-xl bg-white p-4'
  return (
    <div className="mx-auto max-w-xl space-y-4 px-3 py-4">
      <h1 className="text-lg font-semibold">สำรอง / ส่งออก</h1>

      <section className={card}>
        <h2 className="mb-1 font-medium">ส่งออก</h2>
        <p className="mb-3 text-sm text-stone-500">ไฟล์ CSV เปิดใน Excel / Google Sheets ได้</p>
        <div className="flex flex-col gap-2">
          <Button variant="secondary" disabled={!state}
            onClick={() => state && downloadText(`monthly-summary-${stamp()}.csv`, toCsv(exportWideRows(state)), CSV)}>
            ส่งออกสรุปรายเดือน (CSV)
          </Button>
          <Button variant="secondary" disabled={!state}
            onClick={() => state && downloadText(`balances-${stamp()}.csv`, toCsv(exportLongRows(state)), CSV)}>
            ส่งออกยอดคงเหลือ (CSV)
          </Button>
          <Button disabled={!state} onClick={downloadJson}>ดาวน์โหลดไฟล์สำรองข้อมูล (JSON)</Button>
        </div>
        <p className="mt-3 text-xs text-stone-500">วิธีตั้งค่า Google Sheet อัตโนมัติ ดูที่ docs/backup.md</p>
      </section>

      <section className={card}>
        <h2 className="mb-1 font-medium">กู้คืนจากไฟล์สำรอง</h2>
        <p className="mb-3 text-sm text-stone-500">เลือกไฟล์ JSON ที่ดาวน์โหลดไว้</p>
        <label htmlFor="restore-file" className="sr-only">เลือกไฟล์สำรอง</label>
        <input id="restore-file" type="file" accept="application/json,.json" onChange={(e) => void onFile(e)}
          className="block w-full text-sm" />
      </section>

      {restoring && (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-4 sm:items-center"
          onKeyDown={(e) => e.key === 'Escape' && setRestoring(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="restore-text"
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <p id="restore-text" className="text-stone-800">ข้อมูลปัจจุบันจะถูกแทนที่ทั้งหมด</p>
            <div className="mt-5 flex flex-col gap-2">
              <Button variant="secondary" onClick={downloadJson}>ดาวน์โหลดข้อมูลปัจจุบันก่อน</Button>
              <Button variant="danger" pending={pending} onClick={() => void doRestore()}>กู้คืน</Button>
              <Button variant="ghost" onClick={() => setRestoring(null)}>ยกเลิก</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
