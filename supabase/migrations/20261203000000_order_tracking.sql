-- =============================================================================
-- Guide tracking
--
-- The guide (who booked the radios) follows their order from their own page, with no account:
--   * every order has a private, unguessable link token (orders.tracking_token); whoever has the link sees
--     the progress of THAT order and nothing else;
--   * once a rider is assigned the guide sees the rider's first name and phone (to call or text them), and
--     while the rider is on the way, where they are;
--   * the company decides what the guides may see (tenants.guide_sees_rider, tenants.guide_sees_location), and a
--     rider's position is only stored while they are on the way and only if the rider chose to share it.
-- Nothing is readable without the token; the token comes back from the public booking and the admin can send it or
-- replace it.
-- =============================================================================

-- ---------------------------------------------------------------------------------------------------------
-- The link token, and what the company lets guides see
-- ---------------------------------------------------------------------------------------------------------
alter table public.orders
  add column tracking_token text not null default replace(gen_random_uuid()::text, '-', '');

create unique index orders_tracking_token_uidx on public.orders (tracking_token);

alter table public.tenants
  add column guide_sees_rider boolean not null default true,
  add column guide_sees_location boolean not null default true;

grant update (guide_sees_rider, guide_sees_location) on public.tenants to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- A rider's last known position, kept only while they are on the way
-- ---------------------------------------------------------------------------------------------------------
create table private.rider_locations (
  rider_id     uuid primary key references public.profiles (id) on delete cascade,
  tenant_id    uuid not null references public.tenants (id) on delete cascade,
  lat          double precision not null check (lat between -90 and 90),
  lng          double precision not null check (lng between -180 and 180),
  accuracy_m   real check (accuracy_m is null or accuracy_m between 0 and 100000),
  recorded_at  timestamptz not null default now()
);

revoke all on private.rider_locations from public, anon, authenticated;

-- The rider's phone (browser or app) reports its position. It is only stored while the rider has an order on the
-- way (out for delivery or pickup); otherwise the stored position is deleted and nothing is kept. Returns whether it
-- was stored. The time is the server's.
create function public.report_rider_location(p_lat double precision, p_lng double precision, p_accuracy double precision default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_tenant uuid;
begin
  if v_uid is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  select p.tenant_id into v_tenant from public.profiles p
  where p.id = v_uid and not p.disabled and 'rider' = any (p.roles);
  if v_tenant is null then raise exception 'not_authorized' using errcode = '42501'; end if;
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180
     or (p_accuracy is not null and (p_accuracy < 0 or p_accuracy > 100000)) then
    raise exception 'invalid_location';
  end if;
  if private.company_access_mode(v_tenant) not in ('full', 'closeout') then return false; end if;

  if not exists (
    select 1 from public.orders o
    where o.tenant_id = v_tenant
      and ((o.status = 'out_for_delivery' and o.delivery_rider_id = v_uid)
        or (o.status = 'out_for_pickup' and o.pickup_rider_id = v_uid))
  ) then
    delete from private.rider_locations l where l.rider_id = v_uid;
    return false;
  end if;

  insert into private.rider_locations(rider_id, tenant_id, lat, lng, accuracy_m, recorded_at)
  values (v_uid, v_tenant, p_lat, p_lng, p_accuracy, now())
  on conflict (rider_id) do update
    set lat = excluded.lat, lng = excluded.lng, accuracy_m = excluded.accuracy_m, recorded_at = excluded.recorded_at,
        tenant_id = excluded.tenant_id;
  return true;
end;
$$;

-- When a rider has no order on the way any more, the stored position goes away.
create function private.clear_rider_location()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.rider_locations l
  where l.rider_id in (old.delivery_rider_id, old.pickup_rider_id)
    and not exists (
      select 1 from public.orders o
      where (o.status = 'out_for_delivery' and o.delivery_rider_id = l.rider_id)
         or (o.status = 'out_for_pickup' and o.pickup_rider_id = l.rider_id));
  return null;
end;
$$;

create trigger orders_clear_rider_location
  after update of status, delivery_rider_id, pickup_rider_id or delete on public.orders
  for each row execute function private.clear_rider_location();

-- ---------------------------------------------------------------------------------------------------------
-- What the guide sees. Callable without signing in, but only with the order's token.
--   rider: while a rider is assigned to the current leg (and the company allows it): first name and phone.
--   location: while that rider is on the way, if they share it and the position is under 10 minutes old.
-- Returns NULL for an unknown token, a closed order after 14 days, or a suspended company.
-- ---------------------------------------------------------------------------------------------------------
create function public.get_order_tracking(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  o         public.orders;
  t         public.tenants;
  v_rider   uuid;
  v_leg     text;
  v_person  jsonb;
  v_loc     jsonb;
  v_events  jsonb;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{32}$' then return null; end if;
  select * into o from public.orders x where x.tracking_token = p_token;
  if not found then return null; end if;
  select * into t from public.tenants x where x.id = o.tenant_id;
  if not t.is_active or private.company_access_mode(t.id) = 'suspended' then return null; end if;
  if o.status in ('picked_up', 'cancelled') and coalesce(o.picked_up_at, o.updated_at) < now() - interval '14 days' then
    return null;
  end if;

  if o.status in ('delivery_assigned', 'out_for_delivery') then
    v_rider := o.delivery_rider_id; v_leg := 'delivery';
  elsif o.status in ('pickup_assigned', 'out_for_pickup') then
    v_rider := o.pickup_rider_id; v_leg := 'pickup';
  end if;

  if v_rider is not null and t.guide_sees_rider then
    select jsonb_build_object(
      'name', nullif(split_part(btrim(p.full_name), ' ', 1), ''),
      'phone', nullif(btrim(p.phone), ''),
      'leg', v_leg
    ) into v_person
    from public.profiles p where p.id = v_rider and not p.disabled;

    if t.guide_sees_location and o.status in ('out_for_delivery', 'out_for_pickup') then
      select jsonb_build_object('lat', l.lat, 'lng', l.lng, 'accuracy_m', l.accuracy_m, 'at', l.recorded_at) into v_loc
      from private.rider_locations l
      where l.rider_id = v_rider and l.recorded_at > now() - interval '10 minutes';
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('status', e.to_status, 'at', e.created_at) order by e.id), '[]'::jsonb)
  into v_events from public.order_events e where e.order_id = o.id and e.to_status is not null;

  return jsonb_build_object(
    'company', t.name, 'slug', t.slug, 'timezone', t.timezone,
    'status', o.status, 'guide_name', o.guide_name,
    'radios_count', o.radios_count, 'radio_channel', o.radio_channel,
    'delivery_at', o.delivery_at, 'delivery_address', o.delivery_address, 'delivered_at', o.delivered_at,
    'pickup_at', o.pickup_at, 'pickup_address', o.pickup_address, 'picked_up_at', o.picked_up_at,
    'rider', v_person, 'location', v_loc, 'events', v_events
  );
end;
$$;

-- Admin: the link was shared by mistake, make a new one (the old one stops working).
create function public.admin_regenerate_tracking_token(p_order_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := (select private.current_tenant_id());
  v_token  text;
begin
  if (select auth.uid()) is null or v_tenant is null or not (select private.is_admin()) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if public.platform_company_access() <> 'full' then raise exception 'company_access_restricted' using errcode = '42501'; end if;
  update public.orders o set tracking_token = replace(gen_random_uuid()::text, '-', '')
  where o.id = p_order_id and o.tenant_id = v_tenant
  returning o.tracking_token into v_token;
  if v_token is null then raise exception 'order_not_found'; end if;
  return v_token;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------
-- The public booking now returns the tracking token, so the guide lands on their order straight away.
-- ---------------------------------------------------------------------------------------------------------
drop function public.create_public_order(text, text, text, text, integer, timestamptz, text, timestamptz, text, text);

create function public.create_public_order(
  p_slug text, p_guide_name text, p_guide_phone text, p_guide_email text,
  p_radios_count integer, p_delivery_at timestamptz, p_delivery_address text,
  p_pickup_at timestamptz default null, p_pickup_address text default null, p_notes text default null
)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_order uuid;
begin
  if not coalesce((select b.accepting_bookings from public.get_public_tenant(p_slug) b), false) then
    raise exception 'booking_unavailable';
  end if;
  v_order := private.create_public_order(p_slug, p_guide_name, p_guide_phone, p_guide_email,
    p_radios_count, p_delivery_at, p_delivery_address, p_pickup_at, p_pickup_address, p_notes);
  return (select o.tracking_token from public.orders o where o.id = v_order);
end;
$$;

revoke all on function private.clear_rider_location() from public, anon, authenticated;

revoke all on function public.report_rider_location(double precision, double precision, double precision),
  public.get_order_tracking(text), public.admin_regenerate_tracking_token(uuid),
  public.create_public_order(text, text, text, text, integer, timestamptz, text, timestamptz, text, text)
from public, anon, authenticated;

grant execute on function public.report_rider_location(double precision, double precision, double precision),
  public.admin_regenerate_tracking_token(uuid) to authenticated;
grant execute on function public.get_order_tracking(text),
  public.create_public_order(text, text, text, text, integer, timestamptz, text, timestamptz, text, text)
  to anon, authenticated;
