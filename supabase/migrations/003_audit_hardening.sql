-- Audit hardening migration:
-- 1. Admin-only RPC `admin_close_submission(p_candidate_id)` so admins can close out
--    expired in-progress candidates (banking active time up to expiry, clamping submitted_at
--    to least(now(), access_expires_at) so Elapsed is never artificially inflated) for
--    auto-scoring and competition ranking.
-- 2. Reclaim DB storage from unused derived/untrusted columns (`rich_text_html`,
--    `rich_text_plain`, `diagram_png`) while keeping the nullable columns for compatibility.
-- Idempotent: safe to re-run after 001_init.sql and 002_hardening_triggers.sql.

-- ---------------------------------------------------------------------------
-- 0. Clean up legacy 1-arg `_bank_active_time(candidates)` overload if present
--    (prevents 42725 ambiguity with `_bank_active_time(candidates, timestamptz default now())`
--     when `heartbeat()` or `submit_assessment()` invokes `_bank_active_time(c)`).
-- ---------------------------------------------------------------------------
drop function if exists public._bank_active_time(public.candidates);

-- ---------------------------------------------------------------------------
-- 1. Admin close-out RPC for expired or in-progress candidates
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

revoke all on function public.admin_close_submission(uuid) from public, anon;
grant execute on function public.admin_close_submission(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Reclaim storage from unused client-derived answer blobs
--    ReviewPage & Word export always render from `rich_text_json` and `diagram_scene`.
-- ---------------------------------------------------------------------------
update public.answers
   set rich_text_html  = null,
       rich_text_plain = null,
       diagram_png     = null
 where rich_text_html  is not null
    or rich_text_plain is not null
    or diagram_png     is not null;
