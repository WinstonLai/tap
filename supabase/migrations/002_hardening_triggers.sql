-- Hardening constraints and server-authoritative triggers.
-- Consolidates answer size limits, inline-PNG validation, server-stamped started_at & updated_at,
-- 15 MB per-candidate total storage cap (sized for ~20 candidates on Supabase 500 MB free tier),
-- and protection against cascading deletes of questions that already have candidate answers/marks.
-- Idempotent: safe to re-run after 001_init.sql.

-- ---------------------------------------------------------------------------
-- 1. Per-row answer size caps & inline-PNG format check
-- ---------------------------------------------------------------------------
do $$ begin
  alter table public.answers add constraint answers_size_limits check (
    coalesce(length(rich_text_html), 0)             <= 1000000 and
    coalesce(length(rich_text_plain), 0)            <= 500000  and
    coalesce(length(code), 0)                       <= 200000  and
    coalesce(octet_length(rich_text_json::text), 0) <= 2000000 and
    coalesce(octet_length(diagram_scene::text), 0)  <= 20000000
  ) not valid;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.answers add constraint answers_diagram_png_format check (
    diagram_png is null
    or (left(diagram_png, 22) = 'data:image/png;base64,' and length(diagram_png) <= 6000000)
  ) not valid;
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- 2. Stamp candidates.started_at on the first answer write (tamper-resistant Elapsed)
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 3. Always stamp answers.updated_at on the server
-- ---------------------------------------------------------------------------
create or replace function public.answers_server_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists answers_server_updated_at on public.answers;
create trigger answers_server_updated_at
  before insert or update on public.answers
  for each row execute function public.answers_server_updated_at();

-- ---------------------------------------------------------------------------
-- 4. 15 MB per-candidate total stored answers cap (20 candidates ≈ 300 MB max)
-- ---------------------------------------------------------------------------
create or replace function public.answers_enforce_total_cap() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  cap constant bigint := 15000000;
  new_size bigint;
  old_size bigint := 0;
  others   bigint;
begin
  perform pg_advisory_xact_lock(hashtext(new.candidate_id::text));

  new_size := coalesce(pg_column_size(new.rich_text_json), 0) + coalesce(pg_column_size(new.rich_text_html), 0)
            + coalesce(pg_column_size(new.rich_text_plain), 0) + coalesce(pg_column_size(new.code), 0)
            + coalesce(pg_column_size(new.diagram_scene), 0) + coalesce(pg_column_size(new.diagram_png), 0);

  if tg_op = 'UPDATE' then
    old_size := coalesce(pg_column_size(old.rich_text_json), 0) + coalesce(pg_column_size(old.rich_text_html), 0)
              + coalesce(pg_column_size(old.rich_text_plain), 0) + coalesce(pg_column_size(old.code), 0)
              + coalesce(pg_column_size(old.diagram_scene), 0) + coalesce(pg_column_size(old.diagram_png), 0);
  end if;

  select coalesce(sum(
           coalesce(pg_column_size(a.rich_text_json), 0) + coalesce(pg_column_size(a.rich_text_html), 0)
         + coalesce(pg_column_size(a.rich_text_plain), 0) + coalesce(pg_column_size(a.code), 0)
         + coalesce(pg_column_size(a.diagram_scene), 0) + coalesce(pg_column_size(a.diagram_png), 0)), 0)
    into others
    from public.answers a
   where a.candidate_id = new.candidate_id and a.question_id <> new.question_id;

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
-- 5. Touch assessments.updated_at & guard against dropping answered questions
-- ---------------------------------------------------------------------------
create or replace function public.assessments_touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists assessments_touch_updated_at on public.assessments;
create trigger assessments_touch_updated_at
  before update on public.assessments
  for each row execute function public.assessments_touch_updated_at();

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
