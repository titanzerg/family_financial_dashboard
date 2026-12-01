# Family Finance Dashboard — สรุปสินทรัพย์รายเดือน

เว็บแอปบันทึกยอดเงินของแต่ละบัญชี **เดือนละครั้ง** (จดหลังโอนแบ่งเงินเดือนเสร็จ) พร้อมขั้นตอน **จัดสรรเงินเดือน**
ที่คิดยอดโอน A-2/A-3/A-1/LH ให้ ใช้ได้ทั้งคอมพิวเตอร์และมือถือ (หน้าจอเดียวกับแอปเดิม) สองคนใช้ข้อมูลชุดเดียวกัน แต่ล็อกอินด้วยบัญชี Google ของตัวเอง

- หน้าเว็บ: หน้าจอเดิมของแอป Python (HTML/CSS/JS) + Vite + TypeScript core (ไฟล์ static ไม่ต้องมี server)
- ฐานข้อมูล + ล็อกอิน: [Supabase](https://supabase.com) แพ็กเกจฟรี (ล็อกอินด้วย Google เท่านั้น)
- โฮสติ้ง: [Vercel](https://vercel.com) แพ็กเกจฟรี (Hobby)

เอกสารประกอบ: [spec v0.3](spec_v0.3.md) · [design (cloud)](docs/superpowers/specs/2026-11-30-cloud-migration-design.md) · [backup](docs/backup.md)

## มีอะไรในแอป

เปิดลิงก์แล้วกด **เข้าสู่ระบบด้วย Google** (เฉพาะอีเมลที่อยู่ใน `allowed_emails`) จากนั้นจะเห็นหน้าจอเดิม มี 4 แท็บที่แถบด้านบน
และลิงก์ **ออกจากระบบ** ที่มุมขวา บนมือถือตารางรายเดือนเลื่อนซ้าย-ขวาได้เหมือนแอปเดิม

| แท็บ | ทำอะไรได้ |
| --- | --- |
| ตารางรายเดือน | ยอดทุกบัญชีเดือนละคอลัมน์ — พิมพ์ยอดแล้วกด Enter/Tab (หรือ ↓) เพื่อบันทึก, คลิกขวาที่ช่องเพื่อใส่หมายเหตุ, เพิ่ม/ลบเดือน, ยกยอด (↻), ปุ่ม **จัดสรรเงินเดือน** ใต้ตารางเปิดหน้าต่างจัดสรร: กรอกยอดจากแอปธนาคาร → รายการโอน (A-2 = 36,600 − ยอด A-2 · A-3 = 24,000 − ยอด A-3 · A-1 = 27,000 · **LH = ที่เหลือทั้งหมด**) → ตรวจยอดที่ระบบเติมให้แล้วบันทึก |
| แดชบอร์ด | ยอดรวม/รายกลุ่ม/รายบัญชี, เปลี่ยนแปลงเทียบเดือนก่อน, ยอด LH เทียบช่วงเงินสำรอง 200,000–300,000 (ข้อมูลเท่านั้น), สรุปการจัดสรร, แนวโน้ม |
| จัดการบัญชี | กลุ่ม, บัญชี (เปลี่ยนชื่อ, เรียงลำดับ, ย้ายกลุ่ม, ปิดใช้งาน) และบทบาท SAL/A-1/A-2/A-3/LH |
| สำรอง / ส่งออก | ดาวน์โหลด CSV (ตารางรายเดือน, ยอดทั้งหมด) และไฟล์สำรอง JSON, กู้คืนจากไฟล์ JSON (ดาวน์โหลดข้อมูลปัจจุบันให้ก่อนกู้คืนเสมอ) |

หลักสำคัญ: ช่องว่าง = ยังไม่บันทึก (ไม่นับเป็น 0), เงินเก็บเป็นสตางค์ (จำนวนเต็ม), แก้ยอดย้อนหลังแล้วยอดอัตโนมัติของเดือนถัดไปคำนวณใหม่ต่อเนื่อง (เตือนก่อนบันทึกทุกครั้ง)

---

## ติดตั้งครั้งแรก (ฟรีทั้งหมด)

ต้องมี: บัญชี GitHub ที่เก็บโค้ดนี้ และบัญชี Google ของทั้งสองคน — ไม่ต้องใช้บัตรเครดิต

### 1. สร้างโปรเจกต์ Supabase (แยกจาก dog_life)

1. เปิด https://supabase.com → **New project** (แพ็กเกจ **Free** ใช้ได้ 2 โปรเจกต์ที่เปิดอยู่พร้อมกัน)
   - Name: เช่น `family-finance` — **สร้างโปรเจกต์ใหม่ ไม่ใช้ร่วมกับ dog_life** ข้อมูลการเงินจะได้แยกกัน มีรายชื่อผู้ใช้และ key ของตัวเอง
   - Database Password: กด Generate แล้ว **จดเก็บไว้**
   - Region: **Southeast Asia (Singapore)**
2. **Create new project** แล้วรอ 1–2 นาที

### 2. สร้างตารางข้อมูล

1. เมนูซ้าย **SQL Editor** → **New query**
2. คัดลอกเนื้อหาทั้งหมดจาก [`supabase/schema.sql`](supabase/schema.sql) มาวาง แล้วกด **Run**
3. เพิ่มอีเมล Google ของทั้งสองคน (**ต้องทำ** ไม่อย่างนั้นจะเข้าดูข้อมูลไม่ได้):

   ```sql
   insert into public.allowed_emails (email) values ('คนที่1@gmail.com'), ('คนที่2@gmail.com');
   ```

> โปรเจกต์ใหม่ใช้ `schema.sql` ไฟล์เดียวพอ — ไฟล์ใน `supabase/updates/` (ถ้ามี) มีไว้อัปเดตฐานข้อมูลที่ใช้งานอยู่แล้วเท่านั้น (ดู [อัปเดตฐานข้อมูลที่ใช้งานอยู่](#อัปเดตฐานข้อมูลที่ใช้งานอยู่))

### 3. ล็อกอินด้วย Google

1. ไปที่ https://console.cloud.google.com → สร้างโปรเจกต์ → **APIs & Services → OAuth consent screen**
   (User type: External, เพิ่มอีเมลทั้งสองคนเป็น **Test users**)
2. **Credentials → Create credentials → OAuth client ID** → Web application
   - Authorized redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`
     (คัดลอกได้จาก Supabase → Authentication → Sign In / Providers → Google)
3. นำ Client ID / Client Secret ไปใส่ใน Supabase → **Authentication → Sign In / Providers → Google** → Enable
4. **Authentication → Sign In / Providers → Email** ปิด *Allow new users to sign up* (แอปไม่มีฟอร์มอีเมล/รหัสผ่าน)

> ถึงจะมีคนอื่นล็อกอินด้วย Google ได้ ระบบก็จะไม่ให้เห็นข้อมูลใดๆ ถ้าอีเมลไม่อยู่ใน `allowed_emails` (แอปแสดงหน้า "บัญชีนี้ไม่ได้รับอนุญาตให้เข้าถึงข้อมูล")

### 4. Deploy ขึ้น Vercel

1. Supabase → ⚙ **Project Settings → API** คัดลอก
   - `Project URL` → `VITE_SUPABASE_URL`
   - `anon public` key → `VITE_SUPABASE_ANON_KEY`

   anon key เปิดเผยในหน้าเว็บได้ ข้อมูลถูกป้องกันด้วย Row Level Security — **ห้าม** ใช้ `service_role` key ที่ไหนเลย
2. https://vercel.com → **Add New… → Project** → เลือก repo นี้ → Framework Preset: **Vite**
3. **Environment Variables** ใส่ `VITE_SUPABASE_URL` และ `VITE_SUPABASE_ANON_KEY` → **Deploy** ได้ลิงก์ เช่น `https://family-finance.vercel.app`
4. กลับไปที่ Supabase → **Authentication → URL Configuration**
   - **Site URL**: ลิงก์ Vercel
   - **Redirect URLs**: เพิ่มลิงก์เดียวกัน

หลังจากนี้ทุกครั้งที่ push ขึ้น branch `main` Vercel จะอัปเดตเว็บให้เอง

### 5. เพิ่มไปที่หน้าจอหลักของมือถือ

เปิดลิงก์ใน Chrome หรือ Samsung Internet → ล็อกอิน → เมนู ⋮ → **เพิ่มไปที่หน้าจอหลัก / Add to Home screen** (iPhone: Safari → แชร์ → Add to Home Screen)

### 6. Backup

- **ไฟล์ JSON**: ในแอป แท็บ **สำรอง / ส่งออก → ดาวน์โหลดไฟล์สำรอง (JSON)** (ใช้กู้คืน)
- **Google Sheet อัปเดตทุกวัน**: ทำตาม [docs/backup.md](docs/backup.md)

---

## ย้ายข้อมูลจากแอปเดิม

ทำครั้งเดียว หลังติดตั้งขั้นที่ 1–4 เสร็จ มี 2 วิธี ผลเหมือนกัน (ข้อมูลในฐานข้อมูลใหม่ถูกแทนที่ทั้งหมดในครั้งเดียว)
`audit_log` และตาราง `legacy_v2_*` ไม่ถูกย้าย ยังอยู่ในไฟล์ `.sqlite` และ JSON ที่เก็บไว้

### ก. กู้คืนผ่านแอป (แนะนำ)

ไฟล์ทำงานทั้งหมดของการย้ายข้อมูลให้เก็บในโฟลเดอร์ `data/migration/` (ทั้ง `data/` อยู่ใน `.gitignore` จะไม่ถูก commit)

```bash
mkdir -p data/migration
```

1. รันแอปเดิมครั้งสุดท้าย `python3 server.py` (แอป Python ถูกลบออกจาก repo แล้ว ดึงกลับได้จาก git history ก่อน commit ที่ลบ) แล้วดาวน์โหลด http://127.0.0.1:8765/api/export/backup.json บันทึกเป็น `data/migration/old.json`
2. เก็บสำเนาไฟล์นั้นกับ `data/finance.sqlite` ไว้นอก repo ด้วย เช่น Google Drive — **ห้าม commit** (เป็นข้อมูลการเงินจริง)
3. ในแอปใหม่ไปที่แท็บ **สำรอง / ส่งออก → กู้คืนจากไฟล์สำรอง (JSON)** เลือก `old.json` แล้วกด **ตกลง** (เบราว์เซอร์จะดาวน์โหลดข้อมูลปัจจุบันเก็บไว้ก่อน)
4. ดาวน์โหลดไฟล์สำรองใหม่จากหน้าเดียวกัน บันทึกเป็น `data/migration/new.json` แล้วเทียบ:

   ```bash
   npx tsx scripts/compare-backups.ts data/migration/old.json data/migration/new.json
   ```

   ต้องขึ้น `ตรงกันทั้งหมด` — ถ้าไม่ตรง สคริปต์จะแสดงรายการที่ต่าง (บัญชี, ยอด/ที่มา/หมายเหตุ, การจัดสรร, ยอดรวมและส่วนต่างรายเดือน) และจบด้วย exit code 1

### ข. ใช้สคริปต์ (psql)

ใช้เมื่อกู้คืนผ่านแอปไม่ได้ หรืออยากตรวจจากฐานข้อมูลโดยตรง ต้องมี `psql` (เช่น `brew install libpq`)

1. ทำข้อ 1–2 ของวิธี ก. ให้ได้ `data/migration/old.json`
2. เก็บ connection string ของฐานข้อมูลไว้ในไฟล์ `db_connect.txt` ที่ root ของ repo (ไฟล์นี้อยู่ใน `.gitignore` — **ห้าม commit และห้ามแปะในที่สาธารณะ** เพราะมีรหัสผ่านฐานข้อมูล)
   - Supabase → **Connect** → *Session pooler* → URI รูปแบบ
     `postgresql://postgres.<project-ref>:<รหัสผ่าน>@<host>:5432/postgres`
3. สร้างสคริปต์ย้ายข้อมูล (ตรวจไฟล์ด้วยกฎเดียวกับการกู้คืนในแอป แล้วรันในชื่ออีเมลที่อยู่ใน `allowed_emails`):

   ```bash
   npx tsx scripts/migrate.ts data/migration/old.json คนที่1@gmail.com > data/migration/migrate.sql
   psql "$(cat db_connect.txt)" -X -v ON_ERROR_STOP=1 -f data/migration/migrate.sql
   ```

   `migrate.sql` เป็น transaction เดียว (`begin … replace_all … commit`) ถ้าพังกลางทางจะไม่มีอะไรเปลี่ยน
   ไฟล์นี้มีข้อมูลจริงทั้งหมด — ลบทิ้งหลังใช้ อย่า commit
4. ดึงข้อมูลจากฐานข้อมูลออกมาเป็นไฟล์สำรอง (อ่านอย่างเดียว; `-X` กันไม่ให้ `.psqlrc` แทรกข้อความลงไฟล์) แล้วเทียบ:

   ```bash
   psql "$(cat db_connect.txt)" -X -At -f scripts/db-export.sql > data/migration/db.json
   npx tsx scripts/compare-backups.ts data/migration/old.json data/migration/db.json
   ```

   ต้องขึ้น `ตรงกันทั้งหมด`
5. เปิดแอปบนมือถือ ดูหน้าแดชบอร์ดว่ายอดรวมตรงกับแอปเดิม แล้วลบ `data/migration/migrate.sql` และ `data/migration/db.json`

---

## Supabase หยุดโปรเจกต์ชั่วคราว (pause)

Supabase แพ็กเกจฟรีจะหยุดโปรเจกต์ถ้าไม่มีการใช้งานประมาณ 1 สัปดาห์ — แอปจะโหลดข้อมูลไม่ได้ (ข้อมูลไม่หาย)

- Google Sheet backup รายวัน ([docs/backup.md](docs/backup.md)) เรียกฐานข้อมูลทุกวัน จึงช่วยกันไม่ให้ถูกหยุด
- ถ้าถูกหยุดแล้ว: เข้า https://supabase.com/dashboard → เลือกโปรเจกต์ → **Restore project** (รอสักครู่จนสถานะเป็น Healthy) แล้วเปิดแอปใหม่

---

## อัปเดตฐานข้อมูลที่ใช้งานอยู่

เมื่อโค้ดเปลี่ยนโครงสร้างฐานข้อมูล ให้เพิ่มไฟล์ใน `supabase/updates/` ชื่อ `YYYY-MM-DD_<เรื่อง>.sql` ที่รันซ้ำได้ไม่เสียหาย
(`create or replace`, `if not exists`) และแก้ `supabase/schema.sql` ให้เป็นสถานะล่าสุดด้วย
รันไฟล์ใหม่ใน **SQL Editor** ของโปรเจกต์ที่ใช้งานอยู่ **ก่อน** push โค้ดขึ้น `main` เรียงตามวันที่ในชื่อไฟล์
(โปรเจกต์ที่สร้างใหม่จาก `schema.sql` ไม่ต้องรันไฟล์เหล่านี้ — ตอนนี้ยังไม่มีไฟล์อัปเดต)

| ไฟล์ | ทำอะไร |
|---|---|
| `2026-11-30_grants.sql` | ให้สิทธิ์ตารางแก่ `authenticated` อย่างชัดเจน (Supabase ที่โฮสต์ไม่ให้อัตโนมัติ) — ต้องรันถ้าฐานข้อมูลสร้างจาก `schema.sql` รุ่นเก่า |

---

## รันบนเครื่อง (local)

ต้องมี [Node.js](https://nodejs.org) 18 ขึ้นไป และ [Docker Desktop](https://www.docker.com/products/docker-desktop/) สำหรับ Supabase บนเครื่อง

```bash
npm install
npx supabase start          # API ที่พอร์ต 56321, ฐานข้อมูล 56322, Studio 56323 (ไม่ชนกับ dog_life 55321–55329)
docker exec -i supabase_db_family_financial_dashboard psql -U postgres < supabase/schema.sql
```

- `npx supabase start` แสดง `API URL` และ `anon key` → ใส่ใน `.env.local` (คัดลอกจาก `.env.example`)
- เปิด Studio ที่ http://127.0.0.1:56323 → **Authentication → Add user** สร้างบัญชีทดสอบ (เช่น `test@example.com`) แล้วเพิ่มอีเมลนั้นใน `allowed_emails`
- ตั้ง `VITE_DEV_LOGIN_EMAIL` / `VITE_DEV_LOGIN_PASSWORD` ใน `.env.local` เพื่อล็อกอินอัตโนมัติตอน `npm run dev` (ใช้บนเครื่องเท่านั้น เว็บจริงล็อกอินด้วย Google อย่างเดียว)
- ปิดด้วย `npx supabase stop` (ข้อมูลยังอยู่)

| คำสั่ง | ใช้ทำอะไร |
| --- | --- |
| `npm run dev` | เปิด dev server ที่ http://localhost:5173 (`npm run dev -- --host` เพื่อเปิดจากมือถือใน Wi‑Fi เดียวกัน) |
| `npm test` | unit tests (Vitest, เขตเวลา Asia/Bangkok) |
| `npm run test:db` | ทดสอบฐานข้อมูล (RLS, `apply_changes`, `replace_all`, `sheet_export`) กับ Supabase บนเครื่อง |
| `npm run build` | ตรวจ type และ build ไปที่ `dist/` |
| `npx tsx scripts/compare-backups.ts a.json b.json` | เทียบไฟล์สำรอง 2 ไฟล์ (เวอร์ชัน 1–4) |

## โครงสร้าง

```
src/core/          การคำนวณและตรวจข้อมูลทั้งหมด (pure TypeScript มี unit test) — ยอด, จัดสรร, สรุป, CSV/JSON
src/api/           โหลดข้อมูลและเรียก RPC (apply_changes, replace_all) — 1 การกระทำ = 1 transaction
src/legacy/        หน้าจอเดิม (app.js, style.css, markup จากแอป Python เดิม) + api.ts ที่แปลง api() เดิมไปเรียก core/Supabase
src/shell.ts       หน้าเข้าสู่ระบบ, ตรวจสิทธิ์ (allowed_emails), เริ่มหน้าจอเดิม
supabase/schema.sql  ตาราง, RLS, ฟังก์ชัน (ทั้งหมดในไฟล์เดียว)
scripts/           Google Sheet backup, ย้ายข้อมูลและเทียบไฟล์สำรอง
```
