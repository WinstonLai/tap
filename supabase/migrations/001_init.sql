-- Healthy 365 Tech Assessment Portal — Multi-Variation Schema, RLS, RPCs & Storage Policies.
-- Idempotent: safe to re-run in the Supabase SQL Editor.

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
do $$ begin
  create type public.candidate_status as enum ('not_started', 'in_progress', 'submitted');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.answer_type as enum ('rich_text', 'code', 'diagram_plus_text');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.assessment_status as enum ('draft', 'published', 'archived');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists public.admins (
  user_id    uuid primary key references auth.users on delete cascade,
  email      text not null,
  created_at timestamptz not null default now()
);

-- Assessment variations (one per recruitment batch / cycle variation)
create table if not exists public.assessments (
  id                uuid primary key default gen_random_uuid(),
  slug              text not null unique,
  cycle_name        text not null,
  title             text not null,
  intro_md          text not null,
  domain_modules    text[] not null default '{}',
  sample_data_path  text,                         -- object path in private `assessment-data` bucket
  sample_data_files jsonb not null default '[]'::jsonb, -- candidate-safe manifest: [{ filename, rows, description }]
  status            public.assessment_status not null default 'draft',
  total_marks       numeric not null default 100 check (total_marks > 0),
  created_by        uuid references auth.users on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Admin-only AI generation logs & ground-truth data anomaly manifest (NEVER readable by candidates)
create table if not exists public.assessment_generation_logs (
  id                uuid primary key default gen_random_uuid(),
  assessment_id     uuid not null references public.assessments on delete cascade,
  provider          text not null,                -- 'gemini' | 'openai' | 'anthropic' | 'manual'
  model             text not null,
  variation_theme   text not null,
  difficulty        text not null default 'intern',
  seed              integer not null default 1,
  dataset_spec      jsonb not null default '{}'::jsonb,
  anomaly_manifest  jsonb not null default '[]'::jsonb,
  validation_report jsonb not null default '{}'::jsonb,
  created_by        uuid references auth.users on delete set null,
  created_at        timestamptz not null default now()
);

-- Questions scoped per assessment variation
create table if not exists public.questions (
  assessment_id uuid not null references public.assessments on delete cascade,
  id            text not null,                    -- 'A1', 'B2', ...
  section       text not null,                    -- 'A'
  section_title text not null,
  sort_order    integer not null,
  title         text not null,
  prompt_md     text not null,
  answer_type   public.answer_type not null,
  max_score     numeric not null check (max_score >= 0),
  primary key (assessment_id, id)
);

-- Candidates assigned to a specific assessment variation
create table if not exists public.candidates (
  id                 uuid primary key references auth.users on delete cascade,
  assessment_id      uuid not null references public.assessments on delete restrict,
  email              text not null unique,
  full_name          text,
  access_starts_at   timestamptz,
  access_expires_at  timestamptz not null,
  is_active          boolean not null default true,
  status             public.candidate_status not null default 'not_started',
  started_at         timestamptz,
  submitted_at       timestamptz,
  active_seconds     integer not null default 0,
  last_heartbeat_at  timestamptz,
  password_issued_at timestamptz,
  created_by         uuid references auth.users on delete set null,
  created_at         timestamptz not null default now(),
  unique (id, assessment_id),
  constraint candidates_access_window check (access_starts_at is null or access_starts_at < access_expires_at)
);

-- Answers with compound FKs ensuring candidates can only ever answer questions from their own variation
create table if not exists public.answers (
  candidate_id    uuid not null,
  assessment_id   uuid not null,
  question_id     text not null,
  rich_text_json  jsonb,
  rich_text_html  text,
  rich_text_plain text,
  code            text,
  code_language   text not null default 'sql' check (code_language in ('sql', 'pyspark')),
  diagram_scene   jsonb,
  diagram_png     text,                           -- data:image/png;base64,... snapshot for review/export
  updated_at      timestamptz not null default now(),
  primary key (candidate_id, question_id),
  foreign key (candidate_id, assessment_id) references public.candidates (id, assessment_id) on delete cascade,
  foreign key (assessment_id, question_id) references public.questions (assessment_id, id) on delete cascade
);

-- Admin-only: model answers and keyword rubric per variation
create table if not exists public.answer_key (
  assessment_id   uuid not null,
  question_id     text not null,
  model_answer_md text not null,
  rubric          jsonb not null default '[]'::jsonb,
  primary key (assessment_id, question_id),
  foreign key (assessment_id, question_id) references public.questions (assessment_id, id) on delete cascade
);

-- Admin-only: marks per candidate per question
create table if not exists public.marks (
  candidate_id     uuid not null,
  assessment_id    uuid not null,
  question_id      text not null,
  auto_score       numeric,
  rubric_hits      jsonb,
  final_score      numeric,
  reviewer_comment text,
  reviewed_by      uuid references auth.users on delete set null,
  reviewed_at      timestamptz,
  primary key (candidate_id, question_id),
  foreign key (candidate_id, assessment_id) references public.candidates (id, assessment_id) on delete cascade,
  foreign key (assessment_id, question_id) references public.questions (assessment_id, id) on delete cascade
);

create index if not exists idx_candidates_assessment on public.candidates (assessment_id);
create index if not exists idx_questions_assessment_order on public.questions (assessment_id, sort_order);
create index if not exists idx_answers_assessment on public.answers (assessment_id, candidate_id);
create index if not exists idx_marks_assessment on public.marks (assessment_id, candidate_id);
create index if not exists idx_gen_logs_assessment on public.assessment_generation_logs (assessment_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Helper predicates (security definer so RLS policies stay fast & non-recursive)
-- ---------------------------------------------------------------------------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

create or replace function public.candidate_assessment_id() returns uuid
language sql stable security definer set search_path = public as $$
  select assessment_id from public.candidates where id = auth.uid();
$$;

create or replace function public.candidate_has_access() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.candidates c
    join public.assessments a on a.id = c.assessment_id
    where c.id = auth.uid()
      and c.is_active
      and c.status <> 'submitted'
      and a.status = 'published'
      and now() < c.access_expires_at
      and (c.access_starts_at is null or now() >= c.access_starts_at)
  );
$$;

create or replace function public.candidate_can_edit() returns boolean
language sql stable security definer set search_path = public as $$
  select public.candidate_has_access();
$$;

-- ---------------------------------------------------------------------------
-- Row-Level Security
-- ---------------------------------------------------------------------------
alter table public.admins                     enable row level security;
alter table public.assessments                enable row level security;
alter table public.assessment_generation_logs enable row level security;
alter table public.questions                  enable row level security;
alter table public.candidates                 enable row level security;
alter table public.answers                    enable row level security;
alter table public.answer_key                 enable row level security;
alter table public.marks                      enable row level security;

-- admins: users can read their own row to check admin role; admins can read all
drop policy if exists admins_select on public.admins;
create policy admins_select on public.admins for select
  using (user_id = auth.uid() or public.is_admin());

-- assessments: admins full; candidates read ONLY their own published assessment while access is valid
drop policy if exists assessments_admin on public.assessments;
create policy assessments_admin on public.assessments for all
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists assessments_candidate_read on public.assessments;
create policy assessments_candidate_read on public.assessments for select
  using (
    id = public.candidate_assessment_id()
    and status = 'published'
    and public.candidate_has_access()
  );

-- assessment_generation_logs: strictly admin-only (contains anomaly ground truth)
drop policy if exists gen_logs_admin on public.assessment_generation_logs;
create policy gen_logs_admin on public.assessment_generation_logs for all
  using (public.is_admin()) with check (public.is_admin());

-- questions: admins full; candidates read ONLY their assigned variation's questions while access is valid
drop policy if exists questions_admin on public.questions;
create policy questions_admin on public.questions for all
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists questions_candidate_read on public.questions;
create policy questions_candidate_read on public.questions for select
  using (
    assessment_id = public.candidate_assessment_id()
    and public.candidate_has_access()
    and exists (
      select 1 from public.assessments a
      where a.id = questions.assessment_id and a.status = 'published'
    )
  );

-- candidates: admins full; candidates can only SELECT their own row (timer/status change only via RPCs)
drop policy if exists candidates_admin on public.candidates;
create policy candidates_admin on public.candidates for all
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists candidates_self_read on public.candidates;
create policy candidates_self_read on public.candidates for select
  using (id = auth.uid());

-- answers: admins full; candidates read own rows, write own rows only while candidate_can_edit()
drop policy if exists answers_admin on public.answers;
create policy answers_admin on public.answers for all
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists answers_candidate_read on public.answers;
create policy answers_candidate_read on public.answers for select
  using (
    candidate_id = auth.uid()
    and assessment_id = public.candidate_assessment_id()
    and public.candidate_can_edit()
  );

drop policy if exists answers_candidate_insert on public.answers;
create policy answers_candidate_insert on public.answers for insert
  with check (
    candidate_id = auth.uid()
    and assessment_id = public.candidate_assessment_id()
    and public.candidate_can_edit()
  );

drop policy if exists answers_candidate_update on public.answers;
create policy answers_candidate_update on public.answers for update
  using (
    candidate_id = auth.uid()
    and assessment_id = public.candidate_assessment_id()
    and public.candidate_can_edit()
  )
  with check (
    candidate_id = auth.uid()
    and assessment_id = public.candidate_assessment_id()
    and public.candidate_can_edit()
  );

-- answer_key & marks: strictly admin-only
drop policy if exists answer_key_admin on public.answer_key;
create policy answer_key_admin on public.answer_key for all
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists marks_admin on public.marks;
create policy marks_admin on public.marks for all
  using (public.is_admin()) with check (public.is_admin());

-- Explicit table grants (newer Supabase Postgres 17+ projects no longer grant
-- CRUD on postgres-created tables to authenticated/service_role by default;
-- anon intentionally keeps zero table access, and RLS enforces all row rules).
grant select on public.admins to authenticated;
grant select, insert, update, delete on
  public.assessments,
  public.assessment_generation_logs,
  public.questions,
  public.candidates,
  public.answers,
  public.answer_key,
  public.marks
to authenticated;
grant all on
  public.admins,
  public.assessments,
  public.assessment_generation_logs,
  public.questions,
  public.candidates,
  public.answers,
  public.answer_key,
  public.marks
to service_role;

-- ---------------------------------------------------------------------------
-- Active-time tracking & scheduled-start RPCs (server-authoritative)
-- ---------------------------------------------------------------------------
-- Drop legacy 1-arg overload so 1-arg calls unambiguously resolve to the 2-arg default version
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

revoke all on function public._bank_active_time(public.candidates, timestamptz) from public, anon;
revoke all on function public.heartbeat()           from public, anon;
revoke all on function public.pause_timer()       from public, anon;
revoke all on function public.submit_assessment() from public, anon;
revoke all on function public.seconds_until_start() from public, anon;
grant execute on function public.heartbeat()           to authenticated;
grant execute on function public.pause_timer()       to authenticated;
grant execute on function public.submit_assessment() to authenticated;
grant execute on function public.seconds_until_start() to authenticated;

-- ---------------------------------------------------------------------------
-- Storage: private bucket for variation sample-data ZIPs (per-variation RLS!)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('assessment-data', 'assessment-data', false)
on conflict (id) do nothing;

drop policy if exists assessment_data_read on storage.objects;
create policy assessment_data_read on storage.objects for select
  using (
    bucket_id = 'assessment-data'
    and (
      public.is_admin()
      or (
        public.candidate_has_access()
        and exists (
          select 1
          from public.candidates c
          join public.assessments a on a.id = c.assessment_id
          where c.id = auth.uid()
            and a.status = 'published'
            and a.sample_data_path = storage.objects.name
        )
      )
    )
  );

drop policy if exists assessment_data_admin_write on storage.objects;
create policy assessment_data_admin_write on storage.objects for all
  using (bucket_id = 'assessment-data' and public.is_admin())
  with check (bucket_id = 'assessment-data' and public.is_admin());
