-- Healthy 365 Tech Assessment Portal — 003: Answer Limits & Integrity Triggers.
-- Enforces per-row size & score constraints, strips deprecated client-derived answer blobs,
-- caps total stored answers at 15 MB per candidate (~20 candidates on Supabase 500 MB free tier),
-- stamps server-authoritative timestamps (started_at, created_at, updated_at), and guards
-- against cascading deletes of questions that already have candidate answers or reviewer marks.
-- Idempotent: safe to re-run after 001_schema_rls_and_storage.sql and 002_timer_and_submission_rpcs.sql.

-- ---------------------------------------------------------------------------
-- 1. Per-row answer size caps, inline-PNG format check & non-negative marks
-- ---------------------------------------------------------------------------
do $$ begin
  alter table public.answers drop constraint if exists answers_size_limits;
  alter table public.answers add constraint answers_size_limits check (
    coalesce(octet_length(rich_text_html), 0)       <= 1000000 and
    coalesce(octet_length(rich_text_plain), 0)      <= 500000  and
    coalesce(octet_length(code), 0)                 <= 200000  and
    coalesce(octet_length(rich_text_json::text), 0) <= 2000000 and
    coalesce(octet_length(diagram_scene::text), 0)  <= 15000000
  ) not valid;
end $$;

do $$ begin
  alter table public.answers drop constraint if exists answers_diagram_png_format;
  alter table public.answers add constraint answers_diagram_png_format check (
    diagram_png is null
    or (
      left(diagram_png, 22) = 'data:image/png;base64,'
      and octet_length(diagram_png) <= 6000000
      and substring(diagram_png from 23) ~ '^[A-Za-z0-9+/=]+$'
    )
  ) not valid;
end $$;

do $$ begin
  alter table public.marks drop constraint if exists marks_non_negative_scores;
  alter table public.marks add constraint marks_non_negative_scores check (
    (auto_score is null or auto_score >= 0) and
    (final_score is null or final_score >= 0)
  ) not valid;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Strip deprecated client-derived columns on public.answers & reclaim legacy blobs
--    ReviewPage & Word export always render from `rich_text_json` and `diagram_scene`.
--    Trigger name starts with `answers_clear_` so it runs alphabetically BEFORE
--    `answers_enforce_total_cap`.
-- ---------------------------------------------------------------------------
create or replace function public.answers_clear_deprecated_derived() returns trigger
language plpgsql set search_path = public as $$
begin
  new.rich_text_html  := null;
  new.rich_text_plain := null;
  new.diagram_png     := null;
  return new;
end $$;

drop trigger if exists answers_clear_deprecated_derived on public.answers;
create trigger answers_clear_deprecated_derived
  before insert or update on public.answers
  for each row execute function public.answers_clear_deprecated_derived();

update public.answers
   set rich_text_html  = null,
       rich_text_plain = null,
       diagram_png     = null
 where rich_text_html  is not null
    or rich_text_plain is not null
    or diagram_png     is not null;

-- ---------------------------------------------------------------------------
-- 3. 15 MB per-candidate total stored answers cap (20 candidates ≈ 300 MB max)
--    Uses deterministic uncompressed octet_length identically on NEW, OLD, and
--    stored rows (avoiding pg_column_size TOAST compression mismatches).
-- ---------------------------------------------------------------------------
create or replace function public._answer_row_bytes(
  p_rich_text_json jsonb,
  p_rich_text_html text,
  p_rich_text_plain text,
  p_code text,
  p_diagram_scene jsonb,
  p_diagram_png text
) returns bigint
language sql immutable set search_path = public as $$
  select coalesce(octet_length(p_rich_text_json::text), 0)
       + coalesce(octet_length(p_rich_text_html), 0)
       + coalesce(octet_length(p_rich_text_plain), 0)
       + coalesce(octet_length(p_code), 0)
       + coalesce(octet_length(p_diagram_scene::text), 0)
       + coalesce(octet_length(p_diagram_png), 0);
$$;

create or replace function public.answers_enforce_total_cap() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  cap constant bigint := 15000000;
  new_size bigint;
  old_size bigint := 0;
  others   bigint;
begin
  perform pg_advisory_xact_lock(hashtext(new.candidate_id::text));

  new_size := public._answer_row_bytes(
    new.rich_text_json, new.rich_text_html, new.rich_text_plain,
    new.code, new.diagram_scene, new.diagram_png
  );

  if tg_op = 'UPDATE' then
    old_size := public._answer_row_bytes(
      old.rich_text_json, old.rich_text_html, old.rich_text_plain,
      old.code, old.diagram_scene, old.diagram_png
    );
  end if;

  select coalesce(sum(
           public._answer_row_bytes(
             a.rich_text_json, a.rich_text_html, a.rich_text_plain,
             a.code, a.diagram_scene, a.diagram_png
           )
         ), 0)
    into others
    from public.answers a
   where a.candidate_id = new.candidate_id
     and (tg_op = 'INSERT' or a.question_id <> old.question_id);

  if others + new_size > cap and new_size > old_size then
    raise exception 'answers_total_size_limit: this candidate''s answers exceed the % MB total storage limit',
      cap / 1000000
      using errcode = 'check_violation';
  end if;
  return new;
end $$;

drop trigger if exists answers_enforce_total_cap on public.answers;
create trigger answers_enforce_total_cap
  before insert or update on public.answers
  for each row execute function public.answers_enforce_total_cap();

-- ---------------------------------------------------------------------------
-- 4. Server-authoritative timestamps & candidate started_at transition
-- ---------------------------------------------------------------------------
-- Stamp candidates.started_at on the first answer write (tamper-resistant Elapsed)
create or replace function public.answers_mark_started() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.candidates
     set started_at = coalesce(started_at, now()),
         status     = case when status = 'not_started' then 'in_progress' else status end
   where id = new.candidate_id
     and (started_at is null or status = 'not_started');
  return new;
end $$;

drop trigger if exists answers_mark_started on public.answers;
create trigger answers_mark_started
  after insert or update on public.answers
  for each row execute function public.answers_mark_started();

-- Stamp immutable answers.created_at on INSERT; preserve original value (incl. NULL on legacy rows) on UPDATE
create or replace function public.answers_server_created_at() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
  else
    new.created_at := old.created_at;
  end if;
  return new;
end $$;

drop trigger if exists answers_server_created_at on public.answers;
create trigger answers_server_created_at
  before insert or update on public.answers
  for each row execute function public.answers_server_created_at();

-- Always stamp answers.updated_at on the server
create or replace function public.answers_server_updated_at() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists answers_server_updated_at on public.answers;
create trigger answers_server_updated_at
  before insert or update on public.answers
  for each row execute function public.answers_server_updated_at();

-- Touch assessments.updated_at on update
create or replace function public.assessments_touch_updated_at() returns trigger
language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists assessments_touch_updated_at on public.assessments;
create trigger assessments_touch_updated_at
  before update on public.assessments
  for each row execute function public.assessments_touch_updated_at();

-- ---------------------------------------------------------------------------
-- 5. Guard against dropping questions that already have candidate answers or reviewer marks
-- ---------------------------------------------------------------------------
create or replace function public.questions_protect_referenced_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if exists (
    select 1 from public.answers
    where assessment_id = old.assessment_id and question_id = old.id
  ) or exists (
    select 1 from public.marks
    where assessment_id = old.assessment_id and question_id = old.id
      and (final_score is not null or reviewer_comment is not null)
  ) then
    raise exception 'Cannot delete question % because candidates have answers or reviewer marks for it. Clone the assessment variation instead.', old.id
      using errcode = 'foreign_key_violation';
  end if;
  return old;
end $$;

drop trigger if exists questions_protect_referenced_delete on public.questions;
create trigger questions_protect_referenced_delete
  before delete on public.questions
  for each row execute function public.questions_protect_referenced_delete();
