#!/usr/bin/env bash
# Database tests against the local Supabase stack (run `npx supabase start` and apply schema.sql first).
set -euo pipefail
cd "$(dirname "$0")/../.."

# HOSTED_SIM=1 (npm run test:db:hosted): first rebuild schema public the way a hosted project has it
# (no default table privileges for anon/authenticated), then apply schema.sql, so the tests prove
# schema.sql is self-sufficient. DESTROYS the local public schema data.
if [ "${HOSTED_SIM:-}" = 1 ]; then
  psql_pg() { docker exec -i supabase_db_family_financial_dashboard psql -U postgres -v ON_ERROR_STOP=1 "$@"; }
  psql_pg -q <<'SQL'
drop schema public cascade;
create schema public;
grant usage on schema public to anon, service_role;
grant all on schema public to postgres;
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges in schema public revoke all on functions from anon, authenticated, service_role;
SQL
  psql_pg -q < supabase/schema.sql
  echo 'simulated hosted project: schema.sql applied without default grants'
fi

# 1. SQL tests: RLS, apply_changes / replace_all, sheet_export (rolled back afterwards).
docker exec -i supabase_db_family_financial_dashboard psql -U postgres -v ON_ERROR_STOP=1 < supabase/tests/db_test.sql

# 2. Over HTTP with the public anon key, the way an outsider would call the API.
api=http://127.0.0.1:56321
anon=$(npx supabase status -o env 2>/dev/null | sed -n 's/^ANON_KEY="\(.*\)"$/\1/p')
if [ -z "$anon" ]; then echo "could not read the local anon key" >&2; exit 1; fi
fail=0
expect_denied() { # method path body
  local code
  code=$(curl -s -o /dev/null -w '%{http_code}' -X "$1" "$api$2" -H "apikey: $anon" -H "Authorization: Bearer $anon" \
    -H 'Content-Type: application/json' ${3:+-d "$3"})
  case "$code" in
    401|403) ;;
    *) echo "FAIL: anon $1 $2 returned HTTP $code" >&2; fail=1 ;;
  esac
}
for t in account_groups accounts periods balances allocations allowed_emails backup_tokens; do
  expect_denied GET "/rest/v1/$t?select=*"
  expect_denied POST "/rest/v1/$t" '{}'
done
expect_denied POST /rest/v1/rpc/apply_changes '{"p_changes":{}}'
expect_denied POST /rest/v1/rpc/replace_all '{"p_state":{}}'
expect_denied POST /rest/v1/rpc/sheet_export '{"p_token":"wrong"}'
[ "$fail" -eq 0 ] || exit 1
echo 'http anon checks passed'
