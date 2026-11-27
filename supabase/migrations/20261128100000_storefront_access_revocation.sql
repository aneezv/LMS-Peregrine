-- Revoke course access granted by a storefront order (used when that order is fully refunded).
-- Additive. Enrollments with no expiry (not created by a paid grant) are never shortened.
alter table public.storefront_course_access_grants
  add column if not exists revoked_at timestamptz;

create or replace function public.revoke_storefront_course_access(p_order_id text)
returns table(outcome text, access_expires_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_grant public.storefront_course_access_grants;
  v_remaining timestamptz;
  v_expiry timestamptz;
begin
  select * into v_grant from public.storefront_course_access_grants g
   where g.order_id = p_order_id for update;
  if not found then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;

  update public.storefront_course_access_grants g
     set revoked_at = coalesce(g.revoked_at, now())
   where g.order_id = p_order_id;

  -- Access still paid for by other, unrevoked orders for the same learner and course.
  select max(g.access_expires_at) into v_remaining from public.storefront_course_access_grants g
   where g.user_id = v_grant.user_id and g.course_id = v_grant.course_id and g.revoked_at is null;

  update public.enrollments e
     set access_expires_at = coalesce(v_remaining, least(e.access_expires_at, now()))
   where e.course_id = v_grant.course_id and e.learner_id = v_grant.user_id
     and e.access_expires_at is not null
  returning e.access_expires_at into v_expiry;

  return query select 'revoked'::text, v_expiry;
end;
$$;

-- A revoked order can never grant again (for example through a delayed fulfilment retry).
create or replace function public.reject_revoked_storefront_grant()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if exists (select 1 from public.storefront_course_access_grants g
              where g.user_id = new.learner_id and g.course_id = new.course_id
                and g.revoked_at is not null)
     and not exists (select 1 from public.storefront_course_access_grants g
              where g.user_id = new.learner_id and g.course_id = new.course_id
                and g.revoked_at is null and g.access_expires_at > now())
     and new.access_expires_at is not null and new.access_expires_at > now() then
    raise exception 'Course access for this order was revoked';
  end if;
  return new;
end;
$$;

drop trigger if exists enrollments_reject_revoked_grant on public.enrollments;
create trigger enrollments_reject_revoked_grant
  before insert or update of access_expires_at on public.enrollments
  for each row execute function public.reject_revoked_storefront_grant();

revoke all on function public.revoke_storefront_course_access(text) from public, anon, authenticated;
grant execute on function public.revoke_storefront_course_access(text) to service_role;
revoke all on function public.reject_revoked_storefront_grant() from public, anon, authenticated;
