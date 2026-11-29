begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(48);

insert into auth.users (id, email, email_confirmed_at, encrypted_password, raw_user_meta_data) values
  ('dddd1111-0000-4000-8000-000000000001', 'admin-trk@example.test', now(), 'x', '{}'),
  ('dddd1111-0000-4000-8000-000000000002', 'anna-trk@example.test', now(), 'x', '{}'),
  ('dddd1111-0000-4000-8000-000000000003', 'bruno-trk@example.test', now(), 'x', '{}'),
  ('dddd1111-0000-4000-8000-000000000004', 'admin2-trk@example.test', now(), 'x', '{}');
insert into public.tenants(id, name, slug, timezone) values
  ('dddd1111-0000-4000-8000-0000000000a1', 'Track One', 'track-one', 'Europe/Rome'),
  ('dddd1111-0000-4000-8000-0000000000a2', 'Track Two', 'track-two', 'Europe/Rome');
insert into public.profiles(id, tenant_id, email, full_name, phone, roles) values
  ('dddd1111-0000-4000-8000-000000000001', 'dddd1111-0000-4000-8000-0000000000a1', 'admin-trk@example.test', 'Ada Admin', null, array['admin']::public.app_role[]),
  ('dddd1111-0000-4000-8000-000000000002', 'dddd1111-0000-4000-8000-0000000000a1', 'anna-trk@example.test', 'Anna Rossi', '+39 333 111 2222', array['rider']::public.app_role[]),
  ('dddd1111-0000-4000-8000-000000000003', 'dddd1111-0000-4000-8000-0000000000a1', 'bruno-trk@example.test', 'Bruno Bianchi', '344 555 6666', array['rider']::public.app_role[]),
  ('dddd1111-0000-4000-8000-000000000004', 'dddd1111-0000-4000-8000-0000000000a2', 'admin2-trk@example.test', 'Other Admin', null, array['admin']::public.app_role[]);

select set_config('app.order_actions', 'on', true);
insert into public.orders(id, tenant_id, guide_name, guide_phone, delivery_at, pickup_at, delivery_address, pickup_address, radio_channel, radios_count)
values ('dddd1111-0000-4000-8000-0000000000b1', 'dddd1111-0000-4000-8000-0000000000a1', 'Guida Prova', '+39 320 000 0000',
  now() + interval '1 hour', now() + interval '5 hours', 'Via Roma 1', 'Via Roma 1', 7, 12),
 ('dddd1111-0000-4000-8000-0000000000b2', 'dddd1111-0000-4000-8000-0000000000a1', 'Altra Guida', '+39 320 111 1111',
  now() + interval '2 hours', null, 'Via Milano 2', null, 8, 5);

create temp table tok as select
  (select tracking_token from public.orders where id = 'dddd1111-0000-4000-8000-0000000000b1') as t1,
  (select tracking_token from public.orders where id = 'dddd1111-0000-4000-8000-0000000000b2') as t2;

grant select on tok to public;

-- The link -----------------------------------------------------------------------------------------------
select ok((select t1 ~ '^[0-9a-f]{32}$' from tok), 'every order has a private link token');
select ok((select t1 <> t2 from tok), 'and each order has its own');

-- Nothing without the token --------------------------------------------------------------------------------
set local role anon;
select is(public.get_order_tracking('0123456789abcdef0123456789abcdef'), null::jsonb, 'an unknown token shows nothing');
select is(public.get_order_tracking('not-a-token'), null::jsonb, 'nor a malformed one');
select is(public.get_order_tracking(null), null::jsonb, 'nor no token');
select throws_ok($$select count(*) from public.orders$$, '42501', null, 'orders stay unreadable without signing in');
select is((public.get_order_tracking((select t1 from tok)))->>'status', 'received', 'the guide sees the status of their order, without an account');
select is((public.get_order_tracking((select t1 from tok)))->>'company', 'Track One', 'and the company');
select is((public.get_order_tracking((select t1 from tok)))->>'radio_channel', '7', 'and the channel');
select is((public.get_order_tracking((select t1 from tok)))->>'guide_name', 'Guida Prova', 'and only that order: the other one has another guide');
select is((public.get_order_tracking((select t2 from tok)))->>'guide_name', 'Altra Guida', 'each link shows its own order');
select is((public.get_order_tracking((select t1 from tok)))->'rider', 'null'::jsonb, 'no rider before one is assigned');
reset role;

-- Assigned: the guide sees the rider's first name and phone -------------------------------------------------
update public.orders set status = 'delivery_assigned', delivery_rider_id = 'dddd1111-0000-4000-8000-000000000002' where id = 'dddd1111-0000-4000-8000-0000000000b1';
set local role anon;
select is((public.get_order_tracking((select t1 from tok)))->'rider'->>'name', 'Anna', 'the guide sees the rider''s first name only');
select is((public.get_order_tracking((select t1 from tok)))->'rider'->>'phone', '+39 333 111 2222', 'and the phone, to call or text');
select is((public.get_order_tracking((select t1 from tok)))->'rider'->>'leg', 'delivery', 'for the delivery');
select is((public.get_order_tracking((select t1 from tok)))->'location', 'null'::jsonb, 'no position until the rider is on the way');
reset role;

-- The company can hide the rider --------------------------------------------------------------------------------
update public.tenants set guide_sees_rider = false where id = 'dddd1111-0000-4000-8000-0000000000a1';
set local role anon;
select is((public.get_order_tracking((select t1 from tok)))->'rider', 'null'::jsonb, 'the company can keep the rider private');
reset role;
update public.tenants set guide_sees_rider = true where id = 'dddd1111-0000-4000-8000-0000000000a1';

-- On the way: the rider's position -----------------------------------------------------------------------------------
update public.orders set status = 'out_for_delivery' where id = 'dddd1111-0000-4000-8000-0000000000b1';
set local request.jwt.claim.sub = 'dddd1111-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"dddd1111-0000-4000-8000-000000000002","aal":"aal1"}';
select is(public.report_rider_location(41.9028, 12.4964, 12), true, 'a rider on the way reports their position');
reset role;
set local role anon;
select is((public.get_order_tracking((select t1 from tok)))->'location'->>'lat', '41.9028', 'the guide sees where the rider is');
select is((public.get_order_tracking((select t1 from tok)))->'location'->>'accuracy_m', '12', 'and how precise it is');
reset role;
update private.rider_locations set recorded_at = now() - interval '11 minutes';
set local role anon;
select is((public.get_order_tracking((select t1 from tok)))->'location', 'null'::jsonb, 'an old position (over 10 minutes) is not shown');
reset role;
update private.rider_locations set recorded_at = now();
update public.tenants set guide_sees_location = false where id = 'dddd1111-0000-4000-8000-0000000000a1';
set local role anon;
select is((public.get_order_tracking((select t1 from tok)))->'location', 'null'::jsonb, 'the company can keep the position private');
select is((public.get_order_tracking((select t1 from tok)))->'rider'->>'name', 'Anna', 'while the rider stays visible');
reset role;
update public.tenants set guide_sees_location = true where id = 'dddd1111-0000-4000-8000-0000000000a1';

-- Who may report, and what ----------------------------------------------------------------------------------------------
select throws_ok($$select public.report_rider_location(91, 0)$$, 'P0001', 'invalid_location', 'a position outside the globe is refused');
select throws_ok($$select public.report_rider_location(10, 200)$$, 'P0001', 'invalid_location', 'in either direction');
select throws_ok($$select public.report_rider_location(10, 10, -1)$$, 'P0001', 'invalid_location', 'and a negative accuracy');
set local request.jwt.claim.sub = 'dddd1111-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"dddd1111-0000-4000-8000-000000000001","aal":"aal1"}';
select throws_ok($$select public.report_rider_location(41.9, 12.4)$$, '42501', 'not_authorized', 'an admin who is not a rider cannot report');
set local request.jwt.claim.sub = 'dddd1111-0000-4000-8000-000000000003';
set local request.jwt.claims = '{"sub":"dddd1111-0000-4000-8000-000000000003","aal":"aal1"}';
select is(public.report_rider_location(41.9, 12.4), false, 'a rider with nothing on the way stores nothing');
select is((select count(*) from private.rider_locations where rider_id = 'dddd1111-0000-4000-8000-000000000003')::integer, 0, 'really nothing');
select is((select count(*) from private.rider_locations)::integer, 1, 'the other rider''s position is untouched');

-- Delivered: the position is deleted at once, and there is no rider until the pickup is assigned -----------------------------
update public.orders set status = 'delivered', delivered_at = now() where id = 'dddd1111-0000-4000-8000-0000000000b1';
select is((select count(*) from private.rider_locations)::integer, 0, 'when the delivery ends the stored position is deleted');
set local role anon;
select is((public.get_order_tracking((select t1 from tok)))->'rider', 'null'::jsonb, 'after the delivery there is no rider to show');
reset role;
update public.orders set status = 'awaiting_pickup' where id = 'dddd1111-0000-4000-8000-0000000000b1';
update public.orders set status = 'pickup_assigned', pickup_rider_id = 'dddd1111-0000-4000-8000-000000000003' where id = 'dddd1111-0000-4000-8000-0000000000b1';
set local role anon;
select is((public.get_order_tracking((select t1 from tok)))->'rider'->>'name', 'Bruno', 'the pickup rider shows for the pickup');
select is((public.get_order_tracking((select t1 from tok)))->'rider'->>'leg', 'pickup', 'as the pickup leg');
reset role;

-- Progress ---------------------------------------------------------------------------------------------------------------------
select is((select jsonb_array_length(public.get_order_tracking((select t1 from tok))->'events'))::integer >= 4, true, 'the guide gets the steps the order went through');
select is((select public.get_order_tracking((select t1 from tok))->'events'->0->>'status'), 'received', 'starting with the order received');

-- Closed orders ---------------------------------------------------------------------------------------------------------------------
update public.orders set status = 'out_for_pickup' where id = 'dddd1111-0000-4000-8000-0000000000b1';
update public.orders set status = 'picked_up', picked_up_at = now() - interval '20 days' where id = 'dddd1111-0000-4000-8000-0000000000b1';
select is(public.get_order_tracking((select t1 from tok)), null::jsonb, 'a link stops working 14 days after the order is closed');
update public.orders set picked_up_at = now() where id = 'dddd1111-0000-4000-8000-0000000000b1';
select is(public.get_order_tracking((select t1 from tok))->>'status', 'picked_up', 'and works until then');
update public.orders set status = 'cancelled' where id = 'dddd1111-0000-4000-8000-0000000000b2';
select is(public.get_order_tracking((select t2 from tok))->>'status', 'cancelled', 'a cancelled order says so');

-- Admin: a new link ------------------------------------------------------------------------------------------------------------------
set local request.jwt.claim.sub = 'dddd1111-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"dddd1111-0000-4000-8000-000000000001","aal":"aal1"}';
create temp table newtok as select public.admin_regenerate_tracking_token('dddd1111-0000-4000-8000-0000000000b2') as t;
select ok((select t ~ '^[0-9a-f]{32}$' from newtok), 'the admin gets a new link for an order');
select is(public.get_order_tracking((select t2 from tok)), null::jsonb, 'the old link stops working');
select is(public.get_order_tracking((select t from newtok))->>'guide_name', 'Altra Guida', 'and the new one works');
select throws_ok($$select public.admin_regenerate_tracking_token(gen_random_uuid())$$, 'P0001', 'order_not_found', 'an unknown order fails');
set local request.jwt.claim.sub = 'dddd1111-0000-4000-8000-000000000004';
set local request.jwt.claims = '{"sub":"dddd1111-0000-4000-8000-000000000004","aal":"aal1"}';
select throws_ok($$select public.admin_regenerate_tracking_token('dddd1111-0000-4000-8000-0000000000b1')$$, 'P0001', 'order_not_found', 'an admin of another company cannot touch it');
set local request.jwt.claim.sub = 'dddd1111-0000-4000-8000-000000000003';
set local request.jwt.claims = '{"sub":"dddd1111-0000-4000-8000-000000000003","aal":"aal1"}';
select throws_ok($$select public.admin_regenerate_tracking_token('dddd1111-0000-4000-8000-0000000000b1')$$, '42501', 'not_authorized', 'a rider cannot');

-- The public booking returns the link ----------------------------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claims', '', true);
select set_config('request.jwt.claim.sub', '', true);
create temp table booked as select public.create_public_order('track-one', 'Nuova Guida', '+39 330 123 4567', null, 8,
  now() + interval '3 days', 'Piazza Navona', null, null, null) as t;
select ok((select t ~ '^[0-9a-f]{32}$' from booked), 'a public booking returns the tracking link token');
select is(public.get_order_tracking((select t from booked))->>'guide_name', 'Nuova Guida', 'and it opens that order');

-- A suspended company shows nothing -----------------------------------------------------------------------------------------------------
update public.tenants set is_active = false where id = 'dddd1111-0000-4000-8000-0000000000a1';
select is(public.get_order_tracking((select t from booked)), null::jsonb, 'an inactive company shows nothing');

select * from finish();
rollback;
