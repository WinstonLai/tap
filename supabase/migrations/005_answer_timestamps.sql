-- Server-authoritative first-saved timestamp (`created_at`) on public.answers.
-- Keeps legacy pre-migration rows NULL so historical answers do not receive a fabricated creation time.
-- Idempotent: safe to re-run after 001_init.sql .. 004_audit_hardening_v2.sql.

alter table public.answers
  add column if not exists created_at timestamptz;

create or replace function public.answers_server_created_at() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
  else
    -- Preserve original server-stamped created_at (including NULL on legacy rows);
    -- candidates cannot spoof or alter created_at on UPDATE / UPSERT.
    new.created_at := old.created_at;
  end if;
  return new;
end $$;

drop trigger if exists answers_server_created_at on public.answers;
create trigger answers_server_created_at
  before insert or update on public.answers
  for each row execute function public.answers_server_created_at();
