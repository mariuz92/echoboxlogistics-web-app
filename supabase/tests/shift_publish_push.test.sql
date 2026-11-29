begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(37);

insert into auth.users (id, email, email_confirmed_at, encrypted_password, raw_user_meta_data) values
  ('cccc1111-0000-4000-8000-000000000001', 'admin-pub@example.test', now(), 'x', '{}'),
  ('cccc1111-0000-4000-8000-000000000002', 'riderA-pub@example.test', now(), 'x', '{}'),
  ('cccc1111-0000-4000-8000-000000000003', 'riderB-pub@example.test', now(), 'x', '{}'),
  ('cccc1111-0000-4000-8000-000000000004', 'riderC-pub@example.test', now(), 'x', '{}');
insert into public.tenants(id, name, slug, timezone) values
  ('cccc1111-0000-4000-8000-0000000000a1', 'Publish One', 'publish-one', 'Europe/Rome');
insert into public.profiles(id, tenant_id, email, full_name, roles, disabled) values
  ('cccc1111-0000-4000-8000-000000000001', 'cccc1111-0000-4000-8000-0000000000a1', 'admin-pub@example.test', 'Ada Admin', array['admin']::public.app_role[], false),
  ('cccc1111-0000-4000-8000-000000000002', 'cccc1111-0000-4000-8000-0000000000a1', 'riderA-pub@example.test', 'Anna Rider', array['rider']::public.app_role[], false),
  ('cccc1111-0000-4000-8000-000000000003', 'cccc1111-0000-4000-8000-0000000000a1', 'riderB-pub@example.test', 'Bruno Rider', array['rider']::public.app_role[], false),
  ('cccc1111-0000-4000-8000-000000000004', 'cccc1111-0000-4000-8000-0000000000a1', 'riderC-pub@example.test', 'Carla Rider', array['rider']::public.app_role[], true);

create temp table d as select ((now() at time zone 'Europe/Rome')::date + 3) as day;
-- local wall-clock helper: day + 'HH:MM' in the company's time zone
create function pg_temp.at(p_day date, p_time text) returns timestamptz language sql as
  $$ select (p_day::timestamp + p_time::time) at time zone 'Europe/Rome' $$;

-- Drafts ------------------------------------------------------------------------------------------------
set local request.jwt.claim.sub = 'cccc1111-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"cccc1111-0000-4000-8000-000000000001","aal":"aal1"}';
select lives_ok($$select public.admin_save_shift('cccc1111-0000-4000-8000-000000000002', pg_temp.at((select day from d), '09:00'), pg_temp.at((select day from d), '13:00'))$$,
  'the admin plans a shift for rider A');
select ok((select published_at is null from public.rider_shifts where rider_id = 'cccc1111-0000-4000-8000-000000000002'), 'it starts as a draft');
select is((select count(*) from private.push_jobs where kind = 'shift_update')::integer, 0, 'a draft sends no notification');
set local role authenticated;
select is((select count(*) from public.rider_shifts)::integer, 1, 'the admin sees the draft');
reset role;
set local request.jwt.claim.sub = 'cccc1111-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"cccc1111-0000-4000-8000-000000000002","aal":"aal1"}';
set local role authenticated;
select is((select count(*) from public.rider_shifts)::integer, 0, 'the rider does not see a draft');
reset role;
select throws_ok($$select public.admin_publish_shifts((select day from d), (select day from d))$$, '42501', 'not_authorized', 'a rider cannot publish');

-- Publishing -----------------------------------------------------------------------------------------------
set local request.jwt.claim.sub = 'cccc1111-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"cccc1111-0000-4000-8000-000000000001","aal":"aal1"}';
select throws_ok($$select public.admin_publish_shifts(current_date + 30, current_date)$$, 'P0001', 'invalid_period', 'the period must be valid');
select is(public.admin_publish_shifts((select day from d), (select day from d), 'cccc1111-0000-4000-8000-000000000003'), 0, 'publishing for another rider touches nothing');
select is(public.admin_publish_shifts((select day from d), (select day from d)), 1, 'the admin publishes the day');
select is(public.admin_publish_shifts((select day from d), (select day from d)), 0, 'and doing it again publishes nothing more');
select is((select count(*) from public.rider_shift_events where event_type = 'published')::integer, 1, 'the publication is in the history');
set local request.jwt.claim.sub = 'cccc1111-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"sub":"cccc1111-0000-4000-8000-000000000002","aal":"aal1"}';
set local role authenticated;
select is((select count(*) from public.rider_shifts)::integer, 1, 'the rider now sees the shift');
reset role;
select is((select count(*) from private.push_jobs where rider_id = 'cccc1111-0000-4000-8000-000000000002' and kind = 'shift_update')::integer, 1, 'one notification is queued for the rider');
select is((select (available_at > now()) from private.push_jobs where kind = 'shift_update'), true, 'and it waits a couple of minutes, to cover further changes');

-- A burst of changes is one notification -------------------------------------------------------------
set local request.jwt.claim.sub = 'cccc1111-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"cccc1111-0000-4000-8000-000000000001","aal":"aal1"}';
select public.admin_save_shift('cccc1111-0000-4000-8000-000000000002', pg_temp.at((select day from d) + 1, '09:00'), pg_temp.at((select day from d) + 1, '12:00'));
select public.admin_save_shift('cccc1111-0000-4000-8000-000000000002', pg_temp.at((select day from d) + 2, '09:00'), pg_temp.at((select day from d) + 2, '12:00'));
select is(public.admin_publish_shifts((select day from d), (select day from d) + 2), 2, 'two more shifts are published together');
select is((select count(*) from private.push_jobs where rider_id = 'cccc1111-0000-4000-8000-000000000002' and kind = 'shift_update')::integer, 1, 'still one notification for the burst');

-- The first message goes out; later changes notify again
update private.push_jobs set available_at = now() - interval '5 minutes' where kind = 'shift_update';
select public.admin_save_shift('cccc1111-0000-4000-8000-000000000002', pg_temp.at((select day from d), '09:00'), pg_temp.at((select day from d), '14:00'),
  '', (select id from public.rider_shifts where start_at = pg_temp.at((select day from d), '09:00') and rider_id = 'cccc1111-0000-4000-8000-000000000002'));
select is((select count(*) from private.push_jobs where rider_id = 'cccc1111-0000-4000-8000-000000000002' and kind = 'shift_update')::integer, 2, 'changing a published shift notifies again');
select public.admin_delete_shift((select id from public.rider_shifts where start_at = pg_temp.at((select day from d) + 2, '09:00')));
select is((select count(*) from private.push_jobs where rider_id = 'cccc1111-0000-4000-8000-000000000002' and kind = 'shift_update')::integer, 2, 'removing one while a message waits is covered by it');
update private.push_jobs set available_at = now() - interval '5 minutes' where kind = 'shift_update';
select public.admin_delete_shift((select id from public.rider_shifts where start_at = pg_temp.at((select day from d) + 1, '09:00')));
select is((select count(*) from private.push_jobs where rider_id = 'cccc1111-0000-4000-8000-000000000002' and kind = 'shift_update')::integer, 3, 'removing a published shift notifies');

-- Drafts and past shifts never notify -----------------------------------------------------------------------
select public.admin_save_shift('cccc1111-0000-4000-8000-000000000003', pg_temp.at((select day from d) + 4, '09:00'), pg_temp.at((select day from d) + 4, '12:00'));
select public.admin_save_shift('cccc1111-0000-4000-8000-000000000003', pg_temp.at((select day from d) + 4, '09:00'), pg_temp.at((select day from d) + 4, '13:00'),
  '', (select id from public.rider_shifts where rider_id = 'cccc1111-0000-4000-8000-000000000003'));
select is((select count(*) from private.push_jobs where rider_id = 'cccc1111-0000-4000-8000-000000000003')::integer, 0, 'editing a draft sends nothing');
insert into public.rider_shifts(tenant_id, rider_id, start_at, end_at, planned_start_at, planned_end_at, published_at)
values ('cccc1111-0000-4000-8000-0000000000a1', 'cccc1111-0000-4000-8000-000000000003', date_trunc('hour', now()) - interval '3 days', date_trunc('hour', now()) - interval '3 days' + interval '4 hours',
  date_trunc('hour', now()) - interval '3 days', date_trunc('hour', now()) - interval '3 days' + interval '4 hours', now() - interval '4 days');
update public.rider_shifts set end_at = end_at + interval '1 hour' where rider_id = 'cccc1111-0000-4000-8000-000000000003' and start_at < now();
select is((select count(*) from private.push_jobs where rider_id = 'cccc1111-0000-4000-8000-000000000003')::integer, 0, 'correcting the hours of a shift that is over sends nothing');

-- Hours report flag ---------------------------------------------------------------------------------------
select is((select (i->>'published')::boolean from jsonb_array_elements(public.get_rider_hours((select day from d) + 4, (select day from d) + 4)) r, jsonb_array_elements(r->'items') i
  where r->>'rider_id' = 'cccc1111-0000-4000-8000-000000000003'), false, 'the hours report marks a draft');
select is((select (i->>'published')::boolean from jsonb_array_elements(public.get_rider_hours((select day from d), (select day from d))) r, jsonb_array_elements(r->'items') i
  where r->>'rider_id' = 'cccc1111-0000-4000-8000-000000000002'), true, 'and a published shift');

-- Reminders: 18:00 the evening before -----------------------------------------------------------------------------
create temp table r as select ((now() at time zone 'Europe/Rome')::date + 10) as a, ((now() at time zone 'Europe/Rome')::date + 11) as b;
select public.admin_save_shift('cccc1111-0000-4000-8000-000000000002', pg_temp.at((select a from r), '08:00'), pg_temp.at((select a from r), '12:00'));
select public.admin_save_shift('cccc1111-0000-4000-8000-000000000003', pg_temp.at((select b from r), '08:00'), pg_temp.at((select b from r), '12:00'));
select public.admin_publish_shifts((select a from r), (select a from r), 'cccc1111-0000-4000-8000-000000000002');
-- rider B's shift is published only after the reminder hour of the evening before
select public.admin_publish_shifts((select b from r), (select b from r));
update public.rider_shifts set published_at = pg_temp.at((select b from r) - 1, '19:00') where rider_id = 'cccc1111-0000-4000-8000-000000000003' and start_at = pg_temp.at((select b from r), '08:00');
select is(private.generate_shift_reminders(pg_temp.at((select a from r) - 1, '17:59')), 0, 'no reminder before 18:00 the evening before');
select is(private.generate_shift_reminders(pg_temp.at((select a from r) - 1, '18:00')), 1, 'at 18:00 the rider with a shift tomorrow gets a reminder');
select is(private.generate_shift_reminders(pg_temp.at((select a from r) - 1, '18:05')), 0, 'only one per rider and day');
select is((select shift_day from private.push_jobs where kind = 'shift_reminder'), (select a from r), 'it remembers the day');
select is(private.generate_shift_reminders(pg_temp.at((select b from r) - 1, '20:00')), 0, 'shifts published after 18:00 got the update message instead, no reminder');

-- Who can receive what ---------------------------------------------------------------------------------------------------
update private.push_jobs set available_at = now() - interval '1 minute', expires_at = now() + interval '1 hour' where kind = 'shift_reminder';
select is((select count(*) from private.deliverable_push_jobs where kind = 'shift_reminder')::integer, 1, 'a reminder is deliverable while the rider still has that shift');
select public.admin_delete_shift((select id from public.rider_shifts where rider_id = 'cccc1111-0000-4000-8000-000000000002' and start_at = pg_temp.at((select a from r), '08:00')));
select is((select count(*) from private.deliverable_push_jobs where kind = 'shift_reminder')::integer, 0, 'but not after the shift was removed');
insert into private.push_jobs(rider_id, kind, available_at, expires_at)
values ('cccc1111-0000-4000-8000-000000000004', 'shift_update', now() - interval '1 minute', now() + interval '1 hour');
select is((select count(*) from private.deliverable_push_jobs where rider_id = 'cccc1111-0000-4000-8000-000000000004')::integer, 0, 'a disabled rider receives nothing');
select is((select count(*) from private.deliverable_push_jobs where kind = 'shift_update')::integer >= 1, true, 'an active rider''s update is deliverable');

-- The worker's claim and read ---------------------------------------------------------------------------------------------
insert into private.push_devices(device_id, user_id, token, platform)
values ('0123456789abcdef0123456789abcdef', 'cccc1111-0000-4000-8000-000000000002', 'token-a', 'android');
create temp table claimed as select * from public.claim_push_deliveries(16);
select is((select count(*) from claimed)::integer >= 1, true, 'the worker claims the shift messages for the rider''s phone');
select is((select kind from public.read_push_delivery((select delivery_id from claimed limit 1), (select lease_id from claimed limit 1))), 'shift_update', 'and reads them as a shift update');
select is((select order_id from public.read_push_delivery((select delivery_id from claimed limit 1), (select lease_id from claimed limit 1))), null::uuid, 'without an order');

-- A restricted company -----------------------------------------------------------------------------------------------------
insert into private.company_subscriptions(tenant_id, plan_code, state) values ('cccc1111-0000-4000-8000-0000000000a1', 'starter', 'expired');
select throws_ok($$select public.admin_publish_shifts((select day from d), (select day from d))$$, '42501', 'company_access_restricted', 'a read-only company cannot publish');
select is((select count(*) from private.deliverable_push_jobs where kind = 'shift_update')::integer, 0, 'and sends no shift notifications');

select * from finish();
rollback;
