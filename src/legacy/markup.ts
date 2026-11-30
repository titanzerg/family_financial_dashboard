/**
 * The <body> of static/index.html (header, main, allocation dialog, toast) for the cloud app.
 * Changes from the original: a sign-out link + email in the top bar, and the data tab
 * (browser downloads instead of /api/export links, no server backup list, no audit log).
 */
export const LEGACY_MARKUP = `
  <header class="topbar">
    <h1>สรุปสินทรัพย์ครอบครัว <small>Module 1 · ยอดรายเดือน + จัดสรรเงินเดือน</small></h1>
    <nav>
      <button data-tab="table" class="active">ตารางรายเดือน</button>
      <button data-tab="dashboard">แดชบอร์ด</button>
      <button data-tab="accounts">จัดการบัญชี</button>
      <button data-tab="data">สำรอง / ส่งออก</button>
      <small id="user-email" class="user-email"></small>
      <a href="#" id="sign-out" class="ghost">ออกจากระบบ</a>
    </nav>
  </header>

  <main>
    <section id="tab-table" class="tab active">
      <div class="toolbar">
        <form id="add-period-form" class="inline">
          <label>เพิ่มเดือน <input type="month" name="period" required></label>
          <label class="check" id="carry-label"><input type="checkbox" name="carry" checked> <span>ยกยอดกลุ่มลงทุนจากเดือนก่อน</span></label>
          <button type="submit">+ เพิ่มเดือน</button>
        </form>
      <div class="hint legend-row">
          <span class="legend transfer">⇄ ระบบเติมจากการจัดสรร</span>
          <span class="legend carried">↻ ยกมา</span>
          <span class="legend missing">ยังไม่ได้กรอก</span>
          <details class="howto"><summary>วิธีใช้</summary>
            ยอดเดือนละครั้ง จดหลังโอนแบ่งเงินเดือนเสร็จ (เงินเดือนที่เข้าปลาย ต.ค. → ยอดเดือน พ.ย.) ·
            ตอนเงินเดือนเข้า กด <b>จัดสรรเงินเดือน</b> ใต้ตารางของเดือนถัดไป ·
            กด Enter/Tab เพื่อบันทึก · ช่องว่าง = ยังไม่บันทึก (ไม่นับเป็น 0) · คลิกขวาที่ช่องเพื่อใส่หมายเหตุ ·
            ⇄ ระบบเติมให้ ควรเทียบกับแอปธนาคาร · ↻ ยอดยกมา ยังไม่ได้ตรวจยอดใหม่
          </details>
        </div>
        <button type="button" class="ghost" id="fold-all" title="ซ่อน/แสดงรายการบัญชีทุกกลุ่ม">ซ่อน/แสดงทุกกลุ่ม</button>
        <label class="check"><input type="checkbox" id="show-inactive"> แสดงบัญชีที่ปิดใช้งาน</label>
      </div>
      <div id="table-wrap" class="table-wrap"></div>
    </section>

    <section id="tab-dashboard" class="tab">
      <div class="toolbar">
        <label>เดือน <select id="dash-period"></select></label>
      </div>
      <div id="dashboard"></div>
    </section>

    <section id="tab-accounts" class="tab">
      <form id="add-group-form" class="card inline">
        <strong>เพิ่มกลุ่ม</strong>
        <input name="name" placeholder="ชื่อกลุ่ม" required maxlength="100">
        <input name="note" placeholder="หมายเหตุกลุ่ม (ถ้ามี)" maxlength="500">
        <button type="submit">+ เพิ่มกลุ่ม</button>
      </form>
      <form id="add-account-form" class="card inline">
        <strong>เพิ่มบัญชี</strong>
        <input name="name" placeholder="ชื่อบัญชี" required maxlength="100">
        <select name="group_code" id="new-account-group"></select>
        <input name="note" placeholder="หมายเหตุ (ถ้ามี)" maxlength="500">
        <button type="submit">+ เพิ่ม</button>
      </form>
      <p class="hint">การเปลี่ยนชื่อ เรียงลำดับ ย้ายกลุ่ม หรือปิดใช้งาน จะไม่ลบหรือสร้างประวัติใหม่ — ยอดเดิมยังผูกกับ ID เดิม
        (ระบบสำรองฐานข้อมูลอัตโนมัติก่อนย้ายกลุ่ม/ปิดใช้งาน) ·
        <b>บทบาท</b> ใช้ระบุบัญชีเงินเดือน, A-1, A-2, A-3 และ LH สำหรับการจัดสรรเงินเดือน (ผูกกับ ID ของบัญชี ไม่ใช่ชื่อ)</p>
      <div id="roles-summary"></div>
      <div id="accounts-list"></div>
    </section>

    <section id="tab-data" class="tab">
      <div class="card">
        <h3>ส่งออกข้อมูล</h3>
        <p>
          <button type="button" class="btn" id="download-monthly">ตารางรายเดือน (CSV เปิดใน Excel)</button>
          <button type="button" class="btn" id="download-balances">ยอดทั้งหมดแบบรายการ (CSV)</button>
          <button type="button" class="btn" id="download-backup">ไฟล์สำรองข้อมูลครบชุด (JSON)</button>
        </p>
      </div>
      <div class="card">
        <h3>สำรองข้อมูล</h3>
        <p><button type="button" id="backup-download">ดาวน์โหลดไฟล์สำรอง (JSON)</button></p>
        <p class="muted">มี Google Sheet สำรองให้อัตโนมัติทุกวัน (ดู docs/backup.md)</p>
      </div>
      <div class="card">
        <h3>กู้คืนจากไฟล์สำรอง (JSON)</h3>
        <p class="muted">ข้อมูลปัจจุบันจะถูกแทนที่ทั้งหมด — ระบบจะสำรองฐานข้อมูลปัจจุบันให้ก่อนเสมอ</p>
        <input type="file" id="restore-file" accept=".json,application/json">
      </div>
    </section>
  </main>

  <dialog id="alloc-dialog" aria-labelledby="alloc-title">
    <div id="alloc-body"></div>
  </dialog>

  <div id="toast" role="status" aria-live="polite"></div>
`
