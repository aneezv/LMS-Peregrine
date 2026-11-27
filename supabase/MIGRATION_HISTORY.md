# Migration history notes

## Duplicate version `20260413120000` (reconciled 2026-11-27)

Two files were added in the same commit (`bd330ee`, 13 Apr 2026) with the same version:

| File | Objects it creates |
|---|---|
| `20260413120000_attendance_report_session_aggregates_v1.sql` | function `attendance_report_session_aggregates_v1`, index `idx_module_session_roster_module_id` |
| `20260413120001_performance_optimizations.sql` (renamed from `20260413120000_…`; content unchanged) | functions `record_id_card_attendance_scan_v1`, `bulk_update_submissions_v1` |

The Supabase CLI keys history by version, so two files with one version cannot both be recorded.
The second file was renamed to a new, unique version. Its SQL is byte-identical.

**Do not re-run `20260413120001_performance_optimizations.sql` on an existing database.** Later
migrations (for example `20260513120000_fix_mint_offline_id_cards_service_role.sql`) redefine
`record_id_card_attendance_scan_v1`; re-running the April file would replace the newer definition.

Recording procedure for an existing database (record only what is verified to exist):

```sql
-- 1. What history says (read-only)
select version, name from supabase_migrations.schema_migrations where version like '20260413%';
-- 2. Whether the objects exist (read-only) — expect 3 functions and 1 index
select proname from pg_proc where proname in
  ('attendance_report_session_aggregates_v1','record_id_card_attendance_scan_v1','bulk_update_submissions_v1');
select indexname from pg_indexes where indexname = 'idx_module_session_roster_module_id';
```

If all four objects exist, mark the renamed version as applied (true: its objects are present):

```bash
npx supabase@latest migration repair --status applied 20260413120001
```

If any object is missing, stop and ask an engineer. Do not run the April file blindly.

## Applying new migrations

Apply only via the SQL Editor (wrap each file in `begin;` … `commit;`) or `supabase db push` after
`supabase migration list` shows local and remote histories agree. After a SQL Editor apply, record it
with `supabase migration repair --status applied <version>`.
