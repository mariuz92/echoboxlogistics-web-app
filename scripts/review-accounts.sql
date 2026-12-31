-- =============================================================================
-- Test logins for the mobile app (Google Play review and your own testing).
--
-- Creates, or resets, one demo company with an admin, a rider and sample orders.
-- The e-mail addresses do not need a mailbox: the accounts are created already
-- confirmed, and no e-mail is sent. Run it on the server, as the database owner:
--
--   read -rs -p "Password for the test accounts: " PW; echo
--   echobox_supabase exec -T db psql -X -U supabase_admin -d postgres \
--     -v password="$PW" < review-accounts.sql
--
-- Optional: -v admin_email=... -v rider_email=...
--
-- Run it again before each review: it resets the password and replaces the demo
-- company's orders with new ones starting today. It only ever changes the company
-- it created, and refuses an address that belongs to another company.
-- =============================================================================

\set ON_ERROR_STOP on
\if :{?password}
\else
\set password ''
\endif
\if :{?admin_email}
\else
\set admin_email 'review.admin@example.com'
\endif
\if :{?rider_email}
\else
\set rider_email 'review.rider@example.com'
\endif

begin;

-- psql variables are not expanded inside DO blocks, so hand them over as settings
-- that last until the end of this transaction.
select set_config('review.password', :'password', true),
       set_config('review.admin_email', lower(btrim(:'admin_email')), true),
       set_config('review.rider_email', lower(btrim(:'rider_email')), true),
       -- allows orders to be written with a status and a rider (private.orders_guard)
       set_config('app.order_actions', 'on', true) \gset ignored_

do $$
declare
  c_slug     constant text := 'play-review';
  c_marker   constant text := 'Test company for app review (scripts/review-accounts.sql)';
  v_password text := current_setting('review.password');
  v_emails   text[] := array[current_setting('review.admin_email'), current_setting('review.rider_email')];
  v_names    text[] := array['Review Admin', 'Review Rider'];
  v_roles    text[] := array['admin', 'rider'];
  v_id       uuid;
  v_tenant   uuid;
  v_today    date := (now() at time zone 'Europe/Rome')::date;
  v_admin    uuid;
  v_rider    uuid;
  i          integer;
begin
  if length(v_password) < 10 then
    raise exception 'Give a password of at least 10 characters: -v password="..."';
  end if;
  if v_emails[1] = v_emails[2] then
    raise exception 'The admin and the rider need two different addresses';
  end if;

  -- The demo company ----------------------------------------------------------
  select id into v_tenant from public.tenants where slug = c_slug and description = c_marker;
  if v_tenant is null then
    if exists (select 1 from public.tenants where slug = c_slug or lower(btrim(name)) = 'echobox review') then
      raise exception 'A company called "EchoBox Review" (%) already exists and was not made by this script', c_slug;
    end if;
    insert into public.tenants (name, slug, description, public_booking_enabled)
    values ('EchoBox Review', c_slug, c_marker, false)
    returning id into v_tenant;
  end if;
  -- No subscription means full access, so no trial can lock the reviewer out.
  delete from private.company_subscriptions where tenant_id = v_tenant;

  -- The two accounts ------------------------------------------------------------
  for i in 1..2 loop
    select id into v_id from auth.users where lower(email) = v_emails[i];

    if v_id is not null and exists (
         select 1 from public.profiles p where p.id = v_id and p.tenant_id <> v_tenant) then
      raise exception '% already belongs to another company', v_emails[i];
    end if;

    if v_id is null then
      v_id := gen_random_uuid();
      insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, recovery_token, email_change_token_new, email_change)
      values (
        '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_emails[i],
        extensions.crypt(v_password, extensions.gen_salt('bf', 10)), now(),
        '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', v_names[i]),
        now(), now(), '', '', '', '');
      insert into auth.identities (id, user_id, provider_id, identity_data, provider,
                                   last_sign_in_at, created_at, updated_at)
      values (gen_random_uuid(), v_id, v_id::text,
              jsonb_build_object('sub', v_id::text, 'email', v_emails[i], 'email_verified', true),
              'email', now(), now(), now());
    else
      update auth.users
         set encrypted_password = extensions.crypt(v_password, extensions.gen_salt('bf', 10)),
             email_confirmed_at = coalesce(email_confirmed_at, now()),
             banned_until = null,
             updated_at = now()
       where id = v_id;
    end if;

    insert into public.profiles (id, tenant_id, email, full_name, roles)
    values (v_id, v_tenant, v_emails[i], v_names[i], array[v_roles[i]]::public.app_role[])
    on conflict (id) do update set roles = excluded.roles, disabled = false;
    if i = 1 then v_admin := v_id; else v_rider := v_id; end if;
  end loop;

  insert into private.company_owners (tenant_id, user_id)
  select v_tenant, v_admin
  where not exists (select 1 from private.company_owners o where o.tenant_id = v_tenant or o.user_id = v_admin);

  -- Sample orders: four for today, then one a day for a month ------------------
  delete from public.orders where tenant_id = v_tenant;

  insert into public.orders (
    tenant_id, guide_name, guide_phone, radio_channel, radios_count, balance,
    delivery_at, delivery_address, delivered_at, pickup_at, pickup_address,
    status, delivery_rider_id, pickup_rider_id, created_by, notes)
  values
    (v_tenant, 'Test Guide Uno', '+39 000 000 0001', 1, 25, 180,
     now() - interval '30 minutes', 'Piazza Navona, Roma', null,
     now() + interval '4 hours', 'Piazza Navona, Roma',
     'out_for_delivery', v_rider, null, v_admin, 'Sample order'),
    (v_tenant, 'Test Guide Due', '+39 000 000 0002', 2, 30, 210,
     now() + interval '2 hours', 'Piazza del Colosseo, Roma', null,
     now() + interval '6 hours', 'Piazza del Colosseo, Roma',
     'delivery_assigned', v_rider, null, v_admin, 'Sample order'),
    (v_tenant, 'Test Guide Tre', '+39 000 000 0003', 3, 18, 140,
     now() - interval '5 hours', 'Piazza di Spagna, Roma', now() - interval '5 hours',
     now() + interval '1 hour', 'Piazza di Spagna, Roma',
     'pickup_assigned', v_rider, v_rider, v_admin, 'Sample order'),
    (v_tenant, 'Test Guide Quattro', '+39 000 000 0004', 4, 22, 160,
     now() + interval '3 hours', 'Piazza di Trevi, Roma', null,
     now() + interval '7 hours', 'Piazza di Trevi, Roma',
     'received', null, null, v_admin, 'Sample order');

  insert into public.orders (
    tenant_id, guide_name, guide_phone, radio_channel, radios_count, balance,
    delivery_at, delivery_address, pickup_at, pickup_address,
    status, delivery_rider_id, created_by, notes)
  select
    v_tenant, 'Test Guide ' || d, '+39 000 000 ' || lpad((100 + d)::text, 4, '0'), 10 + d % 20, 15 + d % 20, 100 + d,
    (v_today + d + time '10:00') at time zone 'Europe/Rome', 'Piazza San Pietro, Roma',
    (v_today + d + time '14:00') at time zone 'Europe/Rome', 'Piazza San Pietro, Roma',
    (case when d % 2 = 1 then 'delivery_assigned' else 'received' end)::public.order_status,
    case when d % 2 = 1 then v_rider end, v_admin, 'Sample order'
  from generate_series(1, 30) as d;
end;
$$;

commit;

\echo
\echo 'Test logins ready (password: the one you gave):'
\echo '  admin  ' :admin_email
\echo '  rider  ' :rider_email
