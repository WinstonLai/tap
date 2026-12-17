-- Self-contained RLS & RPC smoke test suite for Healthy 365 Tech Assessment Portal.
-- Run in Supabase SQL Editor or via `psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_rpc_smoke.sql`.
-- Wrapped in BEGIN ... ROLLBACK so no test rows persist.

begin;

do $$
declare
  v_admin_id uuid := '11111111-1111-4111-8111-111111111111';
  v_cand1_id uuid := '22222222-2222-4222-8222-222222222222';
  v_cand2_id uuid := '33333333-3333-4333-8333-333333333333';
  v_assess1  uuid;
  v_assess2  uuid;
  v_cnt      integer;
  v_err      text;
  v_cand     public.candidates;
  v_expiry   timestamptz;
  v_ans      public.answers;
  v_orig_ts  timestamptz;
begin
  -- 1. Seed synthetic auth users, admin, two published variations, and two candidates
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
  values
    (v_admin_id, 'smoke-admin@example.test', '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated', now(), now()),
    (v_cand1_id, 'smoke-cand1@example.test', '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated', now(), now()),
    (v_cand2_id, 'smoke-cand2@example.test', '{}'::jsonb, '{}'::jsonb, 'authenticated', 'authenticated', now(), now());

  insert into public.admins (user_id, email) values (v_admin_id, 'smoke-admin@example.test');

  insert into public.assessments (slug, cycle_name, title, intro_md, status, total_marks)
  values ('smoke-v1', 'Smoke-1', 'Smoke Variation 1', 'Intro 1', 'published', 100)
  returning id into v_assess1;

  insert into public.assessments (slug, cycle_name, title, intro_md, status, total_marks)
  values ('smoke-v2', 'Smoke-2', 'Smoke Variation 2', 'Intro 2', 'published', 100)
  returning id into v_assess2;

  insert into public.questions (assessment_id, id, section, section_title, sort_order, title, prompt_md, answer_type, max_score)
  values
    (v_assess1, 'A1', 'A', 'Section A', 1, 'Q1 V1', 'Prompt 1', 'rich_text', 100),
    (v_assess2, 'A1', 'A', 'Section A', 1, 'Q1 V2', 'Prompt 2', 'rich_text', 100);

  insert into public.answer_key (assessment_id, question_id, model_answer_md, rubric)
  values
    (v_assess1, 'A1', 'Secret Model 1', '[{"id":"A1-1","label":"L","points":100,"patterns":["x"],"match":"any","source":"text"}]'::jsonb),
    (v_assess2, 'A1', 'Secret Model 2', '[{"id":"A1-1","label":"L","points":100,"patterns":["y"],"match":"any","source":"text"}]'::jsonb);

  insert into public.assessment_generation_logs (assessment_id, provider, model, variation_theme, anomaly_manifest)
  values (v_assess1, 'manual', 'smoke', 'Smoke', '[{"table":"users.csv","code":"DUP","injectedCount":2}]'::jsonb);

  insert into public.candidates (id, assessment_id, email, full_name, access_expires_at)
  values
    (v_cand1_id, v_assess1, 'smoke-cand1@example.test', 'Smoke Cand 1', now() + interval '2 hours'),
    (v_cand2_id, v_assess2, 'smoke-cand2@example.test', 'Smoke Cand 2', now() + interval '2 hours');

  -- 2. Impersonate Candidate 1
  perform set_config('request.jwt.claims', json_build_object('sub', v_cand1_id, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  -- Admin-only tables must return 0 rows for candidates
  select count(*) into v_cnt from public.answer_key;
  if v_cnt <> 0 then raise exception 'FAIL: candidate could read answer_key (% rows)', v_cnt; end if;

  select count(*) into v_cnt from public.assessment_generation_logs;
  if v_cnt <> 0 then raise exception 'FAIL: candidate could read assessment_generation_logs (% rows)', v_cnt; end if;

  select count(*) into v_cnt from public.marks;
  if v_cnt <> 0 then raise exception 'FAIL: candidate could read marks (% rows)', v_cnt; end if;

  -- Variation isolation: Candidate 1 sees only Variation 1's questions
  select count(*) into v_cnt from public.questions where assessment_id = v_assess1;
  if v_cnt <> 1 then raise exception 'FAIL: candidate should see own variation questions (got %)', v_cnt; end if;

  select count(*) into v_cnt from public.questions where assessment_id = v_assess2;
  if v_cnt <> 0 then raise exception 'FAIL: candidate saw another variation''s questions (% rows)', v_cnt; end if;

  -- Cross-variation answer insert must fail
  begin
    insert into public.answers (candidate_id, assessment_id, question_id, code)
    values (v_cand1_id, v_assess2, 'A1', 'select 1');
    raise exception 'FAIL: cross-variation answer insert unexpectedly succeeded';
  exception when others then
    null;
  end;

  -- Own-variation answer insert succeeds, strips deprecated derived columns, stamps server timestamps, and marks started_at / in_progress
  insert into public.answers (
    candidate_id, assessment_id, question_id, rich_text_json, rich_text_html, rich_text_plain, created_at, updated_at
  )
  values (
    v_cand1_id, v_assess1, 'A1', '{"type":"doc","content":[]}'::jsonb, '<p>spoof</p>', 'spoof',
    '2000-01-01T00:00:00Z'::timestamptz, '2000-01-01T00:00:00Z'::timestamptz
  );

  select * into v_ans
    from public.answers
   where candidate_id = v_cand1_id
     and question_id = 'A1';
  if v_ans.rich_text_html is not null or v_ans.rich_text_plain is not null or v_ans.diagram_png is not null then
    raise exception 'FAIL: deprecated derived answer columns were not cleared by trigger';
  end if;
  if v_ans.created_at is null or v_ans.created_at <= '2000-01-02T00:00:00Z'::timestamptz then
    raise exception 'FAIL: answers.created_at was not server-stamped on insert (got %)', v_ans.created_at;
  end if;
  if v_ans.updated_at <= '2000-01-02T00:00:00Z'::timestamptz or v_ans.created_at <> v_ans.updated_at then
    raise exception 'FAIL: answers.updated_at / created_at mismatch on insert (created %, updated %)', v_ans.created_at, v_ans.updated_at;
  end if;

  -- Candidate UPDATE cannot spoof or alter created_at
  v_orig_ts := v_ans.created_at;
  update public.answers
     set created_at = '2000-01-01T00:00:00Z'::timestamptz,
         updated_at = '2000-01-01T00:00:00Z'::timestamptz,
         rich_text_json = '{"type":"doc","content":[{"type":"paragraph"}]}'::jsonb
   where candidate_id = v_cand1_id
     and question_id = 'A1';

  select * into v_ans
    from public.answers
   where candidate_id = v_cand1_id
     and question_id = 'A1';
  if v_ans.created_at <> v_orig_ts then
    raise exception 'FAIL: candidate was able to alter answers.created_at on update';
  end if;
  if v_ans.updated_at <= '2000-01-02T00:00:00Z'::timestamptz then
    raise exception 'FAIL: candidate was able to spoof answers.updated_at on update';
  end if;

  select * into v_cand from public.candidates where id = v_cand1_id;
  if v_cand.status <> 'in_progress' or v_cand.started_at is null then
    raise exception 'FAIL: first answer did not stamp in_progress/started_at';
  end if;

  -- Heartbeat works while published & in window
  v_cand := public.heartbeat();
  if v_cand.last_heartbeat_at is null then
    raise exception 'FAIL: heartbeat did not stamp last_heartbeat_at';
  end if;

  -- Non-admin cannot invoke admin_close_submission
  begin
    perform public.admin_close_submission(v_cand1_id);
    raise exception 'FAIL: candidate was allowed to call admin_close_submission';
  exception when others then
    get stacked diagnostics v_err = message_text;
    if v_err not like '%Admin access required%' then
      raise exception 'FAIL: unexpected error on non-admin close: %', v_err;
    end if;
  end;

  -- 3. Archive Variation 1 as service role, verify Candidate 1 is locked out
  execute 'reset role';
  update public.assessments set status = 'archived' where id = v_assess1;

  perform set_config('request.jwt.claims', json_build_object('sub', v_cand1_id, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  select count(*) into v_cnt from public.questions where assessment_id = v_assess1;
  if v_cnt <> 0 then raise exception 'FAIL: archived variation still exposed questions to candidate'; end if;

  begin
    perform public.heartbeat();
    raise exception 'FAIL: heartbeat succeeded on archived variation';
  exception when others then
    get stacked diagnostics v_err = message_text;
    if v_err not like '%ASSESSMENT_UNAVAILABLE%' then
      raise exception 'FAIL: expected ASSESSMENT_UNAVAILABLE, got %', v_err;
    end if;
  end;

  -- 4. Restore Variation 1 and expire Candidate 1's window; verify submit fails & admin_close_submission clamps submitted_at
  execute 'reset role';
  v_expiry := now() - interval '1 hour';
  update public.assessments set status = 'published' where id = v_assess1;
  update public.candidates
     set started_at = now() - interval '2 hours',
         access_expires_at = v_expiry,
         last_heartbeat_at = v_expiry - interval '20 seconds'
   where id = v_cand1_id;

  perform set_config('request.jwt.claims', json_build_object('sub', v_cand1_id, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  begin
    perform public.submit_assessment();
    raise exception 'FAIL: expired candidate submit_assessment succeeded';
  exception when others then
    get stacked diagnostics v_err = message_text;
    if v_err not like '%ACCESS_EXPIRED%' then
      raise exception 'FAIL: expected ACCESS_EXPIRED, got %', v_err;
    end if;
  end;

  -- 5. Impersonate Admin and call admin_close_submission
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', v_admin_id, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  v_cand := public.admin_close_submission(v_cand1_id);
  if v_cand.status <> 'submitted' then
    raise exception 'FAIL: admin_close_submission did not set status=submitted';
  end if;
  if v_cand.submitted_at > v_expiry then
    raise exception 'FAIL: admin_close_submission did not clamp submitted_at to access_expires_at';
  end if;
  if v_cand.last_heartbeat_at is not null then
    raise exception 'FAIL: admin_close_submission did not clear last_heartbeat_at';
  end if;
  if v_cand.active_seconds < 20 then
    raise exception 'FAIL: admin_close_submission did not bank active time up to expiry (got %)', v_cand.active_seconds;
  end if;

  raise notice 'ALL RLS & RPC SMOKE TESTS PASSED';
end $$;

rollback;

select 'ALL RLS & RPC SMOKE TESTS PASSED' as result;
