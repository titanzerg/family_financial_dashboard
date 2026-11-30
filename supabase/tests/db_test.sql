-- Database tests for supabase/schema.sql. Run with `npm run test:db` against the local stack.
-- Everything runs in one transaction that is rolled back, so the local data is left untouched.
-- Each check is a DO block that raises on failure; psql runs with ON_ERROR_STOP=1.
\set ON_ERROR_STOP 1
begin;

-- ── Setup (as postgres) ─────────────────────────────────────────────────────
insert into public.allowed_emails (email) values ('Member@Test.local');
insert into public.backup_tokens (token_hash, label)
  values (encode(extensions.digest('test-token', 'sha256'), 'hex'), 'db test');

-- Grants must be explicit (hosted Supabase does not auto-grant table privileges).
do $$
declare t text; p text;
begin
  foreach t in array array['account_groups','accounts','periods','balances','allocations'] loop
    foreach p in array array['SELECT','INSERT','UPDATE','DELETE'] loop
      if not has_table_privilege('authenticated', 'public.' || t, p) then
        raise exception 'authenticated lacks % on public.%', p, t;
      end if;
    end loop;
  end loop;
  if not has_table_privilege('authenticated', 'public.allowed_emails', 'SELECT') then
    raise exception 'authenticated lacks SELECT on allowed_emails';
  end if;
  foreach p in array array['INSERT','UPDATE','DELETE'] loop
    if has_table_privilege('authenticated', 'public.allowed_emails', p) then
      raise exception 'authenticated must not have % on allowed_emails', p;
    end if;
  end loop;
  if not has_schema_privilege('authenticated', 'public', 'USAGE') then
    raise exception 'authenticated lacks USAGE on schema public';
  end if;
  foreach p in array array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
    if has_table_privilege('authenticated', 'public.backup_tokens', p)
       or has_table_privilege('anon', 'public.backup_tokens', p) then
      raise exception 'anon/authenticated must have no % on backup_tokens', p;
    end if;
  end loop;
end $$;

-- RLS is on for every table in public.
do $$
declare t text;
begin
  if (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')) <> 7 then
    raise exception 'expected 7 tables in public';
  end if;
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity loop
    raise exception 'RLS is off on public.%', t;
  end loop;
end $$;

-- A table, sequence or function created later (e.g. by a supabase/updates/*.sql file) gets no anon
-- privileges by default. Created inside this transaction, so it is rolled back with everything else.
create table public.zz_later (id serial primary key, secret text);
create function public.zz_later_fn() returns int language sql as 'select 1';
do $$
begin
  if has_table_privilege('anon', 'public.zz_later', 'select')
     or has_table_privilege('anon', 'public.zz_later', 'insert') then
    raise exception 'anon has privileges on a table created after the schema';
  end if;
  if has_sequence_privilege('anon', 'public.zz_later_id_seq', 'usage') then
    raise exception 'anon has privileges on a sequence created after the schema';
  end if;
  -- (PUBLIC keeps PostgreSQL's built-in execute; schema.sql revokes it per function)
  if exists (select from pg_proc p, aclexplode(p.proacl) x
             where p.oid = 'public.zz_later_fn()'::regprocedure and x.grantee = 'anon'::regrole) then
    raise exception 'anon got execute on a function created after the schema';
  end if;
end $$;
drop function public.zz_later_fn();
drop table public.zz_later;

-- The 4 default groups are seeded.
do $$
begin
  if (select string_agg(code, ',' order by sort_order) from public.account_groups) <> 'A,B,C,D' then
    raise exception 'default groups not seeded';
  end if;
end $$;

-- ── Member ──────────────────────────────────────────────────────────────────
set local role authenticated;
set local request.jwt.claims = '{"email":"member@test.local","role":"authenticated"}';

-- The access gate sees at least one allowed_emails row.
do $$
begin
  if (select count(*) from public.allowed_emails) < 1 then
    raise exception 'member cannot read allowed_emails';
  end if;
end $$;

-- apply_changes: upsert a period, accounts and a balance.
do $$
begin
  perform public.apply_changes($j${
    "upsert_groups": [], "delete_periods": [], "delete_balances": [],
    "upsert_allocations": [], "delete_allocations": [],
    "upsert_periods": [{"period": "2026-01", "created_at": "2026-01-01T09:00:00.000Z"}],
    "upsert_accounts": [
      {"id": "acc_t1", "name": "บัญชี A", "group_code": "A", "sort_order": 1, "note": null, "is_active": true,
       "role": "A2", "created_at": "2026-01-01T09:00:00.000Z", "updated_at": "2026-01-01T09:00:00.000Z"},
      {"id": "acc_t2", "name": "บัญชี B", "group_code": "A", "sort_order": 2, "note": "n", "is_active": true,
       "role": null, "created_at": "2026-01-01T09:00:00.000Z", "updated_at": "2026-01-01T09:00:00.000Z"}
    ],
    "upsert_balances": [
      {"account_id": "acc_t1", "period": "2026-01", "amount_satang": 1000000000000000, "source": "manual",
       "note": "x", "updated_at": "2026-01-02T09:00:00.000+07:00"}
    ]
  }$j$::jsonb);
  if not exists (select 1 from public.periods where period = '2026-01') then
    raise exception 'period not inserted';
  end if;
  if (select count(*) from public.accounts where id in ('acc_t1', 'acc_t2')) <> 2 then
    raise exception 'accounts not inserted';
  end if;
  if not exists (select 1 from public.balances where account_id = 'acc_t1' and period = '2026-01'
                 and amount_satang = 1000000000000000 and source = 'manual' and note = 'x'
                 and updated_at = '2026-01-02T02:00:00Z'::timestamptz) then
    raise exception 'balance not inserted as given';
  end if;
end $$;

-- Upsert updates an existing row; amounts beyond 10^15 satang are rejected.
do $$
begin
  begin
    perform public.apply_changes($j${"upsert_balances": [
      {"account_id": "acc_t1", "period": "2026-01", "amount_satang": 1000000000000001, "source": "manual",
       "note": null, "updated_at": "2026-01-03T09:00:00.000Z"}]}$j$::jsonb);
    raise exception 'expected amount check to fail';
  exception when check_violation then null;
  end;
  perform public.apply_changes($j${"upsert_balances": [
    {"account_id": "acc_t1", "period": "2026-01", "amount_satang": -250, "source": "carried",
     "note": null, "updated_at": "2026-01-03T09:00:00.000Z"}]}$j$::jsonb);
  if (select amount_satang from public.balances where account_id = 'acc_t1' and period = '2026-01') <> -250 then
    raise exception 'balance not updated';
  end if;
end $$;

-- Role move in one call: acc_t1 holds A2; the payload gives A2 to acc_t2 and null to acc_t1.
do $$
begin
  perform public.apply_changes(jsonb_build_object('upsert_accounts', (
    select jsonb_agg(to_jsonb(a) || jsonb_build_object('role', case a.id when 'acc_t2' then 'A2' end) order by a.id desc)
    from public.accounts a where a.id in ('acc_t1', 'acc_t2'))));
  if (select role from public.accounts where id = 'acc_t2') is distinct from 'A2'
     or (select role from public.accounts where id = 'acc_t1') is not null then
    raise exception 'role move failed';
  end if;
end $$;

-- Deleting a period that has a balance raises the Thai message, and nothing from that call persists.
do $$
begin
  begin
    perform public.apply_changes($j${
      "upsert_periods": [{"period": "2026-02", "created_at": "2026-02-01T09:00:00.000Z"}],
      "upsert_balances": [{"account_id": "acc_t2", "period": "2026-02", "amount_satang": 5000, "source": "manual",
                           "note": null, "updated_at": "2026-02-01T09:00:00.000Z"}],
      "delete_periods": ["2026-01"]
    }$j$::jsonb);
    raise exception 'expected period deletion to fail';
  exception when raise_exception then
    if sqlerrm <> 'ลบเดือน 2026-01 ไม่ได้ เพราะมียอดบันทึกอยู่ 1 รายการ (ลบได้เฉพาะเดือนที่ว่าง)' then
      raise exception 'wrong message: %', sqlerrm;
    end if;
  end;
  if exists (select 1 from public.balances where period = '2026-02')
     or exists (select 1 from public.periods where period = '2026-02') then
    raise exception 'apply_changes is not atomic: rows from the failed call persisted';
  end if;
  if not exists (select 1 from public.periods where period = '2026-01') then
    raise exception 'period was deleted';
  end if;
end $$;

-- Deleting a period that has an allocation (and no balances) raises the second Thai message.
do $$
begin
  perform public.apply_changes($j${
    "upsert_periods": [{"period": "2026-03", "created_at": "2026-03-01T09:00:00.000Z"}],
    "upsert_allocations": [{"period": "2026-03", "inputs": {"salary": "1", "a2": "", "a3": "", "keep": "0"},
      "calc": {"transfers": {"A1": 1, "A2": null, "A3": null, "LH": 0}}, "confirmed_at": "2026-03-01T09:00:00.000Z",
      "updated_at": "2026-03-01T09:00:00.000Z"}]
  }$j$::jsonb);
  begin
    perform public.apply_changes('{"delete_periods": ["2026-03"]}'::jsonb);
    raise exception 'expected period deletion to fail';
  exception when raise_exception then
    if sqlerrm <> 'ลบเดือน 2026-03 ไม่ได้ เพราะมีการจัดสรรเงินเดือนของเดือนนี้แล้ว' then
      raise exception 'wrong message: %', sqlerrm;
    end if;
  end;
  -- Deleting the allocation and the period in one call works (allocations are deleted first).
  perform public.apply_changes('{"delete_allocations": ["2026-03"], "delete_periods": ["2026-03"]}'::jsonb);
  if exists (select 1 from public.periods where period = '2026-03') then
    raise exception 'empty period not deleted';
  end if;
  -- Deleting the balance and the period in one call works too.
  perform public.apply_changes('{"upsert_periods": [{"period": "2026-04", "created_at": "2026-04-01T09:00:00Z"}],
    "upsert_balances": [{"account_id": "acc_t2", "period": "2026-04", "amount_satang": 1, "source": "manual",
                         "note": null, "updated_at": "2026-04-01T09:00:00Z"}]}'::jsonb);
  perform public.apply_changes('{"delete_balances": [{"account_id": "acc_t2", "period": "2026-04"}],
    "delete_periods": ["2026-04"]}'::jsonb);
  if exists (select 1 from public.periods where period = '2026-04') then
    raise exception 'period with deleted balance not deleted';
  end if;
end $$;

-- An active account in an inactive group raises.
do $$
begin
  begin
    perform public.apply_changes(jsonb_build_object('upsert_groups', (
      select jsonb_agg(to_jsonb(g) || '{"is_active": false}') from public.account_groups g where g.code = 'A')));
    raise exception 'expected inactive group to fail';
  exception when raise_exception then
    if sqlerrm <> 'กลุ่มนี้ปิดใช้งานอยู่ — เปิดใช้งานกลุ่มก่อน' then
      raise exception 'wrong message: %', sqlerrm;
    end if;
  end;
  if not (select is_active from public.account_groups where code = 'A') then
    raise exception 'group was deactivated';
  end if;
end $$;

-- replace_all followed by a select returns exactly the given rows.
do $$
declare
  v_state jsonb := $j${
    "groups": [{"code": "X", "name_th": "กลุ่ม X", "name_en": "Group X", "sort_order": 1, "description": null, "is_active": true}],
    "accounts": [
      {"id": "acc_x1", "name": "เงินเดือน", "group_code": "X", "sort_order": 1, "note": null, "is_active": true,
       "role": "SAL", "created_at": "2025-12-01T09:00:00.000Z", "updated_at": "2025-12-01T09:00:00.000Z"},
      {"id": "acc_x2", "name": "ออม", "group_code": "X", "sort_order": 2, "note": null, "is_active": false,
       "role": null, "created_at": "2025-12-01T09:00:00.000Z", "updated_at": "2025-12-01T09:00:00.000Z"}
    ],
    "periods": [{"period": "2026-01", "created_at": "2026-01-01T09:00:00.000Z"},
                {"period": "2026-02", "created_at": "2026-02-01T09:00:00.000Z"},
                {"period": "2026-03", "created_at": "2026-03-01T09:00:00.000Z"}],
    "balances": [
      {"account_id": "acc_x1", "period": "2026-01", "amount_satang": 100000, "source": "manual", "note": null, "updated_at": "2026-01-05T09:00:00.000Z"},
      {"account_id": "acc_x1", "period": "2026-03", "amount_satang": 120000, "source": "allocated", "note": "โน้ต", "updated_at": "2026-03-05T09:00:00.000Z"},
      {"account_id": "acc_x2", "period": "2026-03", "amount_satang": 30050, "source": "carried", "note": null, "updated_at": "2026-03-05T09:00:00.000Z"}
    ],
    "allocations": [{"period": "2026-03", "inputs": {"salary": "1,000", "a2": "", "a3": "", "keep": "0"},
      "calc": {"inputs_satang": {"salary": 100000, "a2": null, "a3": null, "keep": 0},
               "transfers": {"A1": 2700000, "A2": 3660000, "A3": null, "LH": -6260000}},
      "confirmed_at": "2026-03-05T09:00:00.000Z", "updated_at": "2026-03-05T09:00:00.000Z"}]
  }$j$;
begin
  perform public.replace_all(v_state);
  if (select jsonb_agg(to_jsonb(g)) from public.account_groups g) <> v_state->'groups' then
    raise exception 'groups differ: %', (select jsonb_agg(to_jsonb(g)) from public.account_groups g);
  end if;
  if (select jsonb_agg(to_jsonb(a) - 'created_at' - 'updated_at' order by id) from public.accounts a)
     <> (select jsonb_agg(e - 'created_at' - 'updated_at') from jsonb_array_elements(v_state->'accounts') e) then
    raise exception 'accounts differ';
  end if;
  if (select count(*) from public.accounts where created_at <> '2025-12-01T09:00:00Z'::timestamptz) <> 0 then
    raise exception 'account timestamps differ';
  end if;
  if (select string_agg(period, ',' order by period) from public.periods) <> '2026-01,2026-02,2026-03' then
    raise exception 'periods differ';
  end if;
  if (select jsonb_agg(to_jsonb(b) - 'updated_at' order by period, account_id) from public.balances b)
     <> (select jsonb_agg(e - 'updated_at') from jsonb_array_elements(v_state->'balances') e) then
    raise exception 'balances differ';
  end if;
  if (select jsonb_agg(jsonb_build_object('period', period, 'inputs', inputs, 'calc', calc)) from public.allocations)
     <> (select jsonb_agg(e - 'confirmed_at' - 'updated_at') from jsonb_array_elements(v_state->'allocations') e) then
    raise exception 'allocations differ';
  end if;
end $$;

-- ── Signed in, but not on the allowlist ─────────────────────────────────────
set local request.jwt.claims = '{"email":"stranger@test.local","role":"authenticated"}';

do $$
declare t text; n bigint;
begin
  foreach t in array array['account_groups', 'accounts', 'periods', 'balances', 'allocations', 'allowed_emails'] loop
    execute format('select count(*) from public.%I', t) into n;
    if n <> 0 then raise exception 'non-member sees % rows in %', n, t; end if;
  end loop;
  begin
    perform public.apply_changes('{"upsert_periods": [{"period": "2026-09", "created_at": "2026-09-01T00:00:00Z"}]}'::jsonb);
    raise exception 'expected 42501 from apply_changes';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.replace_all('{"groups": [], "accounts": [], "periods": [], "balances": [], "allocations": []}'::jsonb);
    raise exception 'expected 42501 from replace_all';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.periods (period, created_at) values ('2026-09', now());
    raise exception 'expected RLS to block insert';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ── anon ────────────────────────────────────────────────────────────────────
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';

do $$
declare t text;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'p') loop
    begin
      execute format('select count(*) from public.%I', t);
      raise exception 'anon can select public.%', t;
    exception when insufficient_privilege then null;
    end;
  end loop;
  begin
    perform public.apply_changes('{}'::jsonb);
    raise exception 'anon can call apply_changes';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.replace_all('{}'::jsonb);
    raise exception 'anon can call replace_all';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.sheet_export('wrong');
    raise exception 'sheet_export accepted a wrong token';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.sheet_export(null);
    raise exception 'sheet_export accepted a null token';
  exception when insufficient_privilege then null;
  end;
end $$;

-- sheet_export with a valid token returns the 4 tabs, newest month first, amounts in baht.
do $$
declare
  v jsonb := public.sheet_export('test-token');
  s jsonb := v->'สรุปรายเดือน';
  b jsonb := v->'ยอดทั้งหมด';
  a jsonb := v->'บัญชี';
  al jsonb := v->'จัดสรรเงินเดือน';
begin
  if (select array_agg(k order by k) from jsonb_object_keys(v) k)
     <> (select array_agg(k order by k) from unnest(array['สรุปรายเดือน', 'ยอดทั้งหมด', 'บัญชี', 'จัดสรรเงินเดือน']) k) then
    raise exception 'wrong tab keys: %', (select array_agg(k) from jsonb_object_keys(v) k);
  end if;
  if s->0 <> '["เดือน", "รวมสินทรัพย์ (บาท)", "เปลี่ยนแปลง (บาท)", "จำนวนบัญชีที่กรอก"]'::jsonb then
    raise exception 'summary header: %', s->0;
  end if;
  -- 2026-03: 1200.00 + 300.50 = 1500.50, change vs 2026-01 (2026-02 has no data) = 500.50
  if s->1 <> '["2026-03", 1500.50, 500.50, 2]'::jsonb then raise exception 'summary 2026-03: %', s->1; end if;
  if s->2 <> '["2026-02", null, null, 0]'::jsonb then raise exception 'summary 2026-02: %', s->2; end if;
  if s->3 <> '["2026-01", 1000.00, null, 1]'::jsonb then raise exception 'summary 2026-01: %', s->3; end if;
  if jsonb_array_length(s) <> 4 then raise exception 'summary rows: %', s; end if;

  if b->0 <> '["เดือน", "กลุ่ม", "บัญชี", "ยอด (บาท)", "ที่มา", "หมายเหตุ"]'::jsonb then
    raise exception 'balances header: %', b->0;
  end if;
  if b->1 <> '["2026-03", "กลุ่ม X", "เงินเดือน", 1200.00, "จัดสรร", "โน้ต"]'::jsonb
     or b->2 <> '["2026-03", "กลุ่ม X", "ออม", 300.50, "ยกมา", null]'::jsonb
     or b->3 <> '["2026-01", "กลุ่ม X", "เงินเดือน", 1000.00, "กรอกเอง", null]'::jsonb
     or jsonb_array_length(b) <> 4 then
    raise exception 'balances rows: %', b;
  end if;

  if a <> '[["กลุ่ม", "บัญชี", "บทบาท", "สถานะ"],
            ["กลุ่ม X", "เงินเดือน", "เงินเดือน", "ใช้งาน"],
            ["กลุ่ม X", "ออม", null, "ปิดใช้งาน"]]'::jsonb then
    raise exception 'accounts tab: %', a;
  end if;

  if al->0 <> '["เดือน", "ยอดบัญชีเงินเดือน", "A-2 หลังจ่ายบัตร", "A-3 หลังจ่ายบัตร", "เงินที่ค้างไว้",
                "โอน A-2", "โอน A-3", "โอน A-1", "โอน LH", "ยืนยันเมื่อ"]'::jsonb then
    raise exception 'allocation header: %', al->0;
  end if;
  if al->1 <> '["2026-03", 1000.00, null, null, 0.00, 36600.00, null, 27000.00, -62600.00, "2026-03-05 16:00"]'::jsonb
     or jsonb_array_length(al) <> 2 then
    raise exception 'allocation rows: %', al;
  end if;
end $$;

rollback;
\echo 'db tests passed'
