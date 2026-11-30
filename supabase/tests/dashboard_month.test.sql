begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(5);

insert into auth.users (id, email, email_confirmed_at, encrypted_password, raw_user_meta_data)
values ('eeee1111-0000-4000-8000-000000000001', 'admin-dash@example.test', now(), 'x', '{}');
insert into public.tenants(id, name, slug, timezone) values ('eeee1111-0000-4000-8000-0000000000a1', 'Dash One', 'dash-one', 'Europe/Rome');
insert into public.profiles(id, tenant_id, email, roles)
values ('eeee1111-0000-4000-8000-000000000001', 'eeee1111-0000-4000-8000-0000000000a1', 'admin-dash@example.test', array['admin']::public.app_role[]);
set local request.jwt.claim.sub = 'eeee1111-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"sub":"eeee1111-0000-4000-8000-000000000001","aal":"aal1"}';

create temp table today as select (now() at time zone 'Europe/Rome')::date as d;

select is((public.get_dashboard_insights((select date_trunc('month', d)::date from today)))->>'in_progress', 'true', 'the month that contains today is in progress (also on its last day)');
select is((public.get_dashboard_insights((select date_trunc('month', d)::date from today)))->>'through', (select to_char(d, 'YYYY-MM-DD') from today), 'and it runs up to today');
select is((public.get_dashboard_insights((select (date_trunc('month', d) - interval '1 month')::date from today)))->>'in_progress', 'false', 'a past month is not in progress');
select is((public.get_dashboard_insights((select (date_trunc('month', d) + interval '1 month')::date from today)))->>'in_progress', 'false', 'neither is a future month');
select is((public.get_dashboard_insights((select (date_trunc('month', d) + interval '3 months')::date from today)))->>'in_progress', 'false', 'however far ahead');

select * from finish();
rollback;
