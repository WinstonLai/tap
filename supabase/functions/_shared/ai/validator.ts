// Validation and rubric self-check engine for AI-generated & manually edited assessments.
// Ensures marks=100, rubric point sums match max_score, regexes compile safely, and
// every model answer scores >= 85% while an off-topic probe scores <= 20%.

import {
  HEALTHY365_MODULES,
  type GeneratedAssessmentPayload,
  type GeneratedQuestion,
  type GeneratedRubricItem,
  type Healthy365ModuleId,
} from './healthy365Domain.ts';

export interface QuestionSelfCheck {
  questionId: string;
  maxScore: number;
  rubricSum: number;
  modelScore: number;
  modelPct: number;
  offTopicScore: number;
  offTopicPct: number;
  passed: boolean;
  issues: string[];
}

export interface ValidationReport {
  valid: boolean;
  totalMarks: number;
  questionCount: number;
  errors: string[];
  warnings: string[];
  selfChecks: QuestionSelfCheck[];
}

// Domain-disjoint prose (free of DE/PDPA/Healthy 365 substrings like "salt", "water", "golden", "minutes", "age", "lower")
const OFF_TOPIC_PROBE =
  'Autumn maple leaves fluttered gently across the quiet cobblestone courtyard beside terracotta benches beneath warm paper lanterns.';

// Reject classic catastrophic backtracking constructs like (a+)+, (.*)+, ([a-z]+)*
const NESTED_QUANTIFIER_RE = /\([^)]*[+*][^)]*\)[+*?]/;

export function checkRegexSafety(pattern: string): string | null {
  if (!pattern || typeof pattern !== 'string') return 'Empty pattern';
  if (pattern.length > 240) return 'Pattern exceeds 240 characters';
  if (NESTED_QUANTIFIER_RE.test(pattern)) return 'Potentially catastrophic nested quantifier';
  try {
    new RegExp(pattern, 'i');
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : 'Invalid regex';
  }
}

export function scorePlainTextAgainstRubric(
  text: string,
  rubric: GeneratedRubricItem[],
  maxScore: number,
): { score: number; matchedCount: number } {
  const haystack = (text ?? '').slice(0, 20_000);
  if (!haystack.trim()) return { score: 0, matchedCount: 0 };

  let raw = 0;
  let matchedCount = 0;
  for (const item of rubric) {
    const regexes: RegExp[] = [];
    for (const p of item.patterns ?? []) {
      try {
        regexes.push(new RegExp(p, 'i'));
      } catch {
        // invalid regex ignored during scoring
      }
    }
    const matched =
      regexes.length > 0 &&
      (item.match === 'all' ? regexes.every((r) => r.test(haystack)) : regexes.some((r) => r.test(haystack)));
    if (matched) {
      raw += Number(item.points) || 0;
      matchedCount += 1;
    }
  }
  return {
    score: Math.min(maxScore, Math.round(raw * 10) / 10),
    matchedCount,
  };
}

export function validateQuestion(
  q: GeneratedQuestion,
  sections: Record<string, string>,
): { errors: string[]; warnings: string[]; selfCheck: QuestionSelfCheck } {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!q.id || !/^[A-Z][0-9A-Z_-]{0,15}$/.test(q.id)) {
    errors.push(`Question "${q.id}": invalid id format (expected e.g. A1, B2).`);
  }
  if (!sections[q.section]) {
    errors.push(`${q.id}: unknown section "${q.section}".`);
  }
  if (!['rich_text', 'code', 'diagram_plus_text'].includes(q.answer_type)) {
    errors.push(`${q.id}: invalid answer_type "${String(q.answer_type)}".`);
  }
  const maxScore = Number(q.max_score);
  if (!Number.isFinite(maxScore) || maxScore <= 0) {
    errors.push(`${q.id}: max_score must be a positive number.`);
  }
  if (!q.prompt_md?.trim()) errors.push(`${q.id}: missing prompt_md.`);
  if (!q.model_answer_md?.trim()) errors.push(`${q.id}: missing model_answer_md.`);

  const rubric = Array.isArray(q.rubric) ? q.rubric : [];
  if (!rubric.length) errors.push(`${q.id}: rubric must have at least one item.`);

  const rubricSum = Math.round(rubric.reduce((s, r) => s + (Number(r.points) || 0), 0) * 100) / 100;
  if (Math.abs(rubricSum - maxScore) > 1e-6) {
    errors.push(`${q.id}: rubric points (${rubricSum}) != max_score (${maxScore}).`);
  }

  for (const item of rubric) {
    if (!item.label?.trim()) errors.push(`${q.id}: rubric item missing label.`);
    if (!Array.isArray(item.patterns) || item.patterns.length === 0) {
      errors.push(`${q.id} "${item.label}": must have at least one regex pattern.`);
      continue;
    }
    for (const p of item.patterns) {
      const err = checkRegexSafety(p);
      if (err) errors.push(`${q.id} "${item.label}": bad regex "${p}" (${err}).`);
    }
  }

  const modelRes = scorePlainTextAgainstRubric(q.model_answer_md ?? '', rubric, maxScore);
  const offRes = scorePlainTextAgainstRubric(OFF_TOPIC_PROBE, rubric, maxScore);
  const modelPct = maxScore > 0 ? Math.round((modelRes.score / maxScore) * 1000) / 10 : 0;
  const offTopicPct = maxScore > 0 ? Math.round((offRes.score / maxScore) * 1000) / 10 : 0;

  const qIssues: string[] = [];
  if (modelPct < 85) {
    const msg = `${q.id}: model answer scored ${modelPct}% (${modelRes.score}/${maxScore}), below 85% threshold.`;
    errors.push(msg);
    qIssues.push(msg);
  }
  if (offTopicPct > 20) {
    const msg = `${q.id}: off-topic probe scored ${offTopicPct}% (${offRes.score}/${maxScore}), above 20% threshold (rubric regex too broad).`;
    errors.push(msg);
    qIssues.push(msg);
  }
  if (q.answer_type === 'code' && !/select|spark|df\.|withColumn|group by|join/i.test(q.model_answer_md ?? '')) {
    warnings.push(`${q.id}: code question model answer does not appear to contain SQL or PySpark code.`);
  }

  return {
    errors,
    warnings,
    selfCheck: {
      questionId: q.id,
      maxScore,
      rubricSum,
      modelScore: modelRes.score,
      modelPct,
      offTopicScore: offRes.score,
      offTopicPct,
      passed: errors.length === 0,
      issues: qIssues,
    },
  };
}

export function validateGeneratedAssessment(payload: GeneratedAssessmentPayload): ValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const selfChecks: QuestionSelfCheck[] = [];

  if (!payload?.assessment_info?.title?.trim()) errors.push('Missing assessment_info.title.');
  if (!payload?.assessment_info?.intro_md?.trim()) errors.push('Missing assessment_info.intro_md.');
  if (!payload?.sections || Object.keys(payload.sections).length === 0) errors.push('Missing sections map.');
  if (!Array.isArray(payload?.questions) || payload.questions.length === 0) {
    errors.push('Assessment must contain at least one question.');
    return { valid: false, totalMarks: 0, questionCount: 0, errors, warnings, selfChecks };
  }

  const seenIds = new Set<string>();
  let totalMarks = 0;

  for (const q of payload.questions) {
    if (seenIds.has(q.id)) errors.push(`Duplicate question id "${q.id}".`);
    seenIds.add(q.id);
    totalMarks += Number(q.max_score) || 0;

    const res = validateQuestion(q, payload.sections ?? {});
    errors.push(...res.errors);
    warnings.push(...res.warnings);
    selfChecks.push(res.selfCheck);
  }

  totalMarks = Math.round(totalMarks * 100) / 100;
  if (Math.abs(totalMarks - 100) > 1e-6) {
    errors.push(`Total max_score is ${totalMarks}, expected exactly 100.`);
  }

  // Validate dataset_spec modules
  const mods = payload.dataset_spec?.modules ?? [];
  if (!Array.isArray(mods) || mods.length === 0) {
    errors.push('dataset_spec.modules must include at least one Healthy 365 module.');
  } else {
    for (const m of mods) {
      if (!(m in HEALTHY365_MODULES)) {
        errors.push(`Unknown Healthy 365 module in dataset_spec: "${String(m)}".`);
      }
    }
  }

  // Encourage editor diversity
  const types = new Set(payload.questions.map((q) => q.answer_type));
  if (!types.has('code')) warnings.push('No "code" (SQL/PySpark) questions present.');
  if (!types.has('diagram_plus_text')) warnings.push('No "diagram_plus_text" (Excalidraw ERD/Star Schema) questions present.');

  return {
    valid: errors.length === 0,
    totalMarks,
    questionCount: payload.questions.length,
    errors,
    warnings,
    selfChecks,
  };
}

/** Ensures normalized rubric IDs, defaults, and safe dataset_spec bounds before saving or synthesizing. */
export function normalizeGeneratedPayload(
  raw: GeneratedAssessmentPayload,
  fallbackModules: Healthy365ModuleId[],
): GeneratedAssessmentPayload {
  const validMods = (raw.dataset_spec?.modules ?? []).filter((m): m is Healthy365ModuleId => m in HEALTHY365_MODULES);
  const modules = validMods.length ? validMods : fallbackModules;

  return {
    assessment_info: {
      title: String(raw.assessment_info?.title ?? 'Healthy 365 Data Engineering Assessment').trim(),
      intro_md: String(raw.assessment_info?.intro_md ?? '').trim(),
    },
    sections: raw.sections ?? {},
    questions: (raw.questions ?? []).map((q) => ({
      id: String(q.id ?? '').trim().toUpperCase(),
      section: String(q.section ?? 'A').trim().toUpperCase(),
      title: String(q.title ?? '').trim(),
      answer_type: (['rich_text', 'code', 'diagram_plus_text'].includes(q.answer_type)
        ? q.answer_type
        : 'rich_text') as GeneratedQuestion['answer_type'],
      max_score: Number(q.max_score) || 0,
      prompt_md: String(q.prompt_md ?? '').trim(),
      model_answer_md: String(q.model_answer_md ?? '').trim(),
      rubric: (q.rubric ?? []).map((r, idx) => ({
        id: r.id || `${String(q.id ?? 'Q').trim().toUpperCase()}-${idx + 1}`,
        label: String(r.label ?? '').trim(),
        points: Number(r.points) || 0,
        patterns: Array.isArray(r.patterns) ? r.patterns.map(String) : [],
        match: r.match === 'all' ? 'all' : 'any',
        source: (['any', 'text', 'code', 'diagram'].includes(r.source) ? r.source : 'any') as GeneratedRubricItem['source'],
      })),
    })),
    dataset_spec: {
      user_count: Math.min(600, Math.max(80, Number(raw.dataset_spec?.user_count) || 250)),
      days: Math.min(60, Math.max(14, Number(raw.dataset_spec?.days) || 28)),
      start_date: /^\d{4}-\d{2}-\d{2}$/.test(raw.dataset_spec?.start_date ?? '')
        ? raw.dataset_spec.start_date
        : '2026-10-01',
      modules,
      anomalies: Array.isArray(raw.dataset_spec?.anomalies) ? raw.dataset_spec.anomalies : [],
    },
  };
}
