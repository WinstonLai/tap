// Validation and rubric self-check engine for AI-generated & manually edited assessments.
// Ensures marks=100, rubric point sums match max_score, regexes compile safely, and
// every model answer scores >= 85% while an off-topic probe scores <= 20%.

import {
  DATASET_DAYS_MAX,
  DATASET_DAYS_MIN,
  DATASET_USER_COUNT_MAX,
  DATASET_USER_COUNT_MIN,
  HEALTHY365_MODULES,
  isHealthy365ModuleId,
  isValidIsoDate,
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

interface QuantifierInfo {
  end: number;
  isVariable: boolean;
  isRepeating: boolean;
  isUnbounded: boolean;
}

const BRACE_QUANT_RE = /\{(\d+)(?:,(\d*))?\}\??/y;

function readQuantifier(pattern: string, start: number): QuantifierInfo | null {
  const ch = pattern[start];
  if (ch === '+' || ch === '*') {
    const end = pattern[start + 1] === '?' ? start + 2 : start + 1;
    return { end, isVariable: true, isRepeating: true, isUnbounded: true };
  }
  if (ch === '?') {
    const end = pattern[start + 1] === '?' ? start + 2 : start + 1;
    return { end, isVariable: true, isRepeating: false, isUnbounded: false };
  }
  if (ch === '{') {
    BRACE_QUANT_RE.lastIndex = start;
    const m = BRACE_QUANT_RE.exec(pattern);
    if (m) {
      const min = Number(m[1]);
      const hasComma = m[2] !== undefined;
      const max = !hasComma ? min : m[2] === '' ? Infinity : Number(m[2]);
      return {
        end: start + m[0].length,
        isVariable: max !== min,
        isRepeating: max > 1,
        isUnbounded: max === Infinity,
      };
    }
  }
  return null;
}

const BROAD_ESCAPES = new Set(['w', 'W', 's', 'S', 'd', 'D']);

function isMatchAllCharClass(content: string): boolean {
  const norm = content.replace(/\s+/g, '');
  return (
    norm.includes('\\s\\S') ||
    norm.includes('\\S\\s') ||
    norm.includes('\\w\\W') ||
    norm.includes('\\W\\w') ||
    norm.includes('\\d\\D') ||
    norm.includes('\\D\\d')
  );
}

const CONTROL_CHAR_RE = /[\x00-\x1f]/;
const REGEX_CACHE_LIMIT = 1024;
const regexCache = new Map<string, { error: string | null; regex: RegExp | null }>();

function scanRegexSafetyUncached(pattern: string): string | null {
  if (CONTROL_CHAR_RE.test(pattern)) {
    return 'Control characters are not allowed in rubric patterns (double-escape \\b / \\f in JSON)';
  }

  // Scan pattern to reject exponential/polynomial ReDoS constructs while allowing safe optional groups like (\+08:00)?
  const stack: Array<{
    hasVariableQuantifier: boolean;
    hasAlternation: boolean;
    branchWildcards: number;
    branchBroadQuantifiers: number;
    consecutiveBroad: number;
  }> = [
    {
      hasVariableQuantifier: false,
      hasAlternation: false,
      branchWildcards: 0,
      branchBroadQuantifiers: 0,
      consecutiveBroad: 0,
    },
  ];
  let inCharClass = false;
  let charClassStart = -1;

  const checkBroadQuantifier = (
    frame: (typeof stack)[number],
    q: QuantifierInfo,
    isWildcard: boolean,
  ): string | null => {
    if (!q.isUnbounded) {
      frame.consecutiveBroad = 0;
      return null;
    }
    if (isWildcard) {
      frame.branchWildcards += 1;
      if (frame.branchWildcards > 2) {
        return 'Too many unbounded wildcards (polynomial backtracking risk)';
      }
    }
    frame.branchBroadQuantifiers += 1;
    frame.consecutiveBroad += 1;
    if (frame.consecutiveBroad >= 3) {
      return 'Adjacent overlapping unbounded quantifiers (polynomial backtracking risk)';
    }
    if (frame.branchBroadQuantifiers > 4) {
      return 'Too many unbounded quantifiers in a single branch (polynomial backtracking risk)';
    }
    return null;
  };

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    const top = stack[stack.length - 1];
    if (ch === '\\') {
      const next = pattern[i + 1];
      if (!inCharClass && next && ((next >= '1' && next <= '9') || next === 'k')) {
        return 'Backreferences are not allowed in rubric patterns';
      }
      if (!inCharClass && next && BROAD_ESCAPES.has(next)) {
        const q = readQuantifier(pattern, i + 2);
        if (q) {
          if (q.isVariable) top.hasVariableQuantifier = true;
          const err = checkBroadQuantifier(top, q, false);
          if (err) return err;
          i = q.end - 1;
          continue;
        }
      }
      if (!inCharClass) top.consecutiveBroad = 0;
      i += 1;
      continue;
    }
    if (inCharClass) {
      if (ch === ']') {
        inCharClass = false;
        const content = pattern.slice(charClassStart + 1, i);
        const q = readQuantifier(pattern, i + 1);
        if (q) {
          if (q.isVariable) top.hasVariableQuantifier = true;
          const err = checkBroadQuantifier(top, q, isMatchAllCharClass(content));
          if (err) return err;
          i = q.end - 1;
        } else {
          top.consecutiveBroad = 0;
        }
      }
      continue;
    }
    if (ch === '[') {
      inCharClass = true;
      charClassStart = i;
      continue;
    }
    if (ch === '(') {
      if (pattern.startsWith('(?<=', i) || pattern.startsWith('(?<!', i)) {
        return 'Lookbehind assertions are not allowed in rubric patterns';
      }
      top.consecutiveBroad = 0;
      stack.push({
        hasVariableQuantifier: false,
        hasAlternation: false,
        branchWildcards: 0,
        branchBroadQuantifiers: 0,
        consecutiveBroad: 0,
      });
      if (pattern[i + 1] === '?') {
        if (pattern[i + 2] === ':' || pattern[i + 2] === '=' || pattern[i + 2] === '!') {
          i += 2;
        } else if (pattern[i + 2] === '<') {
          const closeAngle = pattern.indexOf('>', i + 3);
          if (closeAngle !== -1) i = closeAngle;
        }
      }
      continue;
    }
    if (ch === '|') {
      top.hasAlternation = true;
      top.branchWildcards = 0;
      top.branchBroadQuantifiers = 0;
      top.consecutiveBroad = 0;
      continue;
    }
    if (ch === ')') {
      if (stack.length > 1) {
        const group = stack.pop()!;
        const parent = stack[stack.length - 1];
        const q = readQuantifier(pattern, i + 1);
        if (q) {
          if (q.isRepeating && group.hasVariableQuantifier) {
            return 'Potentially catastrophic nested quantifier';
          }
          if (q.isRepeating && group.hasAlternation) {
            return 'Potentially catastrophic alternating quantifier';
          }
          if (q.isVariable || group.hasVariableQuantifier) {
            parent.hasVariableQuantifier = true;
          }
          if (group.hasAlternation) {
            parent.hasAlternation = true;
          }
          i = q.end - 1;
        } else {
          if (group.hasVariableQuantifier) parent.hasVariableQuantifier = true;
          if (group.hasAlternation) parent.hasAlternation = true;
        }
        parent.consecutiveBroad = 0;
      }
      continue;
    }
    if (ch === '.') {
      const q = readQuantifier(pattern, i + 1);
      if (q) {
        if (q.isVariable) top.hasVariableQuantifier = true;
        const err = checkBroadQuantifier(top, q, true);
        if (err) return err;
        i = q.end - 1;
        continue;
      }
      top.consecutiveBroad = 0;
      continue;
    }
    const q = readQuantifier(pattern, i);
    if (q) {
      if (q.isVariable) {
        top.hasVariableQuantifier = true;
      }
      top.consecutiveBroad = 0;
      i = q.end - 1;
    } else {
      top.consecutiveBroad = 0;
    }
  }

  return null;
}

function getCachedRegexEntry(pattern: string): { error: string | null; regex: RegExp | null } {
  if (!pattern || typeof pattern !== 'string') return { error: 'Empty pattern', regex: null };
  if (pattern.length > 240) return { error: 'Pattern exceeds 240 characters', regex: null };
  const cached = regexCache.get(pattern);
  if (cached) return cached;

  const astError = scanRegexSafetyUncached(pattern);
  let entry: { error: string | null; regex: RegExp | null };
  if (astError) {
    entry = { error: astError, regex: null };
  } else {
    try {
      entry = { error: null, regex: new RegExp(pattern, 'i') };
    } catch (e) {
      entry = { error: e instanceof Error ? e.message : 'Invalid regex', regex: null };
    }
  }

  if (regexCache.size >= REGEX_CACHE_LIMIT) {
    const oldest = regexCache.keys().next().value;
    if (oldest !== undefined) regexCache.delete(oldest);
  }
  regexCache.set(pattern, entry);
  return entry;
}

export function checkRegexSafety(pattern: string): string | null {
  return getCachedRegexEntry(pattern).error;
}

/** Validates ReDoS safety and returns a cached case-insensitive `RegExp` (stateless under `.test()`). */
export function compileSafeRegex(pattern: string): RegExp | null {
  return getCachedRegexEntry(pattern).regex;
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
      const rx = compileSafeRegex(p);
      if (rx) regexes.push(rx);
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
    score: Math.max(0, Math.min(maxScore, Math.round(raw * 10) / 10)),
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
  if (!Object.prototype.hasOwnProperty.call(sections, q.section) || !sections[q.section]) {
    errors.push(`${q.id}: unknown section "${q.section}".`);
  }
  if (!['rich_text', 'code', 'diagram_plus_text'].includes(q.answer_type)) {
    errors.push(`${q.id}: invalid answer_type "${String(q.answer_type)}".`);
  }
  const maxScore = Number(q.max_score);
  if (!Number.isFinite(maxScore) || maxScore <= 0) {
    errors.push(`${q.id}: max_score must be a positive number.`);
  }
  if (!q.title?.trim()) errors.push(`${q.id}: missing title.`);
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
    const pts = Number(item.points);
    if (!Number.isFinite(pts) || pts <= 0) {
      errors.push(`${q.id} "${item.label}": rubric points must be a positive number.`);
    }
    if (item.match !== 'any' && item.match !== 'all') {
      errors.push(`${q.id} "${item.label}": invalid match "${String(item.match)}" (expected "any" or "all").`);
    }
    if (!['any', 'text', 'code', 'diagram'].includes(item.source)) {
      errors.push(`${q.id} "${item.label}": invalid source "${String(item.source)}".`);
    }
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

  // Validate dataset_spec modules & anomalies
  const mods = payload.dataset_spec?.modules ?? [];
  const validCatalogAnomalies = new Set<string>();
  if (!Array.isArray(mods) || mods.length === 0) {
    errors.push('dataset_spec.modules must include at least one Healthy 365 module.');
  } else {
    for (const m of mods) {
      if (!isHealthy365ModuleId(m)) {
        errors.push(`Unknown Healthy 365 module in dataset_spec: "${String(m)}".`);
      } else {
        for (const a of HEALTHY365_MODULES[m].anomalyTypes) {
          validCatalogAnomalies.add(`${a.table}:${a.code}`);
        }
      }
    }
  }
  for (const a of payload.dataset_spec?.anomalies ?? []) {
    const key = `${a?.table}:${a?.code}`;
    if (!validCatalogAnomalies.has(key)) {
      warnings.push(`dataset_spec.anomalies references unrecognized table/code "${key}".`);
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

const VALID_RUBRIC_SOURCES = new Set<GeneratedRubricItem['source']>(['any', 'text', 'code', 'diagram']);

/** Normalizes raw LLM rubric items, safely dropping null/non-object entries. */
export function normalizeRubricItems(
  rawRubric: unknown,
  questionId: string,
  options?: { preserveExistingId?: boolean },
): GeneratedRubricItem[] {
  if (!Array.isArray(rawRubric)) return [];
  const preserveId = options?.preserveExistingId ?? false;
  const prefix = questionId || 'Q';
  return rawRubric
    .filter((r): r is Partial<GeneratedRubricItem> => Boolean(r && typeof r === 'object' && !Array.isArray(r)))
    .map((r, idx) => ({
      id: preserveId && typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `${prefix}-${idx + 1}`,
      label: String(r.label ?? '').trim(),
      points: Number(r.points) || 0,
      patterns: Array.isArray(r.patterns) ? r.patterns.map(String) : [],
      match: r.match === 'all' ? 'all' : 'any',
      source: VALID_RUBRIC_SOURCES.has(r.source as GeneratedRubricItem['source'])
        ? (r.source as GeneratedRubricItem['source'])
        : 'any',
    }));
}

/** Ensures normalized rubric IDs, defaults, and safe dataset_spec bounds before saving or synthesizing. */
export function normalizeDatabricksEdition(text: string): string {
  return text.replace(/\bDatabricks\s+Community\s+Edition\b/gi, 'Databricks Free Edition');
}

export function normalizeGeneratedPayload(
  raw: GeneratedAssessmentPayload,
  fallbackModules: Healthy365ModuleId[],
): GeneratedAssessmentPayload {
  const safeRaw = raw && typeof raw === 'object' ? raw : ({} as Partial<GeneratedAssessmentPayload>);
  const rawModules = Array.isArray(safeRaw.dataset_spec?.modules) ? safeRaw.dataset_spec.modules : [];
  const validMods = [...new Set(rawModules.map(String).filter(isHealthy365ModuleId))];
  const modules = validMods.length ? validMods : fallbackModules;
  const normalizedSections: Record<string, string> = {};
  const rawSections =
    safeRaw.sections && typeof safeRaw.sections === 'object' && !Array.isArray(safeRaw.sections)
      ? safeRaw.sections
      : {};
  for (const [k, v] of Object.entries(rawSections)) {
    const key = String(k).trim().toUpperCase();
    if (key && key !== '__PROTO__' && key !== 'CONSTRUCTOR' && key !== 'PROTOTYPE') {
      normalizedSections[key] = String(v ?? '').trim();
    }
  }

  const rawQuestions = Array.isArray(safeRaw.questions)
    ? safeRaw.questions.filter((q): q is GeneratedQuestion => Boolean(q && typeof q === 'object' && !Array.isArray(q)))
    : [];

  const rawAnomalies = Array.isArray(safeRaw.dataset_spec?.anomalies)
    ? safeRaw.dataset_spec.anomalies
        .filter((a) => Boolean(a && typeof a === 'object' && !Array.isArray(a)))
        .map((a) => ({
          table: String(a.table ?? '').trim(),
          code: String(a.code ?? '').trim(),
          rate: Number.isFinite(Number(a.rate)) ? Number(a.rate) : 0.03,
          ...(typeof a.notes === 'string' && a.notes.trim() ? { notes: a.notes.trim() } : {}),
        }))
        .filter((a) => a.table && a.code)
    : [];

  return {
    assessment_info: {
      title: String(safeRaw.assessment_info?.title ?? 'Healthy 365 Data Engineering Assessment').trim(),
      intro_md: normalizeDatabricksEdition(String(safeRaw.assessment_info?.intro_md ?? '').trim()),
    },
    sections: normalizedSections,
    questions: rawQuestions.map((q) => {
      const qId = String(q.id ?? '').trim().toUpperCase();
      return {
        id: qId,
        section: String(q.section ?? 'A').trim().toUpperCase(),
        title: String(q.title ?? '').trim(),
        answer_type: (['rich_text', 'code', 'diagram_plus_text'].includes(q.answer_type)
          ? q.answer_type
          : 'rich_text') as GeneratedQuestion['answer_type'],
        max_score: Number(q.max_score) || 0,
        prompt_md: normalizeDatabricksEdition(String(q.prompt_md ?? '').trim()),
        model_answer_md: normalizeDatabricksEdition(String(q.model_answer_md ?? '').trim()),
        rubric: normalizeRubricItems(q.rubric, qId, { preserveExistingId: true }),
      };
    }),
    dataset_spec: {
      user_count: Math.round(
        Math.min(DATASET_USER_COUNT_MAX, Math.max(DATASET_USER_COUNT_MIN, Number(safeRaw.dataset_spec?.user_count) || 250)),
      ),
      days: Math.round(
        Math.min(DATASET_DAYS_MAX, Math.max(DATASET_DAYS_MIN, Number(safeRaw.dataset_spec?.days) || 28)),
      ),
      start_date: isValidIsoDate(safeRaw.dataset_spec?.start_date ?? '')
        ? safeRaw.dataset_spec!.start_date
        : '2026-10-01',
      modules,
      anomalies: rawAnomalies,
    },
  };
}
