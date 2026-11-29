-- =============================================================================
-- Publishing shifts, and push notifications for shifts
--
-- 1. A shift is a DRAFT until the admin publishes it: riders only see published shifts, so the admin can
--    prepare a week (by hand, from the availability, or with the auto-fill) and publish it when it is ready.
--    Shifts that existed before this migration were already visible to riders: they stay published.
--    A published shift that is changed or deleted stays visible and the rider is told.
-- 2. Riders get a push notification when shifts are published, changed or removed (one message for a burst of
--    changes), and a reminder at 18:00 (company time) the evening before a working day. The messages carry no
--    times or places. They use the same queue, worker and Edge Function as the order notifications.
-- =============================================================================

-- ---------------------------------------------------------------------------------------------------------
-- Publishing
-- ---------------------------------------------------------------------------------------------------------
alter table public.rider_shifts add column published_at timestamptz;

update public.rider_shifts set published_at = created_at where published_at is null;

create index rider_shifts_draft_idx on public.rider_shifts (tenant_id, start_at) where published_at is null;

-- A rider reads only published shifts; an admin reads everything in the company.
drop policy rider_shifts_select on public.rider_shifts;
create policy rider_shifts_select on public.rider_shifts
  for select to authenticated
  using (
    tenant_id = (select private.current_tenant_id())
    and ((select private.is_admin()) or (rider_id = (select auth.uid()) and published_at is not null))
  );

-- The history also records the publication.
alter table public.rider_shift_events drop constraint rider_shift_events_event_type_check;
alter table public.rider_shift_events
  add constraint rider_shift_events_event_type_check
  check (event_type in ('created', 'changed', 'deleted', 'published'));

create or replace function private.log_rider_shift()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.rider_shift_events(tenant_id, shift_id, rider_id, event_type, new_start_at, new_end_at, note, actor_id)
    values (new.tenant_id, new.id, new.rider_id, 'created', new.start_at, new.end_at, new.note, (select auth.uid()));
    return new;
  elsif tg_op = 'UPDATE' then
    if new.start_at is distinct from old.start_at or new.end_at is distinct from old.end_at
       or new.note is distinct from old.note then
      insert into public.rider_shift_events(tenant_id, shift_id, rider_id, event_type, old_start_at, old_end_at,
        new_start_at, new_end_at, note, actor_id)
      values (new.tenant_id, new.id, new.rider_id, 'changed', old.start_at, old.end_at, new.start_at, new.end_at,
        new.note, (select auth.uid()));
    end if;
    if old.published_at is null and new.published_at is not null then
      insert into public.rider_shift_events(tenant_id, shift_id, rider_id, event_type, new_start_at, new_end_at, note, actor_id)
      values (new.tenant_id, new.id, new.rider_id, 'published', new.start_at, new.end_at, new.note, (select auth.uid()));
    end if;
    return new;
  end if;
  insert into public.rider_shift_events(tenant_id, shift_id, rider_id, event_type, old_start_at, old_end_at, note, actor_id)
  values (old.tenant_id, old.id, old.rider_id, 'deleted', old.start_at, old.end_at, old.note, (select auth.uid()));
  return old;
end;
$$;

-- Admin: publish the draft shifts of the days p_from..p_to (all riders, or one). Returns how many were published.
create function public.admin_publish_shifts(p_from date, p_to date, p_rider_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_tenant uuid := (select private.current_tenant_id());
  v_tz     text;
  v_count  integer;
begin
  if v_uid is null or v_tenant is null or not (select private.is_admin()) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if public.platform_company_access() <> 'full' then raise exception 'company_access_restricted' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 62 then raise exception 'invalid_period'; end if;
  select t.timezone into v_tz from public.tenants t where t.id = v_tenant;

  update public.rider_shifts s set published_at = now(), updated_by = v_uid
  where s.tenant_id = v_tenant and s.published_at is null
    and (s.start_at at time zone v_tz)::date between p_from and p_to
    and (p_rider_id is null or s.rider_id = p_rider_id);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- The hours report also says whether each shift is published.
create or replace function public.get_rider_hours(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid := (select private.current_tenant_id());
  v_tz     text;
  v_result jsonb;
begin
  if (select auth.uid()) is null or v_tenant is null or not (select private.is_admin()) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_to < p_from or p_to - p_from > 366 then raise exception 'invalid_period'; end if;
  select t.timezone into v_tz from public.tenants t where t.id = v_tenant;

  select coalesce(jsonb_agg(r order by r.name, r.rider_id), '[]'::jsonb) into v_result
  from (
    select s.rider_id, coalesce(nullif(btrim(p.full_name), ''), p.email) as name,
      sum(extract(epoch from s.end_at - s.start_at) / 60)::integer as paid_minutes,
      sum(extract(epoch from s.planned_end_at - s.planned_start_at) / 60)::integer as planned_minutes,
      count(*)::integer as shifts,
      count(*) filter (where s.start_at <> s.planned_start_at or s.end_at <> s.planned_end_at)::integer as adjusted,
      jsonb_agg(jsonb_build_object(
        'shift_id', s.id, 'day', (s.start_at at time zone v_tz)::date, 'start_at', s.start_at, 'end_at', s.end_at,
        'planned_start_at', s.planned_start_at, 'planned_end_at', s.planned_end_at, 'note', s.note,
        'published', s.published_at is not null
      ) order by s.start_at) as items
    from public.rider_shifts s
    join public.profiles p on p.id = s.rider_id
    where s.tenant_id = v_tenant and (s.start_at at time zone v_tz)::date between p_from and p_to
    group by s.rider_id, p.full_name, p.email
  ) r;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Push notifications for shifts: the existing queue (private.push_jobs) also carries jobs that are not about an order
-- ---------------------------------------------------------------------------------------------------------
alter table private.push_jobs
  alter column order_id drop not null,
  alter column leg drop not null,
  add column shift_day date,
  add column dedupe_key text;

alter table private.push_jobs drop constraint push_jobs_kind_check;
alter table private.push_jobs
  add constraint push_jobs_kind_check check (kind in ('assignment', 'reminder', 'shift_update', 'shift_reminder'));
alter table private.push_jobs
  add constraint push_jobs_subject_check
  check ((kind in ('assignment', 'reminder')) = (order_id is not null and leg is not null));

create unique index push_jobs_dedupe_uidx on private.push_jobs (dedupe_key) where dedupe_key is not null;
create index push_jobs_shift_pending_idx on private.push_jobs (rider_id, available_at)
  where kind = 'shift_update' and cancelled_at is null;

-- What can be delivered right now: order jobs as before; shift jobs while the company has full access, the rider is
-- active, and (for the reminder) they still have a published shift that day.
create or replace view private.deliverable_push_jobs as
select j.*
from private.push_jobs j
join public.profiles p on p.id = j.rider_id
join auth.users u on u.id = p.id
where j.cancelled_at is null and j.available_at <= now() and j.expires_at > now()
  and not p.disabled and 'rider' = any(p.roles)
  and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until <= now())
  and case
    when j.kind in ('assignment', 'reminder') then exists (
      select 1
      from public.orders o
      cross join lateral private.order_push_legs(o) leg
      where o.id = j.order_id and o.tenant_id = p.tenant_id
        and leg.leg = j.leg and leg.rider_id = j.rider_id
        and case when j.leg = 'pickup' then private.company_access_mode(o.tenant_id) in ('full', 'closeout')
          else private.company_access_mode(o.tenant_id) = 'full' end)
    when j.kind = 'shift_update' then private.company_access_mode(p.tenant_id) = 'full'
    else private.company_access_mode(p.tenant_id) = 'full' and exists (
      select 1
      from public.rider_shifts s
      join public.tenants t on t.id = s.tenant_id
      where s.rider_id = j.rider_id and s.published_at is not null and s.end_at > now()
        and (s.start_at at time zone t.timezone)::date = j.shift_day)
  end;

revoke all on private.deliverable_push_jobs from public, anon, authenticated;

-- A published shift is created, changed or removed: queue one "shifts updated" message for the rider. Changes in
-- quick succession are covered by the message that is already waiting (it is sent about two minutes after the first).
-- Shifts that are already over, and drafts, never notify.
create function private.queue_shift_push()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rider  uuid;
  v_notify boolean;
begin
  if tg_op = 'DELETE' then
    v_rider := old.rider_id;
    v_notify := old.published_at is not null and old.end_at > now();
  elsif tg_op = 'UPDATE' then
    v_rider := new.rider_id;
    v_notify := (new.end_at > now() or old.end_at > now()) and (
      (old.published_at is null and new.published_at is not null)
      or (old.published_at is not null and new.published_at is not null
          and (new.start_at is distinct from old.start_at or new.end_at is distinct from old.end_at
               or new.note is distinct from old.note)));
  else
    v_rider := new.rider_id;
    v_notify := new.published_at is not null and new.end_at > now();
  end if;

  if v_notify then
    insert into private.push_jobs(rider_id, kind, available_at, expires_at)
    select v_rider, 'shift_update', now() + interval '2 minutes', now() + interval '14 hours'
    where not exists (
      select 1 from private.push_jobs j
      where j.rider_id = v_rider and j.kind = 'shift_update' and j.cancelled_at is null and j.available_at > now());
  end if;
  return null;
end;
$$;

create trigger rider_shifts_queue_push
  after insert or update or delete on public.rider_shifts
  for each row execute function private.queue_shift_push();

-- The evening before a working day (18:00, company time) every rider with a published shift that day gets one reminder,
-- unless the shifts were published after that hour (the "shifts updated" message already told them). Safe to call
-- often: one job per rider and day.
create function private.generate_shift_reminders(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  insert into private.push_jobs(rider_id, kind, shift_day, dedupe_key, available_at, expires_at)
  select d.rider_id, 'shift_reminder', d.day, 'shift_reminder:' || d.rider_id::text || ':' || d.day::text, p_now, d.first_start
  from (
    select s.rider_id, (s.start_at at time zone t.timezone)::date as day, t.timezone as tz,
      min(s.start_at) as first_start, min(s.published_at) as first_published
    from public.rider_shifts s
    join public.tenants t on t.id = s.tenant_id
    where s.published_at is not null and s.start_at > p_now and s.start_at < p_now + interval '48 hours'
    group by s.rider_id, (s.start_at at time zone t.timezone)::date, t.timezone
  ) d
  where p_now >= (((d.day - 1)::timestamp + time '18:00') at time zone d.tz)
    and d.first_published < (((d.day - 1)::timestamp + time '18:00') at time zone d.tz)
  on conflict (dedupe_key) where dedupe_key is not null do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- The worker's claim also prepares the reminders that are due.
create or replace function public.claim_push_deliveries(p_limit integer default 16)
returns table (delivery_id uuid, lease_id uuid)
language plpgsql security definer set search_path = '' as $$
begin
  perform private.generate_shift_reminders();

  update private.push_deliveries d
  set state = 'skipped', claim_id = null, finished_at = now(),
      result_code = case when j.cancelled_at is not null then 'cancelled' else 'expired' end
  from private.push_jobs j
  where j.id = d.job_id and d.state = 'pending' and d.next_attempt_at <= now()
    and (j.cancelled_at is not null or j.expires_at <= now());

  insert into private.push_deliveries(job_id, device_id)
  select j.id, d.device_id
  from private.deliverable_push_jobs j join private.push_devices d on d.user_id = j.rider_id
  on conflict (job_id, device_id) do nothing;

  return query
  with batch as (
    select d.id
    from private.push_deliveries d
    join private.deliverable_push_jobs j on j.id = d.job_id
    join private.push_devices p on p.device_id = d.device_id and p.user_id = j.rider_id
    where d.state = 'pending' and d.next_attempt_at <= now()
    order by d.next_attempt_at, d.id
    limit greatest(1, least(coalesce(p_limit, 16), 32))
    for update of d skip locked
  )
  update private.push_deliveries d
  set claim_id = gen_random_uuid(), next_attempt_at = now() + interval '2 minutes',
      attempt_count = d.attempt_count + 1
  from batch where d.id = batch.id
  returning d.id, d.claim_id;
end;
$$;

revoke all on function private.queue_shift_push(), private.generate_shift_reminders(timestamptz) from public, anon, authenticated;

revoke all on function public.admin_publish_shifts(date, date, uuid) from public, anon, authenticated;
grant execute on function public.admin_publish_shifts(date, date, uuid) to authenticated;
