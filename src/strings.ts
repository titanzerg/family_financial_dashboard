export const t = {
  appName: 'สรุปสินทรัพย์ครอบครัว',
  actions: {
    save: 'บันทึก',
    cancel: 'ยกเลิก',
    ok: 'ตกลง',
    signOut: 'ออกจากระบบ',
    retry: 'ลองใหม่',
  },
  states: {
    loading: 'กำลังโหลด…',
    loadFailed: 'โหลดข้อมูลไม่สำเร็จ',
    saveFailed: 'บันทึกไม่สำเร็จ',
    offline: 'ไม่มีการเชื่อมต่ออินเทอร์เน็ต — ต้องออนไลน์เพื่อโหลดและบันทึกข้อมูล',
  },
  nav: {
    balances: 'ยอด',
    dashboard: 'แดชบอร์ด',
    alloc: 'จัดสรร',
    more: 'เพิ่มเติม',
  },
  wip: 'กำลังจัดทำ',
  auth: {
    signInGoogle: 'เข้าสู่ระบบด้วย Google',
    notAllowed: 'บัญชีนี้ไม่ได้รับอนุญาตให้เข้าถึงข้อมูล',
    notAllowedHint: 'ให้ผู้ดูแลเพิ่มอีเมลนี้ในรายชื่อที่อนุญาต',
    signInFailed: 'เข้าสู่ระบบไม่สำเร็จ',
  },
} as const
