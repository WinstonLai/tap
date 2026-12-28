-- Healthy 365 Tech Assessment Portal — 002: Timer & Submission RPCs.
-- Server-authoritative RPCs for candidate active-time tracking, scheduled-start
-- countdowns, candidate submission, and admin close-out of expired in-progress attempts.
-- Idempotent: safe to re-run after 001_schema_rls_and_storage.sql.

-- ---------------------------------------------------------------------------
-- Internal active-time banking helper
-- ---------------------------------------------------------------------------
-- Drop legacy 1-arg overload so 1-arg calls unambiguously resolve to the 2-arg default version
-- (prevents 42725 ambiguity when heartbeat() or submit_assessment() invokes _bank_active_time(c)).
drop function if exists public._bank_active_time(public.candidates);

create or replace function public._bank_active_time(c public.candidates, p_now timestamptz default now()) returns integer
language plpgsql stable set search_path = public as $$
declare delta numeric;
begin
  if c.last_heartbeat_at is null then return c.active_seconds; end if;
  delta := extract(epoch from (p_now - c.last_heartbeat_at));
  -- Ignore sub-second deltas to prevent rapid-call rounding inflation; cap gap at 90s
  if delta >= 1 and delta <= 90 then
    return c.active_seconds + round(delta)::integer;
  end if;
  return c.active_seconds;
end $$;

-- ---------------------------------------------------------------------------
-- Candidate timer & submission RPCs
-- ---------------------------------------------------------------------------
create or replace function public.heartbeat() returns public.candidates
language plpgsql security definer set search_path = public as $$
declare c public.candidates;
begin
  select * into c from public.candidates where id = auth.uid() for update;
  if not found then raise exception 'Not a candidate account'; end if;
  if not c.is_active or now() >= c.access_expires_at then
    raise exception 'ACCESS_EXPIRED';
  end if;
  if c.status = 'submitted' then return c; end if;
  if not exists (
    select 1 from public.assessments a
    where a.id = c.assessment_id and a.status = 'published'
  ) then
    raise exception 'ASSESSMENT_UNAVAILABLE';
  end if;
  if c.access_starts_at is not null and now() < c.access_starts_at then
    raise exception 'ACCESS_NOT_STARTED';
  end if;

  update public.candidates set
    active_seconds    = public._bank_active_time(c),
    last_heartbeat_at = now(),
    started_at        = coalesce(started_at, now()),
    status            = 'in_progress'
  where id = c.id
  returning * into c;
  return c;
end $$;

create or replace function public.pause_timer() returns public.candidates
language plpgsql security definer set search_path = public as $$
declare
  c public.candidates;
  effective_now timestamptz;
begin
  select * into c from public.candidates where id = auth.uid() for update;
  if not found then raise exception 'Not a candidate account'; end if;
  if c.status = 'submitted' or not c.is_active then return c; end if;

  effective_now := least(now(), c.access_expires_at);

  update public.candidates set
    active_seconds    = public._bank_active_time(c, effective_now),
    last_heartbeat_at = null
  where id = c.id
  returning * into c;
  return c;
end $$;

create or replace function public.submit_assessment() returns public.candidates
language plpgsql security definer set search_path = public as $$
declare c public.candidates;
begin
  select * into c from public.candidates where id = auth.uid() for update;
  if not found then raise exception 'Not a candidate account'; end if;
  if not c.is_active or now() >= c.access_expires_at then
    raise exception 'ACCESS_EXPIRED';
  end if;
  if c.status = 'submitted' then return c; end if;
  if not exists (
    select 1 from public.assessments a
    where a.id = c.assessment_id and a.status = 'published'
  ) then
    raise exception 'ASSESSMENT_UNAVAILABLE';
  end if;
  if c.access_starts_at is not null and now() < c.access_starts_at then
    raise exception 'ACCESS_NOT_STARTED';
  end if;

  update public.candidates set
    active_seconds    = public._bank_active_time(c),
    last_heartbeat_at = null,
    started_at        = coalesce(started_at, now()),
    status            = 'submitted',
    submitted_at      = now()
  where id = c.id
  returning * into c;
  return c;
end $$;

create or replace function public.seconds_until_start() returns integer
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select greatest(0, ceil(extract(epoch from (access_starts_at - now()))))::integer
       from public.candidates where id = auth.uid()),
    0);
$$;

-- ---------------------------------------------------------------------------
-- Admin close-out RPC for expired or in-progress candidates
-- Banks active time up to expiry and clamps submitted_at to least(now(), access_expires_at)
-- so Elapsed time is never artificially inflated when closing out expired attempts for scoring.
-- ---------------------------------------------------------------------------
create or replace function public.admin_close_submission(p_candidate_id uuid) returns public.candidates
language plpgsql security definer set search_path = public as $$
declare
  c public.candidates;
  effective_now timestamptz;
  effective_started timestamptz;
  effective_submitted timestamptz;
begin
  if not public.is_admin() then
    raise exception 'Admin access required';
  end if;

  select * into c from public.candidates where id = p_candidate_id for update;
  if not found then
    raise exception 'Candidate not found';
  end if;
  if c.status = 'submitted' then
    return c;
  end if;

  effective_now := least(now(), c.access_expires_at);
  effective_started := coalesce(c.started_at, effective_now);
  effective_submitted := greatest(effective_started, effective_now);

  update public.candidates set
    active_seconds    = public._bank_active_time(c, effective_now),
    last_heartbeat_at = null,
    started_at        = effective_started,
    status            = 'submitted',
    submitted_at      = effective_submitted
  where id = c.id
  returning * into c;

  return c;
end $$;

-- ---------------------------------------------------------------------------
-- RPC execute grants
-- ---------------------------------------------------------------------------
revoke all on function public._bank_active_time(public.candidates, timestamptz) from public, anon;
revoke all on function public.heartbeat()                                        from public, anon;
revoke all on function public.pause_timer()                                      from public, anon;
revoke all on function public.submit_assessment()                                from public, anon;
revoke all on function public.seconds_until_start()                              from public, anon;
revoke all on function public.admin_close_submission(uuid)                       from public, anon;

grant execute on function public.heartbeat()                  to authenticated;
grant execute on function public.pause_timer()                to authenticated;
grant execute on function public.submit_assessment()          to authenticated;
grant execute on function public.seconds_until_start()        to authenticated;
grant execute on function public.admin_close_submission(uuid) to authenticated;
