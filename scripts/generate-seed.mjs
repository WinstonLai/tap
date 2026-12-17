// Builds multi-variation supabase/seed/<slug>_questions.sql and supabase/seed/<slug>_answer_key.sql
// (both gitignored) from a variation's assessment_content.mjs.
// Validates that rubric points sum to each question's max_score, total max_score === 100, and regexes are safe.
//   Usage: npm run seed:generate -- private/variations/<slug>/assessment_content.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkRegexSafety } from '../supabase/functions/_shared/ai/validator.ts';

const OUTER_TAG = '$seed_outer$';
const QID_RE = /^[A-Z][0-9A-Z_-]{0,15}$/;
const SECTION_RE = /^[A-Z0-9_-]{1,16}$/;
const VALID_ANSWER_TYPES = new Set(['rich_text', 'code', 'diagram_plus_text']);
const VALID_STATUSES = new Set(['draft', 'published', 'archived']);
const VALID_MATCH = new Set(['any', 'all']);
const VALID_SOURCE = new Set(['any', 'text', 'code', 'diagram']);

/** Safely single-quote a string literal for PostgreSQL inside a dollar-quoted DO block. */
export function sqlStr(value) {
  const s = String(value ?? '');
  if (s.includes('\0')) throw new Error('Content contains NUL byte, which PostgreSQL rejects');
  if (s.includes(OUTER_TAG)) throw new Error(`Content contains reserved outer dollar-quote tag ${OUTER_TAG}`);
  return `'${s.replace(/'/g, "''")}'`;
}

/** Validates an assessment content module and builds safe, injection-proof SQL + JSON strings. */
export function buildSeedArtifacts(mod) {
  const { assessmentInfo, sections, questions } = mod ?? {};
  const meta = mod?.assessmentMeta ?? {
    slug: 'default-healthy365',
    cycle_name: 'Default Cycle',
    domain_modules: ['heart_rate_mvpa', 'steps_nsc'],
    sample_data_path: 'variations/default-healthy365/sample_data.zip',
    sample_data_files: [],
    status: 'draft',
  };

  const errors = [];
  if (!assessmentInfo || typeof assessmentInfo.title !== 'string' || !assessmentInfo.title.trim()) {
    errors.push('assessmentInfo.title must be a non-empty string');
  }
  if (!sections || typeof sections !== 'object') {
    errors.push('sections must be an object');
  }
  if (!Array.isArray(questions) || questions.length === 0) {
    errors.push('questions must be a non-empty array');
  }

  const rawSlug = typeof meta.slug === 'string' ? meta.slug.trim() : '';
  const slug = rawSlug.replace(/[^a-z0-9-_]/gi, '-').toLowerCase().replace(/^-+|-+$/g, '');
  if (!slug) errors.push('assessmentMeta.slug must be a non-empty string');
  if (meta.sample_data_files !== undefined && !Array.isArray(meta.sample_data_files)) {
    errors.push('assessmentMeta.sample_data_files must be an array when provided');
  }

  let total = 0;
  const seenIds = new Set();

  for (const q of Array.isArray(questions) ? questions : []) {
    const qid = typeof q?.id === 'string' ? q.id : '';
    if (!QID_RE.test(qid)) {
      errors.push(`Question "${String(q?.id)}": invalid id format (expected e.g. A1, B2)`);
    } else if (seenIds.has(qid)) {
      errors.push(`Duplicate question id "${qid}"`);
    } else {
      seenIds.add(qid);
    }

    const sec = typeof q?.section === 'string' ? q.section : '';
    if (!SECTION_RE.test(sec) || !Object.prototype.hasOwnProperty.call(sections ?? {}, sec) || !sections?.[sec]) {
      errors.push(`${qid || '?'}: unknown or invalid section "${String(q?.section)}"`);
    }
    if (!VALID_ANSWER_TYPES.has(q?.answer_type)) {
      errors.push(`${qid || '?'}: invalid answer_type "${String(q?.answer_type)}"`);
    }
    if (typeof q?.title !== 'string' || !q.title.trim()) {
      errors.push(`${qid || '?'}: title must be a non-empty string`);
    }
    if (typeof q?.prompt_md !== 'string' || !q.prompt_md.trim()) {
      errors.push(`${qid || '?'}: prompt_md must be a non-empty string`);
    }
    if (typeof q?.model_answer_md !== 'string' || !q.model_answer_md.trim()) {
      errors.push(`${qid || '?'}: model_answer_md must be a non-empty string`);
    }

    const maxScore = Number(q?.max_score);
    if (!Number.isFinite(maxScore) || maxScore <= 0) {
      errors.push(`${qid || '?'}: max_score must be a positive finite number (got ${String(q?.max_score)})`);
    } else {
      total += maxScore;
    }

    if (!Array.isArray(q?.rubric) || q.rubric.length === 0) {
      errors.push(`${qid || '?'}: rubric must be a non-empty array`);
      continue;
    }

    let pts = 0;
    for (const r of q.rubric) {
      if (typeof r?.label !== 'string' || !r.label.trim()) {
        errors.push(`${qid || '?'}: rubric item label must be a non-empty string`);
      }
      const rPts = Number(r?.points);
      if (!Number.isFinite(rPts) || rPts <= 0) {
        errors.push(`${qid || '?'} "${String(r?.label)}": rubric points must be a positive finite number`);
      } else {
        pts += rPts;
      }
      if (!Array.isArray(r?.patterns) || r.patterns.length === 0) {
        errors.push(`${qid || '?'} "${String(r?.label)}": must have at least one regex pattern`);
        continue;
      }
      for (const p of r.patterns) {
        const err = checkRegexSafety(p);
        if (err) errors.push(`${qid || '?'} "${String(r?.label)}": bad regex "${String(p)}" (${err})`);
      }
    }

    if (Number.isFinite(maxScore) && Math.abs(pts - maxScore) > 1e-9) {
      errors.push(`${qid || '?'}: rubric points ${pts} != max_score ${maxScore}`);
    }
  }

  const roundedTotal = Math.round(total * 100) / 100;
  if (!Number.isFinite(roundedTotal) || Math.abs(roundedTotal - 100) > 1e-6) {
    errors.push(`max scores add up to ${roundedTotal}, expected 100`);
  }

  if (errors.length) {
    const err = new Error('Validation failed:\n- ' + errors.join('\n- '));
    err.validationErrors = errors;
    throw err;
  }

  const modulesList = Array.isArray(meta.domain_modules) ? meta.domain_modules : [];
  const modulesSql = `array[${modulesList.map((m) => sqlStr(m)).join(', ')}]::text[]`;
  const status = VALID_STATUSES.has(meta.status) ? meta.status : 'draft';
  const qIdsSql = questions.map((q) => sqlStr(q.id)).join(', ');

  const normalizeDatabricks = (text) =>
    String(text ?? '').replace(/\bDatabricks\s+Community\s+Edition\b/gi, 'Databricks Free Edition');

  const qSql = [
    '-- GENERATED by scripts/generate-seed.mjs — CONFIDENTIAL, do not commit.',
    'begin;',
    'set local standard_conforming_strings = on;',
    `do ${OUTER_TAG}`,
    'declare',
    '  v_assessment_id uuid;',
    'begin',
    '  insert into public.assessments (slug, cycle_name, title, intro_md, domain_modules, sample_data_path, sample_data_files, status, total_marks)',
    `  values (${sqlStr(slug)}, ${sqlStr(meta.cycle_name ?? 'Recruitment Cycle')}, ${sqlStr(assessmentInfo.title)}, ${sqlStr(normalizeDatabricks(assessmentInfo.intro_md))}, ${modulesSql}, ${meta.sample_data_path ? sqlStr(meta.sample_data_path) : 'null'}, ${sqlStr(JSON.stringify(meta.sample_data_files ?? []))}::jsonb, ${sqlStr(status)}, ${roundedTotal})`,
    '  on conflict (slug) do update set',
    '    cycle_name = excluded.cycle_name,',
    '    title = excluded.title,',
    '    intro_md = excluded.intro_md,',
    '    domain_modules = excluded.domain_modules,',
    '    sample_data_path = excluded.sample_data_path,',
    '    sample_data_files = excluded.sample_data_files,',
    '    total_marks = excluded.total_marks',
    '  returning id into v_assessment_id;',
    '',
    ...questions.map((q, i) =>
      `  insert into public.questions (assessment_id, id, section, section_title, sort_order, title, prompt_md, answer_type, max_score) values (` +
      `v_assessment_id, ${sqlStr(q.id)}, ${sqlStr(q.section)}, ${sqlStr(sections[q.section])}, ${i + 1}, ${sqlStr(q.title)}, ${sqlStr(normalizeDatabricks(q.prompt_md))}, ${sqlStr(q.answer_type)}, ${Number(q.max_score)})\n` +
      '  on conflict (assessment_id, id) do update set section = excluded.section, section_title = excluded.section_title, sort_order = excluded.sort_order,\n' +
      '    title = excluded.title, prompt_md = excluded.prompt_md, answer_type = excluded.answer_type, max_score = excluded.max_score;',
    ),
    '',
    `  if exists (select 1 from public.answers where assessment_id = v_assessment_id and question_id not in (${qIdsSql}))`,
    `     or exists (select 1 from public.marks where assessment_id = v_assessment_id and question_id not in (${qIdsSql})`,
    '                and (final_score is not null or reviewer_comment is not null)) then',
    "    raise exception 'Seed aborted: answers or reviewer marks exist for question ids missing from this variation. Export or clone first.';",
    '  end if;',
    `  delete from public.questions where assessment_id = v_assessment_id and id not in (${qIdsSql});`,
    `end ${OUTER_TAG};`,
    'commit;',
    '',
  ].join('\n');

  const normalizeRubric = (q) =>
    q.rubric.map(({ label, points, patterns, match = 'any', source = 'any' }, idx) => ({
      id: `${q.id}-${idx + 1}`,
      label: String(label ?? ''),
      points: Number(points),
      patterns: patterns.map(String),
      match: VALID_MATCH.has(match) ? match : 'any',
      source: VALID_SOURCE.has(source) ? source : 'any',
    }));

  const normalizedRubricsByQid = new Map(questions.map((q) => [q.id, normalizeRubric(q)]));

  const kSql = [
    '-- GENERATED by scripts/generate-seed.mjs — CONFIDENTIAL, do not commit. Run AFTER questions SQL.',
    'begin;',
    'set local standard_conforming_strings = on;',
    `do ${OUTER_TAG}`,
    'declare',
    '  v_assessment_id uuid;',
    'begin',
    `  select id into v_assessment_id from public.assessments where slug = ${sqlStr(slug)};`,
    "  if v_assessment_id is null then raise exception 'Assessment slug not found. Run questions SQL first.'; end if;",
    ...questions.map((q) => {
      const rubric = normalizedRubricsByQid.get(q.id);
      return (
        `  insert into public.answer_key (assessment_id, question_id, model_answer_md, rubric) values (` +
        `v_assessment_id, ${sqlStr(q.id)}, ${sqlStr(normalizeDatabricks(q.model_answer_md))}, ${sqlStr(JSON.stringify(rubric))}::jsonb)\n` +
        '  on conflict (assessment_id, question_id) do update set model_answer_md = excluded.model_answer_md, rubric = excluded.rubric;'
      );
    }),
    `end ${OUTER_TAG};`,
    'commit;',
    '',
  ].join('\n');

  const answerKeyJson = JSON.stringify(
    questions.map((q) => ({
      id: q.id,
      max_score: Number(q.max_score),
      answer_type: q.answer_type,
      model_answer_md: normalizeDatabricks(q.model_answer_md),
      rubric: normalizedRubricsByQid.get(q.id),
    })),
    null,
    2,
  );

  return { slug, total: roundedTotal, questionCount: questions.length, qSql, kSql, answerKeyJson };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  const contentPath = resolve(process.argv[2] ?? 'private/assessment_content.mjs');
  const mod = await import(pathToFileURL(contentPath).href);
  let built;
  try {
    built = buildSeedArtifacts(mod);
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }

  mkdirSync('supabase/seed', { recursive: true });
  const qOut = `supabase/seed/${built.slug}_questions.sql`;
  const kOut = `supabase/seed/${built.slug}_answer_key.sql`;
  const seedJsonOut = `supabase/seed/${built.slug}_answer_key.generated.json`;
  writeFileSync(qOut, built.qSql);
  writeFileSync(kOut, built.kSql);
  writeFileSync(seedJsonOut, built.answerKeyJson);

  // Only mirror answer_key.generated.json beside contentPath when it resides inside gitignored private/
  const relToPrivate = relative(resolve('private'), contentPath);
  if (relToPrivate && !relToPrivate.startsWith('..') && !isAbsolute(relToPrivate)) {
    writeFileSync(resolve(dirname(contentPath), 'answer_key.generated.json'), built.answerKeyJson);
  }

  console.log(`OK: ${built.slug} — ${built.questionCount} questions, total ${built.total} marks.`);
  console.log(`Wrote ${qOut}, ${kOut}, and ${seedJsonOut}`);
}
