-- Harden the legacy `eduflow-storage` bucket.
--
-- Context: current application code does not read or write this bucket (assignment uploads go to
-- Google Drive). supabase/schema.sql created three permissive policies:
--   * "Public Access"                       SELECT for everyone (lets anonymous callers list every object)
--   * "Learners can upload assignments"     INSERT for any signed-in user, anywhere in the bucket
--   * "Learners can update own assignments" UPDATE for any signed-in user on ANY object (not only own)
--
-- Narrow scope: only these three policies are replaced, and only when their definitions match the
-- known permissive definitions exactly. Any difference aborts the migration for manual review.
-- Unchanged on purpose: the bucket's `public` flag, so existing public object URLs stored in the
-- database keep working; no DELETE policy is added (signed-in users still cannot delete objects);
-- the service role (server code, dashboard) is unaffected by RLS.

do $$
declare
  v_qual text;
  v_check text;
begin
  select qual, with_check into v_qual, v_check from pg_policies
   where schemaname = 'storage' and tablename = 'objects' and policyname = 'Public Access';
  if found then
    if v_qual = '(bucket_id = ''eduflow-storage''::text)' and v_check is null then
      execute 'drop policy "Public Access" on storage.objects';
    else
      raise exception 'storage policy "Public Access" differs from the known eduflow-storage definition (%); review manually', v_qual;
    end if;
  end if;

  select qual, with_check into v_qual, v_check from pg_policies
   where schemaname = 'storage' and tablename = 'objects' and policyname = 'Learners can upload assignments';
  if found then
    if v_qual is null and v_check = '(bucket_id = ''eduflow-storage''::text)' then
      execute 'drop policy "Learners can upload assignments" on storage.objects';
    else
      raise exception 'storage policy "Learners can upload assignments" differs from the known definition (%); review manually', v_check;
    end if;
  end if;

  select qual, with_check into v_qual, v_check from pg_policies
   where schemaname = 'storage' and tablename = 'objects' and policyname = 'Learners can update own assignments';
  if found then
    if v_qual = '(bucket_id = ''eduflow-storage''::text)' and v_check is null then
      execute 'drop policy "Learners can update own assignments" on storage.objects';
    else
      raise exception 'storage policy "Learners can update own assignments" differs from the known definition (%); review manually', v_qual;
    end if;
  end if;
end $$;

-- Signed-in users may read (via the API) only objects they own. Public URLs are unaffected.
drop policy if exists "eduflow: owners read own objects" on storage.objects;
create policy "eduflow: owners read own objects" on storage.objects
  for select to authenticated
  using (bucket_id = 'eduflow-storage' and owner_id = (select auth.uid())::text);

-- Signed-in users may upload only into their own top-level folder (<user id>/...).
drop policy if exists "eduflow: owners upload into own folder" on storage.objects;
create policy "eduflow: owners upload into own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'eduflow-storage' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Signed-in users may update only objects they own, and cannot move them out of their folder.
drop policy if exists "eduflow: owners update own objects" on storage.objects;
create policy "eduflow: owners update own objects" on storage.objects
  for update to authenticated
  using (bucket_id = 'eduflow-storage' and owner_id = (select auth.uid())::text)
  with check (bucket_id = 'eduflow-storage' and owner_id = (select auth.uid())::text
              and (storage.foldername(name))[1] = (select auth.uid())::text);
