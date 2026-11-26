-- Restore the public course catalog to the owner-approved one-time price.
-- This migration must be reviewed and applied through the normal deployment
-- process; it is not executed by the launch-readiness audit.
do $$
declare
  updated_rows integer;
begin
  update public.courses
     set price = 1499,
         discount_percent = 0
   where id = '23c9297a-a4c2-4237-baa7-244646de1662';

  get diagnostics updated_rows = row_count;
  if updated_rows = 0 then
    raise exception 'Approved Spoken Arabic course row was not found; refusing to report a successful price update.';
  end if;
end;
$$;
