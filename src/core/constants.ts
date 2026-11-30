import type { Role } from './types'

export const SCHEMA_VERSION = 4

export const DEFAULT_GROUPS: ReadonlyArray<readonly [string, string, string, number, string]> = [
  ['A', 'บัญชีบริหารค่าใช้จ่ายและเงินกันไว้', 'Expense-management & earmarked', 1,
    'เงินกันไว้สำหรับค่าใช้จ่ายตามแผน และบัญชีใช้จ่ายรายเดือน — ไม่ใช่เงินเหลือใช้'],
  ['B', 'เงินฝากและเงินออม', 'Bank deposits & savings', 2,
    'บัญชีเงินฝาก/ออมทรัพย์ที่ไม่ได้ใช้จ่ายประจำ'],
  ['C', 'การลงทุนและสินทรัพย์ที่อัปเดตไม่บ่อย', 'Investments & low-frequency assets', 3,
    'หุ้น สหกรณ์ ทองคำ ฯลฯ — มูลค่าอาจไม่ได้อัปเดตทุกเดือน'],
  ['D', 'เงินสำรองโปะบ้าน (ยืดหยุ่น)', 'Flexible mortgage reserve', 4,
    'เงินที่กันไว้เผื่อโปะสินเชื่อบ้าน'],
]

export const SOURCES = ['manual', 'carried', 'allocated'] as const

export interface RoleInfo {
  label: string
  desc: string
  fixed_satang?: number
  target_satang?: number
}

export const ROLES: Record<Role, RoleInfo> = {
  SAL: { label: 'เงินเดือน', desc: 'บัญชีรับเงินเดือน — ต้นทางของการโอนทั้งหมด' },
  A1: { label: 'A-1', desc: 'เงินเก็บค่าใช้จ่ายรายปี', fixed_satang: 2_700_000 },
  A2: { label: 'A-2', desc: 'เงินใช้รายเดือนพี่สัก (จ่ายบัตรเครดิต)', target_satang: 3_660_000 },
  A3: { label: 'A-3', desc: 'เงินใช้รายเดือนแวร์ (จ่ายบัตรเครดิต)', target_satang: 2_400_000 },
  LH: { label: 'LH', desc: 'พักเงินค่างวดบ้าน และเงินสำรองฉุกเฉิน — รับเงินที่เหลือทั้งหมด' },
}

export const ROLE_ORDER: readonly Role[] = ['SAL', 'A1', 'A2', 'A3', 'LH']
// the order the user makes the transfers
export const TRANSFER_ORDER: readonly ('A2' | 'A3' | 'A1' | 'LH')[] = ['A2', 'A3', 'A1', 'LH']
// shown as information only, not a rule
export const LH_RESERVE_RANGE_SATANG: readonly [number, number] = [20_000_000, 30_000_000]

export const ALLOC_INPUTS = {
  salary: 'ยอดบัญชีเงินเดือน หลังเงินเดือนเข้า',
  a2: 'ยอด A-2 หลังจ่ายบัตรเครดิต',
  a3: 'ยอด A-3 หลังจ่ายบัตรเครดิต',
  keep: 'เงินที่ค้างไว้ในบัญชีเงินเดือน',
} as const

export const MAX_SATANG = 10 ** 15
