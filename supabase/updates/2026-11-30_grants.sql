-- 2026-11-30 grants: ให้สิทธิ์ตารางแก่ authenticated อย่างชัดเจน (รันซ้ำได้)
-- For databases that ran an older schema.sql. Hosted Supabase no longer auto-grants table
-- privileges to authenticated, so the app got "permission denied for table ...". Run in SQL Editor.
revoke all on all tables in schema public from authenticated;
revoke all on all sequences in schema public from authenticated;
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.account_groups, public.accounts, public.periods,
  public.balances, public.allocations to authenticated;
grant select on public.allowed_emails to authenticated;
-- backup_tokens: no privileges for anon/authenticated (sheet_export is security definer)
