-- Apply after the five LMS release migrations.
create table public.storefront_refunded_orders (
  order_id text primary key,
  refunded_at timestamptz not null default now()
);
alter table public.storefront_refunded_orders enable row level security;
revoke all on public.storefront_refunded_orders from public, anon, authenticated;
alter table public.storefront_course_access_grants add column prior_access_expires_at timestamptz;
drop trigger enrollments_reject_revoked_grant on public.enrollments;
drop function public.reject_revoked_storefront_grant();

CREATE OR REPLACE FUNCTION public.grant_storefront_course_access(
  p_order_id text,
  p_user_id uuid,
  p_course_id uuid
)
RETURNS TABLE(enrollment_id uuid, access_expires_at timestamptz, already_granted boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_grant public.storefront_course_access_grants;
  v_prior_expiry timestamptz;
  v_inserted integer := 0;
  v_enrollment_id uuid;
  v_actual_expiry timestamptz;
BEGIN
  IF p_order_id IS NULL OR length(trim(p_order_id)) = 0 OR length(p_order_id) > 200
     OR p_user_id IS NULL OR p_course_id IS NULL THEN
    RAISE EXCEPTION 'Invalid course grant arguments';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_order_id, 0));
  IF EXISTS (SELECT FROM public.storefront_refunded_orders WHERE order_id = p_order_id) THEN
    RAISE EXCEPTION 'Course access for this order was revoked';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text || '/' || p_course_id::text, 1));
  SELECT * INTO v_grant
    FROM public.storefront_course_access_grants g
   WHERE g.order_id = p_order_id
   FOR UPDATE;

  IF FOUND THEN
    IF v_grant.revoked_at IS NOT NULL THEN
      RAISE EXCEPTION 'Course access for this order was revoked';
    END IF;
    IF v_grant.user_id <> p_user_id OR v_grant.course_id <> p_course_id THEN
      RAISE EXCEPTION 'Order id is already bound to a different course grant';
    END IF;
  ELSE
    -- Preserve dated access that this purchase did not create.
    SELECT e.access_expires_at INTO v_prior_expiry FROM public.enrollments e
     WHERE e.learner_id = p_user_id AND e.course_id = p_course_id
       AND NOT EXISTS (SELECT FROM public.storefront_course_access_grants g
         WHERE g.user_id=p_user_id AND g.course_id=p_course_id AND g.revoked_at IS NULL
           AND g.access_expires_at >= e.access_expires_at)
     FOR UPDATE;
    INSERT INTO public.storefront_course_access_grants
      (order_id, user_id, course_id, access_expires_at, prior_access_expires_at)
    VALUES
      (p_order_id, p_user_id, p_course_id, now() + interval '1 year', v_prior_expiry)
    ON CONFLICT (order_id) DO NOTHING;
    GET DIAGNOSTICS v_inserted = ROW_COUNT;
    SELECT * INTO v_grant
      FROM public.storefront_course_access_grants g
     WHERE g.order_id = p_order_id
     FOR UPDATE;
    IF v_grant.user_id <> p_user_id OR v_grant.course_id <> p_course_id THEN
      RAISE EXCEPTION 'Order id is already bound to a different course grant';
    END IF;
  END IF;

  INSERT INTO public.enrollments (course_id, learner_id, access_expires_at)
  VALUES (p_course_id, p_user_id, v_grant.access_expires_at)
  ON CONFLICT (course_id, learner_id) DO UPDATE
    SET access_expires_at = CASE
      WHEN public.enrollments.access_expires_at IS NULL THEN NULL
      ELSE greatest(public.enrollments.access_expires_at, EXCLUDED.access_expires_at)
    END
  -- Qualified: the RETURNS TABLE output column "access_expires_at" would otherwise be ambiguous.
  RETURNING public.enrollments.id, public.enrollments.access_expires_at
    INTO v_enrollment_id, v_actual_expiry;

  RETURN QUERY SELECT v_enrollment_id, v_actual_expiry, (v_inserted = 0);
END;
$$;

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
  if p_order_id is null or length(trim(p_order_id)) = 0 or length(p_order_id) > 200 then
    raise exception 'Invalid order id';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_order_id, 0));
  insert into public.storefront_refunded_orders(order_id) values (p_order_id) on conflict do nothing;
  select * into v_grant from public.storefront_course_access_grants g
   where g.order_id = p_order_id for update;
  if not found then
    return query select 'not_found'::text, null::timestamptz;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_grant.user_id::text || '/' || v_grant.course_id::text, 1));
  update public.storefront_course_access_grants g
     set revoked_at = coalesce(g.revoked_at, now())
   where g.order_id = p_order_id;

  -- Access still paid for by other, unrevoked orders for the same learner and course.
  select greatest(max(g.access_expires_at) filter (where g.revoked_at is null),
                  max(g.prior_access_expires_at)) into v_remaining from public.storefront_course_access_grants g
   where g.user_id = v_grant.user_id and g.course_id = v_grant.course_id ;

  update public.enrollments e
     set access_expires_at = coalesce(v_remaining, least(e.access_expires_at, now()))
   where e.course_id = v_grant.course_id and e.learner_id = v_grant.user_id
     and e.access_expires_at <= v_grant.access_expires_at
  returning e.access_expires_at into v_expiry;

  return query select 'revoked'::text, v_expiry;
end;
$$;

