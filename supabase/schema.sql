-- Family Finance Dashboard — Supabase schema (v4)
-- Paste this whole file into Supabase Dashboard → SQL Editor → Run.
-- Safe to run once on a fresh project.
begin;

create extension if not exists pgcrypto with schema extensions;

-- ─────────────────────────────────────────────────────────────
-- Access control: only emails listed here can read/write data
-- ─────────────────────────────────────────────────────────────
create table public.allowed_emails (
  email text primary key
);

create or replace function public.is_household_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.allowed_emails
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- ─────────────────────────────────────────────────────────────
-- Data (mirrors SQLite schema v3, without audit_log / legacy_v2_*)
-- ─────────────────────────────────────────────────────────────
create table public.account_groups (
  code text primary key,
  name_th text not null,
  name_en text not null,
  sort_order integer not null,
  description text,
  is_active boolean not null default true
);

create table public.accounts (
  id text primary key,
  name text not null,
  group_code text not null references public.account_groups (code),
  sort_order integer not null,
  note text,
  is_active boolean not null default true,
  role text check (role in ('SAL', 'A1', 'A2', 'A3', 'LH')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- an account holding a role cannot be deactivated
  check (role is null or is_active)
);
-- at most one account per role
create unique index accounts_role on public.accounts (role) where role is not null;
create index accounts_group_code on public.accounts (group_code);

create table public.periods (
  period text primary key check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  created_at timestamptz not null default now()
);

create table public.balances (
  account_id text not null references public.accounts (id),
  period text not null references public.periods (period) on delete restrict,
  amount_satang bigint not null check (amount_satang between -1000000000000000 and 1000000000000000),
  source text not null check (source in ('manual', 'carried', 'allocated')),
  note text,
  updated_at timestamptz not null default now(),
  primary key (account_id, period)
);
create index balances_period on public.balances (period);

create table public.allocations (
  period text primary key references public.periods (period) on delete restrict,
  inputs jsonb not null,
  calc jsonb not null,
  confirmed_at timestamptz not null,
  updated_at timestamptz not null default now()
);

-- Daily Google Sheet backup (see sheet_export below). Holds sha256 hex of each token, never the token.
create table public.backup_tokens (
  token_hash text primary key,
  label text,
  created_at timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────
-- apply_changes: one user action = one transaction.
-- p_changes is a ChangeSet (src/core/types.ts); the order mirrors applyChanges in src/core/draft.ts.
-- ─────────────────────────────────────────────────────────────
create or replace function public.apply_changes(p_changes jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_period text;
  v_n bigint;
begin
  if not public.is_household_member() then
    raise exception 'not a household member' using errcode = '42501';
  end if;

  -- 1. upsert groups
  insert into public.account_groups (code, name_th, name_en, sort_order, description, is_active)
  select code, name_th, name_en, sort_order, description, is_active
  from jsonb_populate_recordset(null::public.account_groups, coalesce(p_changes -> 'upsert_groups', '[]'))
  on conflict (code) do update set
    name_th = excluded.name_th, name_en = excluded.name_en, sort_order = excluded.sort_order,
    description = excluded.description, is_active = excluded.is_active;

  -- 2. upsert periods
  insert into public.periods (period, created_at)
  select period, created_at
  from jsonb_populate_recordset(null::public.periods, coalesce(p_changes -> 'upsert_periods', '[]'))
  on conflict (period) do update set created_at = excluded.created_at;

  -- 3. free roles that are moving, so the unique index allows a move within one call
  update public.accounts a set role = null
  from jsonb_populate_recordset(null::public.accounts, coalesce(p_changes -> 'upsert_accounts', '[]')) x
  where a.id = x.id and a.role is not null and a.role is distinct from x.role;

  -- 4. upsert accounts
  insert into public.accounts (id, name, group_code, sort_order, note, is_active, role, created_at, updated_at)
  select id, name, group_code, sort_order, note, is_active, role, created_at, updated_at
  from jsonb_populate_recordset(null::public.accounts, coalesce(p_changes -> 'upsert_accounts', '[]'))
  on conflict (id) do update set
    name = excluded.name, group_code = excluded.group_code, sort_order = excluded.sort_order,
    note = excluded.note, is_active = excluded.is_active, role = excluded.role,
    created_at = excluded.created_at, updated_at = excluded.updated_at;

  -- 5. delete balances
  delete from public.balances b
  using jsonb_to_recordset(coalesce(p_changes -> 'delete_balances', '[]')) as d (account_id text, period text)
  where b.account_id = d.account_id and b.period = d.period;

  -- 6. upsert balances
  insert into public.balances (account_id, period, amount_satang, source, note, updated_at)
  select account_id, period, amount_satang, source, note, updated_at
  from jsonb_populate_recordset(null::public.balances, coalesce(p_changes -> 'upsert_balances', '[]'))
  on conflict (account_id, period) do update set
    amount_satang = excluded.amount_satang, source = excluded.source,
    note = excluded.note, updated_at = excluded.updated_at;

  -- 7. delete allocations
  delete from public.allocations
  where period in (select jsonb_array_elements_text(coalesce(p_changes -> 'delete_allocations', '[]')));

  -- 8. upsert allocations
  insert into public.allocations (period, inputs, calc, confirmed_at, updated_at)
  select period, inputs, calc, confirmed_at, updated_at
  from jsonb_populate_recordset(null::public.allocations, coalesce(p_changes -> 'upsert_allocations', '[]'))
  on conflict (period) do update set
    inputs = excluded.inputs, calc = excluded.calc,
    confirmed_at = excluded.confirmed_at, updated_at = excluded.updated_at;

  -- 9. delete periods (only empty ones; messages from finance/core.py delete_period)
  for v_period in select jsonb_array_elements_text(coalesce(p_changes -> 'delete_periods', '[]')) loop
    select count(*) into v_n from public.balances where period = v_period;
    if v_n > 0 then
      raise exception 'ลบเดือน % ไม่ได้ เพราะมียอดบันทึกอยู่ % รายการ (ลบได้เฉพาะเดือนที่ว่าง)', v_period, v_n;
    end if;
    if exists (select 1 from public.allocations where period = v_period) then
      raise exception 'ลบเดือน % ไม่ได้ เพราะมีการจัดสรรเงินเดือนของเดือนนี้แล้ว', v_period;
    end if;
    delete from public.periods where period = v_period;
  end loop;

  -- 10. no active account may sit in an inactive group
  if exists (
    select 1 from public.accounts a join public.account_groups g on g.code = a.group_code
    where a.is_active and not g.is_active
  ) then
    raise exception 'กลุ่มนี้ปิดใช้งานอยู่ — เปิดใช้งานกลุ่มก่อน';
  end if;
end;
$$;

-- ─────────────────────────────────────────────────────────────
-- replace_all: restore a full FinanceState in one transaction.
-- ─────────────────────────────────────────────────────────────
create or replace function public.replace_all(p_state jsonb)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if not public.is_household_member() then
    raise exception 'not a household member' using errcode = '42501';
  end if;

  -- "where true": Supabase's safeupdate refuses a DELETE without a WHERE clause
  delete from public.balances where true;
  delete from public.allocations where true;
  delete from public.periods where true;
  delete from public.accounts where true;
  delete from public.account_groups where true;

  insert into public.account_groups (code, name_th, name_en, sort_order, description, is_active)
  select code, name_th, name_en, sort_order, description, is_active
  from jsonb_populate_recordset(null::public.account_groups, coalesce(p_state -> 'groups', '[]'));

  insert into public.accounts (id, name, group_code, sort_order, note, is_active, role, created_at, updated_at)
  select id, name, group_code, sort_order, note, is_active, role, created_at, updated_at
  from jsonb_populate_recordset(null::public.accounts, coalesce(p_state -> 'accounts', '[]'));

  insert into public.periods (period, created_at)
  select period, created_at
  from jsonb_populate_recordset(null::public.periods, coalesce(p_state -> 'periods', '[]'));

  insert into public.balances (account_id, period, amount_satang, source, note, updated_at)
  select account_id, period, amount_satang, source, note, updated_at
  from jsonb_populate_recordset(null::public.balances, coalesce(p_state -> 'balances', '[]'));

  insert into public.allocations (period, inputs, calc, confirmed_at, updated_at)
  select period, inputs, calc, confirmed_at, updated_at
  from jsonb_populate_recordset(null::public.allocations, coalesce(p_state -> 'allocations', '[]'));
end;
$$;

-- ─────────────────────────────────────────────────────────────
-- sheet_export: read-only export for the daily Google Sheet backup.
-- Called with the public anon key; returns data only for a token whose sha256 is in backup_tokens.
-- Each tab: first row = headers, then one row per record, newest month first; amounts in baht.
-- ─────────────────────────────────────────────────────────────
create or replace function public.sheet_export(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if p_token is null
     or not exists (select 1 from public.backup_tokens where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')) then
    raise exception 'invalid backup token' using errcode = '42501';
  end if;

  with
  month_totals as (
    select p.period,
           (select sum(b.amount_satang) from public.balances b where b.period = p.period) as total_satang,
           (select count(*) from public.balances b where b.period = p.period) as n
    from public.periods p
  ),
  summary as (
    select m.period, m.total_satang, m.n,
           -- change vs the latest earlier month that has data
           m.total_satang - (select m2.total_satang from month_totals m2
                             where m2.period < m.period and m2.n > 0
                             order by m2.period desc limit 1) as change_satang
    from month_totals m
  )
  select jsonb_build_object(
    'สรุปรายเดือน', jsonb_build_array(jsonb_build_array('เดือน', 'รวมสินทรัพย์ (บาท)', 'เปลี่ยนแปลง (บาท)', 'จำนวนบัญชีที่กรอก')) || coalesce((
      select jsonb_agg(jsonb_build_array(
        s.period,
        (s.total_satang::numeric / 100)::numeric(20, 2),
        (s.change_satang::numeric / 100)::numeric(20, 2),
        s.n
      ) order by s.period desc)
      from summary s), '[]'::jsonb),

    'ยอดทั้งหมด', jsonb_build_array(jsonb_build_array('เดือน', 'กลุ่ม', 'บัญชี', 'ยอด (บาท)', 'ที่มา', 'หมายเหตุ')) || coalesce((
      select jsonb_agg(jsonb_build_array(
        b.period, g.name_th, a.name,
        (b.amount_satang::numeric / 100)::numeric(18, 2),
        case b.source when 'manual' then 'กรอกเอง' when 'carried' then 'ยกมา' when 'allocated' then 'จัดสรร' end,
        b.note
      ) order by b.period desc, g.sort_order, g.code, a.sort_order, a.created_at, a.id)
      from public.balances b
      join public.accounts a on a.id = b.account_id
      join public.account_groups g on g.code = a.group_code), '[]'::jsonb),

    'บัญชี', jsonb_build_array(jsonb_build_array('กลุ่ม', 'บัญชี', 'บทบาท', 'สถานะ')) || coalesce((
      select jsonb_agg(jsonb_build_array(
        g.name_th, a.name,
        case a.role when 'SAL' then 'เงินเดือน' when 'A1' then 'A-1' when 'A2' then 'A-2'
                    when 'A3' then 'A-3' when 'LH' then 'LH' end,
        case when a.is_active then 'ใช้งาน' else 'ปิดใช้งาน' end
      ) order by g.sort_order, g.code, a.sort_order, a.created_at, a.id)
      from public.accounts a
      join public.account_groups g on g.code = a.group_code), '[]'::jsonb),

    'จัดสรรเงินเดือน', jsonb_build_array(jsonb_build_array(
        'เดือน', 'ยอดบัญชีเงินเดือน', 'A-2 หลังจ่ายบัตร', 'A-3 หลังจ่ายบัตร', 'เงินที่ค้างไว้',
        'โอน A-2', 'โอน A-3', 'โอน A-1', 'โอน LH', 'ยืนยันเมื่อ')) || coalesce((
      select jsonb_agg(jsonb_build_array(
        al.period,
        ((al.calc -> 'inputs_satang' ->> 'salary')::numeric / 100)::numeric(18, 2),
        ((al.calc -> 'inputs_satang' ->> 'a2')::numeric / 100)::numeric(18, 2),
        ((al.calc -> 'inputs_satang' ->> 'a3')::numeric / 100)::numeric(18, 2),
        ((al.calc -> 'inputs_satang' ->> 'keep')::numeric / 100)::numeric(18, 2),
        ((al.calc -> 'transfers' ->> 'A2')::numeric / 100)::numeric(18, 2),
        ((al.calc -> 'transfers' ->> 'A3')::numeric / 100)::numeric(18, 2),
        ((al.calc -> 'transfers' ->> 'A1')::numeric / 100)::numeric(18, 2),
        ((al.calc -> 'transfers' ->> 'LH')::numeric / 100)::numeric(18, 2),
        to_char(al.confirmed_at at time zone 'Asia/Bangkok', 'YYYY-MM-DD HH24:MI')
      ) order by al.period desc)
      from public.allocations al), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

-- ─────────────────────────────────────────────────────────────
-- Privileges: anon gets only sheet_export
-- ─────────────────────────────────────────────────────────────
revoke all on all functions in schema public from public, anon;
-- RLS policies call is_household_member(), so authenticated must be able to execute it
grant execute on function public.is_household_member() to authenticated;
grant execute on function public.apply_changes(jsonb) to authenticated;
grant execute on function public.replace_all(jsonb) to authenticated;
grant execute on function public.sheet_export(text) to anon, authenticated;
-- RLS already returns nothing to anon; also take away the table privileges Supabase grants by default
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
-- Newer hosted Supabase projects do NOT auto-grant table privileges to anon/authenticated, so grant
-- them explicitly (RLS still decides which rows a signed-in user sees). Start from a clean slate so a
-- local stack (which does grant by default) ends up identical to a hosted project.
-- No table uses a serial/identity column, so there are no sequences to grant.
revoke all on all tables in schema public from authenticated;
revoke all on all sequences in schema public from authenticated;
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.account_groups, public.accounts, public.periods,
  public.balances, public.allocations to authenticated;
grant select on public.allowed_emails to authenticated;
-- backup_tokens: nothing for anon/authenticated; only the security-definer sheet_export reads it.
-- Objects created later (by postgres, e.g. a supabase/updates/*.sql file) start with no anon
-- privileges either; Supabase's own defaults would grant anon everything. authenticated is granted
-- explicitly above (a new table in an updates file needs its own grant to authenticated).
-- Every new table in a supabase/updates/*.sql file MUST also `enable row level security`
-- and get a household-member policy like the ones below. Every new function MUST also
-- `revoke execute ... from public` (PostgreSQL's built-in PUBLIC execute cannot be removed per schema).
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke all on functions from anon;

-- ─────────────────────────────────────────────────────────────
-- Row Level Security
-- ─────────────────────────────────────────────────────────────
alter table public.allowed_emails enable row level security;
alter table public.account_groups enable row level security;
alter table public.accounts enable row level security;
alter table public.periods enable row level security;
alter table public.balances enable row level security;
alter table public.allocations enable row level security;
-- backup_tokens: RLS on with no policies, so the API can neither read nor write it
alter table public.backup_tokens enable row level security;

-- allowed_emails: members can read (used by the access gate); nobody writes from the app
create policy allowed_emails_read on public.allowed_emails
  for select to authenticated using (public.is_household_member());

-- everything else: full access for household members
do $$
declare tbl text;
begin
  foreach tbl in array array['account_groups', 'accounts', 'periods', 'balances', 'allocations']
  loop
    execute format(
      'create policy %I on public.%I for all to authenticated using (public.is_household_member()) with check (public.is_household_member())',
      tbl || '_member_all', tbl
    );
  end loop;
end;
$$;

-- ─────────────────────────────────────────────────────────────
-- Seed data: default groups (finance/core.py DEFAULT_GROUPS). The migration restore replaces them.
-- ─────────────────────────────────────────────────────────────
insert into public.account_groups (code, name_th, name_en, sort_order, description) values
  ('A', 'บัญชีบริหารค่าใช้จ่ายและเงินกันไว้', 'Expense-management & earmarked', 1,
   'เงินกันไว้สำหรับค่าใช้จ่ายตามแผน และบัญชีใช้จ่ายรายเดือน — ไม่ใช่เงินเหลือใช้'),
  ('B', 'เงินฝากและเงินออม', 'Bank deposits & savings', 2,
   'บัญชีเงินฝาก/ออมทรัพย์ที่ไม่ได้ใช้จ่ายประจำ'),
  ('C', 'การลงทุนและสินทรัพย์ที่อัปเดตไม่บ่อย', 'Investments & low-frequency assets', 3,
   'หุ้น สหกรณ์ ทองคำ ฯลฯ — มูลค่าอาจไม่ได้อัปเดตทุกเดือน'),
  ('D', 'เงินสำรองโปะบ้าน (ยืดหยุ่น)', 'Flexible mortgage reserve', 4,
   'เงินที่กันไว้เผื่อโปะสินเชื่อบ้าน')
on conflict do nothing;

commit;

notify pgrst, 'reload schema';

-- ─────────────────────────────────────────────────────────────
-- IMPORTANT: add the two household emails (edit, then run this line)
-- ─────────────────────────────────────────────────────────────
-- insert into public.allowed_emails (email) values ('you@gmail.com'), ('partner@gmail.com');
