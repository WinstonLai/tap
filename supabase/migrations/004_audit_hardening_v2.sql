-- Audit hardening v2 migration:
-- 1. Enforce server-side stripping of deprecated/untrusted client-derived answer columns
--    (`rich_text_html`, `rich_text_plain`, `diagram_png`) on every INSERT/UPDATE so candidates
--    cannot repopulate unused blobs or burn DB storage via PostgREST.
-- 2. Enforce safe slug format on `public.assessments` (prevents path traversal characters in
--    storage object paths built from `assessments.slug`).
-- 3. Restrict direct RPC execution of internal RLS helper predicates from `anon`/`PUBLIC`
--    (while keeping `authenticated` execute grants required by RLS policy evaluation).
-- Idempotent: safe to re-run after 001_init.sql, 002_hardening_triggers.sql, and 003_audit_hardening.sql.

-- ---------------------------------------------------------------------------
-- 1. Strip deprecated derived columns on public.answers BEFORE write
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

-- ---------------------------------------------------------------------------
-- 2. Enforce safe slug characters on public.assessments
-- ---------------------------------------------------------------------------
do $$ begin
  alter table public.assessments drop constraint if exists assessments_slug_format;
  alter table public.assessments add constraint assessments_slug_format check (
    slug ~ '^[a-z0-9][a-z0-9_-]{0,120}$'
  ) not valid;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Revoke anon/PUBLIC execute on internal RLS helper predicates
-- ---------------------------------------------------------------------------
revoke all on function public.is_admin()                from public, anon;
revoke all on function public.candidate_assessment_id() from public, anon;
revoke all on function public.candidate_has_access()    from public, anon;
revoke all on function public.candidate_can_edit()      from public, anon;

grant execute on function public.is_admin()                to authenticated;
grant execute on function public.candidate_assessment_id() to authenticated;
grant execute on function public.candidate_has_access()    to authenticated;
grant execute on function public.candidate_can_edit()      to authenticated;
