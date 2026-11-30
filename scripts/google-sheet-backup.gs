/**
 * Family Financial Dashboard → Google Sheet: daily read-only copy of the app's data.
 * Paste into the sheet's Extensions → Apps Script. Setup steps: docs/backup.md
 *
 * Script Properties needed (Project Settings → Script Properties):
 *   SUPABASE_URL       https://xxxx.supabase.co
 *   SUPABASE_ANON_KEY  the project's anon (public) key
 *   BACKUP_TOKEN       the token made in Supabase (see docs/backup.md)
 *
 * The daily call also keeps the free Supabase project from being paused.
 */

// Tab order in the sheet (the server's JSON key order is not reliable, so always write in this order).
var TABS = ['สรุปรายเดือน', 'ยอดทั้งหมด', 'จัดสรรเงินเดือน', 'บัญชี'];
// Columns holding dates (none: dates are shown as sent).
var DATE_HEADERS = [];
// Columns holding a month like "2026-11": kept as plain text so Sheets does not turn them into dates.
var TEXT_HEADERS = ['เดือน'];
var INFO_TAB = 'ข้อมูล backup';

/** Adds a menu so the backup can be run by hand. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('💰 Backup').addItem('อัปเดตตอนนี้', 'backupNow').addItem('ตั้งให้อัปเดตทุกวัน', 'setupDailyBackup').addToUi();
}

/** Run once: updates now, then every day around 03:00 (sheet's time zone). */
function setupDailyBackup() {
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    if (tr.getHandlerFunction() === 'backupNow') ScriptApp.deleteTrigger(tr);
  });
  ScriptApp.newTrigger('backupNow').timeBased().everyDays(1).atHour(3).create();
  backupNow();
}

/** Fetches everything and rewrites each tab. Throws on any failure so the trigger's failure email fires. */
function backupNow() {
  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('SUPABASE_URL');
  var key = props.getProperty('SUPABASE_ANON_KEY');
  var token = props.getProperty('BACKUP_TOKEN');
  if (!url || !key || !token) throw new Error('ยังไม่ได้ตั้งค่า Script Properties: SUPABASE_URL, SUPABASE_ANON_KEY, BACKUP_TOKEN');

  var res = UrlFetchApp.fetch(url.replace(/\/+$/, '') + '/rest/v1/rpc/sheet_export', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: key, Authorization: 'Bearer ' + key },
    payload: JSON.stringify({ p_token: token }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) {
    throw new Error('ดึงข้อมูลไม่สำเร็จ (' + res.getResponseCode() + '): ' + res.getContentText());
  }
  var data = JSON.parse(res.getContentText());
  if (!data || Object.keys(data).length === 0) throw new Error('ดึงข้อมูลไม่สำเร็จ: เซิร์ฟเวอร์ส่งข้อมูลว่าง');

  var missing = TABS.filter(function (n) { return !Array.isArray(data[n]) || data[n].length === 0; });
  if (missing.length) throw new Error('ดึงข้อมูลไม่สำเร็จ: ไม่มีแท็บ ' + missing.join(', '));

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var names = TABS.concat(
    Object.keys(data).filter(function (n) { return TABS.indexOf(n) < 0; })
  );
  names.forEach(function (name) { writeTab(ss, name, data[name]); });
  writeInfo(ss, names, data);
}

function writeTab(ss, name, rows) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  var header = rows[0];
  var dateCols = header.map(function (h, i) { return DATE_HEADERS.indexOf(h) >= 0 ? i : -1; }).filter(function (i) { return i >= 0; });
  var textCols = header.map(function (h, i) { return TEXT_HEADERS.indexOf(h) >= 0 ? i : -1; }).filter(function (i) { return i >= 0; });
  var values = rows.map(function (r) {
    return r.map(function (v) { return v === null || v === undefined ? '' : safeCell(v); });
  });

  sh.clearContents();
  textCols.forEach(function (c) { sh.getRange(1, c + 1, values.length, 1).setNumberFormat('@'); });
  sh.getRange(1, 1, values.length, header.length).setValues(values);
  sh.getRange(1, 1, 1, header.length).setFontWeight('bold').setBackground('#fde68a');
  sh.setFrozenRows(1);
  if (values.length > 1) {
    dateCols.forEach(function (c) { sh.getRange(2, c + 1, values.length - 1, 1).setNumberFormat('yy/mm/dd'); });
  }
  sh.autoResizeColumns(1, header.length);
}

/**
 * Text starting with = + - @ would run as a formula (an account name or note is typed by a user),
 * so it gets a leading ' . Numbers, and numeric text such as "-10.00", are left alone.
 */
function safeCell(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@]/.test(v) && !/^[+-]?\d[\d,]*(\.\d+)?$/.test(v) ? "'" + v : v;
}

function writeInfo(ss, names, data) {
  var sh = ss.getSheetByName(INFO_TAB) || ss.insertSheet(INFO_TAB, 0);
  sh.clearContents();
  var rows = [['อัปเดตล่าสุด', Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yy/MM/dd HH:mm')], ['', '']];
  rows.push(['แท็บ', 'จำนวนแถว']);
  names.forEach(function (n) { rows.push([n, data[n].length - 1]); });
  rows.push(['', '']);
  rows.push(['หมายเหตุ', 'ข้อมูลในชีตนี้ถูกเขียนทับทุกครั้งที่อัปเดต ดูของเก่าได้ที่ ไฟล์ → ประวัติเวอร์ชัน']);
  sh.getRange(1, 1, rows.length, 2).setValues(rows);
  sh.getRange(1, 1, 1, 2).setFontWeight('bold');
  sh.getRange(3, 1, 1, 2).setFontWeight('bold').setBackground('#fde68a');
  sh.autoResizeColumns(1, 2);
}
