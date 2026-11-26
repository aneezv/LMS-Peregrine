-- Bundle commerce: one Razorpay payment grants the LMS course and reader book.
-- This migration is additive. It does not modify live course or reader prices.

create table if not exists public.bundle_orders (
  id                        uuid primary key default gen_random_uuid(),
  user_id                   uuid not null references auth.users(id) on delete cascade,
  bundle_slug               text not null,
  course_id                 uuid not null references public.courses(id) on delete restrict,
  contact_email             text not null,
  currency                  text not null default 'INR' check (currency = 'INR'),
  list_paise                integer not null check (list_paise > 0),
  amount_paise              integer not null check (amount_paise > 0),
  course_value_paise        integer not null check (course_value_paise > 0),
  book_value_paise          integer not null check (book_value_paise > 0),
  course_credit_paise       integer not null default 0 check (course_credit_paise >= 0),
  book_credit_paise         integer not null default 0 check (book_credit_paise >= 0),
  course_credit_source      text,
  book_credit_source        text,
  status                    text not null default 'created'
    check (status in ('created','paid','partially_fulfilled','fulfilled','failed','cancelled','refunded','chargeback')),
  razorpay_order_id         text unique,
  razorpay_payment_id       text unique,
  razorpay_signature        text,
  reader_email              text not null,
  reader_grant_status       text not null default 'pending'
    check (reader_grant_status in ('pending','granted','failed','revoked')),
  reader_entitlement_ref    text,
  enrollment_granted_by_bundle boolean not null default false,
  refunded_amount_paise     integer not null default 0 check (refunded_amount_paise >= 0),
  last_error                text,
  revocation_reason         text,
  paid_at                   timestamptz,
  fulfilled_at              timestamptz,
  revoked_at                timestamptz,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);

create index if not exists bundle_orders_user_created_idx
  on public.bundle_orders (user_id, created_at desc);

create index if not exists bundle_orders_status_created_idx
  on public.bundle_orders (status, created_at desc);

create index if not exists bundle_orders_payment_idx
  on public.bundle_orders (razorpay_payment_id)
  where razorpay_payment_id is not null;

create table if not exists public.bundle_entitlements (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references public.bundle_orders(id) on delete cascade,
  user_id        uuid not null references auth.users(id) on delete cascade,
  product_kind   text not null check (product_kind in ('course','book')),
  status         text not null default 'pending'
    check (status in ('pending','granted','failed','revoked')),
  external_ref   text,
  last_error     text,
  granted_at     timestamptz,
  revoked_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (order_id, product_kind)
);

create index if not exists bundle_entitlements_user_idx
  on public.bundle_entitlements (user_id, product_kind, status);

create table if not exists public.bundle_payment_events (
  id                  uuid primary key default gen_random_uuid(),
  razorpay_event_id   text not null unique,
  event_type          text not null,
  order_id            uuid references public.bundle_orders(id) on delete set null,
  payload             jsonb not null,
  error               text,
  processed_at        timestamptz,
  created_at          timestamptz not null default now()
);

create index if not exists bundle_payment_events_order_idx
  on public.bundle_payment_events (order_id, created_at desc);

create table if not exists public.bundle_refunds (
  id                  uuid primary key default gen_random_uuid(),
  order_id            uuid not null references public.bundle_orders(id) on delete cascade,
  razorpay_event_id   text not null unique,
  razorpay_refund_id  text unique,
  amount_paise        integer not null check (amount_paise > 0),
  status              text not null default 'processed',
  created_at          timestamptz not null default now()
);

create index if not exists bundle_refunds_order_idx
  on public.bundle_refunds (order_id, created_at desc);

create table if not exists public.bundle_admin_actions (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references public.bundle_orders(id) on delete cascade,
  actor_id    uuid references auth.users(id) on delete set null,
  action      text not null,
  detail      jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists bundle_admin_actions_order_idx
  on public.bundle_admin_actions (order_id, created_at desc);

alter table public.bundle_orders enable row level security;
alter table public.bundle_entitlements enable row level security;
alter table public.bundle_payment_events enable row level security;
alter table public.bundle_refunds enable row level security;
alter table public.bundle_admin_actions enable row level security;

drop policy if exists "Users read own bundle orders" on public.bundle_orders;
create policy "Users read own bundle orders"
  on public.bundle_orders for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Admins read all bundle orders" on public.bundle_orders;
create policy "Admins read all bundle orders"
  on public.bundle_orders for select to authenticated
  using (public.is_admin());

drop policy if exists "Users read own bundle entitlements" on public.bundle_entitlements;
create policy "Users read own bundle entitlements"
  on public.bundle_entitlements for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Admins read all bundle entitlements" on public.bundle_entitlements;
create policy "Admins read all bundle entitlements"
  on public.bundle_entitlements for select to authenticated
  using (public.is_admin());

drop policy if exists "Admins read bundle events" on public.bundle_payment_events;
create policy "Admins read bundle events"
  on public.bundle_payment_events for select to authenticated
  using (public.is_admin());

drop policy if exists "Admins read bundle refunds" on public.bundle_refunds;
create policy "Admins read bundle refunds"
  on public.bundle_refunds for select to authenticated
  using (public.is_admin());

drop policy if exists "Admins read bundle admin actions" on public.bundle_admin_actions;
create policy "Admins read bundle admin actions"
  on public.bundle_admin_actions for select to authenticated
  using (public.is_admin());

-- All writes are service-role only. The API validates the owner, signature,
-- amount, and idempotency before calling these functions.
revoke insert, update, delete, truncate, references, trigger
  on public.bundle_orders, public.bundle_entitlements,
     public.bundle_payment_events, public.bundle_refunds,
     public.bundle_admin_actions
  from anon, authenticated;

create or replace function public.bundle_mark_paid(
  p_order_id uuid,
  p_payment_id text,
  p_signature text
)
returns public.bundle_orders
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.bundle_orders;
  v_enrollment_existed boolean;
begin
  select * into v_order
    from public.bundle_orders
   where id = p_order_id
   for update;

  if not found then
    raise exception 'Bundle order not found';
  end if;

  if v_order.status in ('refunded', 'chargeback') then
    return v_order;
  end if;

  if v_order.razorpay_payment_id is not null
     and v_order.razorpay_payment_id <> p_payment_id then
    raise exception 'Bundle order already has a different payment';
  end if;

  insert into public.profiles (id, email)
  select id, email from auth.users where id = v_order.user_id
  on conflict (id) do nothing;

  select exists (
    select 1
      from public.enrollments
     where course_id = v_order.course_id
       and learner_id = v_order.user_id
  ) into v_enrollment_existed;

  update public.bundle_orders
     set status = case
                    when reader_grant_status = 'granted' then 'fulfilled'
                    else 'paid'
                  end,
         razorpay_payment_id = p_payment_id,
         razorpay_signature = coalesce(razorpay_signature, p_signature),
         paid_at = coalesce(paid_at, now()),
         enrollment_granted_by_bundle =
           enrollment_granted_by_bundle or not v_enrollment_existed,
         updated_at = now()
   where id = p_order_id
   returning * into v_order;

  insert into public.enrollments (course_id, learner_id)
  values (v_order.course_id, v_order.user_id)
  on conflict (course_id, learner_id) do nothing;

  insert into public.bundle_entitlements
    (order_id, user_id, product_kind, status, granted_at, updated_at)
  values
    (v_order.id, v_order.user_id, 'course', 'granted', now(), now())
  on conflict (order_id, product_kind) do update
    set status = case
                   when public.bundle_entitlements.status = 'revoked' then 'revoked'
                   else 'granted'
                 end,
        granted_at = coalesce(public.bundle_entitlements.granted_at, now()),
        last_error = null,
        updated_at = now();

  insert into public.bundle_entitlements
    (order_id, user_id, product_kind, status, updated_at)
  values
    (v_order.id, v_order.user_id, 'book', 'pending', now())
  on conflict (order_id, product_kind) do update
    set status = case
                   when public.bundle_entitlements.status = 'revoked' then 'revoked'
                   when public.bundle_entitlements.status = 'granted' then 'granted'
                   else 'pending'
                 end,
        updated_at = now();

  select * into v_order from public.bundle_orders where id = p_order_id;
  return v_order;
end;
$$;

create or replace function public.bundle_mark_reader_result(
  p_order_id uuid,
  p_status text,
  p_entitlement_ref text default null,
  p_error text default null
)
returns public.bundle_orders
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.bundle_orders;
begin
  if p_status not in ('granted', 'failed', 'revoked') then
    raise exception 'Invalid reader grant status';
  end if;

  select * into v_order
    from public.bundle_orders
   where id = p_order_id
   for update;

  if not found then
    raise exception 'Bundle order not found';
  end if;

  if v_order.status in ('refunded', 'chargeback') then
    return v_order;
  end if;

  update public.bundle_orders
     set reader_grant_status = p_status,
         reader_entitlement_ref = coalesce(p_entitlement_ref, reader_entitlement_ref),
         last_error = p_error,
         status = case
                    when p_status = 'granted' then 'fulfilled'
                    when p_status = 'failed' then 'partially_fulfilled'
                    when p_status = 'revoked' then 'partially_fulfilled'
                    else status
                  end,
         fulfilled_at = case when p_status = 'granted' then now() else fulfilled_at end,
         updated_at = now()
   where id = p_order_id
   returning * into v_order;

  if p_status = 'granted' then
    update public.bundle_entitlements
       set status = 'granted',
           external_ref = coalesce(p_entitlement_ref, external_ref),
           last_error = null,
           granted_at = coalesce(granted_at, now()),
           updated_at = now()
     where order_id = p_order_id
       and product_kind = 'book'
       and status <> 'revoked';
  elsif p_status = 'failed' then
    update public.bundle_entitlements
       set status = 'pending',
           last_error = p_error,
           updated_at = now()
     where order_id = p_order_id
       and product_kind = 'book'
       and status <> 'revoked';
  elsif p_status = 'revoked' then
    update public.bundle_entitlements
       set status = 'revoked',
           revoked_at = coalesce(revoked_at, now()),
           updated_at = now()
     where order_id = p_order_id
       and product_kind = 'book';
  end if;

  return v_order;
end;
$$;

create or replace function public.bundle_mark_failed(
  p_order_id uuid,
  p_error text
)
returns public.bundle_orders
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.bundle_orders;
begin
  update public.bundle_orders
     set status = 'failed',
         last_error = left(coalesce(p_error, 'Payment failed'), 1000),
         updated_at = now()
   where id = p_order_id
     and status = 'created'
   returning * into v_order;

  if not found then
    select * into v_order from public.bundle_orders where id = p_order_id;
  end if;

  return v_order;
end;
$$;

create or replace function public.bundle_revoke(
  p_order_id uuid,
  p_new_status text,
  p_reason text
)
returns public.bundle_orders
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_order public.bundle_orders;
begin
  if p_new_status not in ('refunded', 'chargeback') then
    raise exception 'Invalid revocation status';
  end if;

  select * into v_order
    from public.bundle_orders
   where id = p_order_id
   for update;

  if not found then
    raise exception 'Bundle order not found';
  end if;

  if v_order.status in ('refunded', 'chargeback') then
    return v_order;
  end if;

  update public.bundle_orders
     set status = p_new_status,
         reader_grant_status = 'revoked',
         last_error = null,
         revocation_reason = left(coalesce(p_reason, 'Access revoked'), 1000),
         revoked_at = coalesce(revoked_at, now()),
         updated_at = now()
   where id = p_order_id
   returning * into v_order;

  update public.bundle_entitlements
     set status = 'revoked',
         revoked_at = coalesce(revoked_at, now()),
         updated_at = now()
   where order_id = p_order_id;

  -- Remove course access only when the bundle is the sole paid source. Module
  -- progress is keyed independently by (module_id, learner_id) and is retained.
  if not exists (
    select 1
      from public.course_payments cp
     where cp.user_id = v_order.user_id
       and cp.course_id = v_order.course_id
       and cp.status = 'paid'
  ) and not exists (
    select 1
      from public.bundle_orders bo
     where bo.user_id = v_order.user_id
       and bo.course_id = v_order.course_id
       and bo.id <> v_order.id
       and bo.status in ('paid', 'partially_fulfilled', 'fulfilled')
  ) and exists (
    select 1
      from public.bundle_orders bo
     where bo.user_id = v_order.user_id
       and bo.course_id = v_order.course_id
       and bo.enrollment_granted_by_bundle
  ) then
    delete from public.enrollments
     where course_id = v_order.course_id
       and learner_id = v_order.user_id;
  end if;

  return v_order;
end;
$$;

revoke all on function public.bundle_mark_paid(uuid, text, text) from public, anon, authenticated;
revoke all on function public.bundle_mark_reader_result(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.bundle_mark_failed(uuid, text) from public, anon, authenticated;
revoke all on function public.bundle_revoke(uuid, text, text) from public, anon, authenticated;

grant execute on function public.bundle_mark_paid(uuid, text, text) to service_role;
grant execute on function public.bundle_mark_reader_result(uuid, text, text, text) to service_role;
grant execute on function public.bundle_mark_failed(uuid, text) to service_role;
grant execute on function public.bundle_revoke(uuid, text, text) to service_role;

comment on table public.bundle_orders is
  'One bundle purchase. Prices and credits are server-computed snapshots in paise.';
comment on table public.bundle_entitlements is
  'Per-product fulfilment state. Book access is granted in the reader project by order id.';
comment on column public.bundle_orders.reader_email is
  'Normalized email used for the reader pending-entitlement match.';
