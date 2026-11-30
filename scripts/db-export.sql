-- Read-only: prints the whole database as one backup JSON document (schema v4, same keys as
-- src/core/backup.ts exportJson), so it can be compared with the old app's export:
--   psql "$(cat db_connect.txt)" -X -At -f scripts/db-export.sql > data/migration/db.json
--   npx tsx scripts/compare-backups.ts data/migration/old.json data/migration/db.json
-- Run it as the database owner (postgres); it only selects.
select json_build_object(
  'format', 'family-finance-dashboard/backup',
  'schema_version', 4,
  'exported_at', now(),
  'groups', coalesce((
    select json_agg(json_build_object(
      'code', g.code, 'name_th', g.name_th, 'name_en', g.name_en, 'sort_order', g.sort_order,
      'description', g.description, 'is_active', g.is_active
    ) order by g.sort_order, g.code)
    from public.account_groups g
  ), '[]'),
  'accounts', coalesce((
    select json_agg(json_build_object(
      'id', a.id, 'name', a.name, 'group_code', a.group_code, 'sort_order', a.sort_order, 'note', a.note,
      'is_active', a.is_active, 'role', a.role, 'created_at', a.created_at, 'updated_at', a.updated_at
    ) order by a.id)
    from public.accounts a
  ), '[]'),
  'periods', coalesce((
    select json_agg(json_build_object('period', p.period, 'created_at', p.created_at) order by p.period)
    from public.periods p
  ), '[]'),
  'balances', coalesce((
    select json_agg(json_build_object(
      'account_id', b.account_id, 'period', b.period, 'amount_satang', b.amount_satang, 'source', b.source,
      'note', b.note, 'updated_at', b.updated_at
    ) order by b.period, b.account_id)
    from public.balances b
  ), '[]'),
  'allocations', coalesce((
    select json_agg(json_build_object(
      'period', m.period, 'inputs', m.inputs, 'calc', m.calc, 'confirmed_at', m.confirmed_at,
      'updated_at', m.updated_at
    ) order by m.period)
    from public.allocations m
  ), '[]')
);
