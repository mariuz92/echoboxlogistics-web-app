-- =============================================================================
-- Guide tracking
--
-- The guide (who booked the radios) follows their order from their own page, with no account:
--   * every order has a private, unguessable link token (orders.tracking_token); whoever has the link sees
--     the progress of THAT order and nothing else;
--   * once a rider is assigned the guide sees the rider's first name and phone (to call or text them);
--   * the company decides whether guides may see the rider (tenants.guide_sees_rider).
-- No position of the rider is stored or shown. Nothing is readable without the token; the token comes back from the
-- public booking and the admin can send it or replace it.
-- =============================================================================

-- ---------------------------------------------------------------------------------------------------------
-- The link token, and whether the company lets guides see the rider
-- ---------------------------------------------------------------------------------------------------------
alter table public.orders
  add column tracking_token text not null default replace(gen_random_uuid()::text, '-', '');

create unique index orders_tracking_token_uidx on public.orders (tracking_token);

alter table public.tenants
  add column guide_sees_rider boolean not null default true;

grant update (guide_sees_rider) on public.tenants to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- What the guide sees. Callable without signing in, but only with the order's token.
--   rider: while a rider is assigned to the current leg (and the company allows it): first name and phone.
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
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('status', e.to_status, 'at', e.created_at) order by e.id), '[]'::jsonb)
  into v_events from public.order_events e where e.order_id = o.id and e.to_status is not null;

  return jsonb_build_object(
    'company', t.name, 'slug', t.slug, 'timezone', t.timezone,
    'status', o.status, 'guide_name', o.guide_name,
    'radios_count', o.radios_count, 'radio_channel', o.radio_channel,
    'delivery_at', o.delivery_at, 'delivery_address', o.delivery_address, 'delivered_at', o.delivered_at,
    'pickup_at', o.pickup_at, 'pickup_address', o.pickup_address, 'picked_up_at', o.picked_up_at,
    'rider', v_person, 'events', v_events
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

revoke all on function public.get_order_tracking(text), public.admin_regenerate_tracking_token(uuid),
  public.create_public_order(text, text, text, text, integer, timestamptz, text, timestamptz, text, text)
from public, anon, authenticated;

grant execute on function public.admin_regenerate_tracking_token(uuid) to authenticated;
grant execute on function public.get_order_tracking(text),
  public.create_public_order(text, text, text, text, integer, timestamptz, text, timestamptz, text, text)
  to anon, authenticated;
