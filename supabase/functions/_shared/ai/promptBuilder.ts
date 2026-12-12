// Structured prompt builders for generating Healthy 365 data-engineering assessment variations,
// single-question regenerations, and validation-repair passes.

import {
  HEALTHY365_MODULES,
  tablesForModules,
  type DifficultyLevel,
  type GeneratedAssessmentPayload,
  type GeneratedQuestion,
  type Healthy365ModuleId,
} from './healthy365Domain.ts';

export interface GenerationRequestParams {
  cycleName: string;
  variationTheme: string;
  modules: Healthy365ModuleId[];
  difficulty: DifficultyLevel;
  questionCount?: number;
  seed: number;
  customInstructions?: string;
}

function formatSchemaContext(modules: Healthy365ModuleId[]): string {
  const tables = tablesForModules(modules);
  const rules = modules.flatMap((m) => HEALTHY365_MODULES[m]?.hpbRules ?? []);
  const anomalies = modules.flatMap((m) => {
    const def = HEALTHY365_MODULES[m];
    if (!def) return [];
    const primaryTable = def.tables[0]?.tableName ?? 'users';
    return def.anomalyTypes.map((a) => `- table "${primaryTable}", code "${a.code}": ${a.description}`);
  });

  const tableLines = tables.map((t) => {
    const cols = t.columns.map((c) => `  - ${c.name} (${c.type}): ${c.description}`).join('\n');
    return `### ${t.filename} (table: ${t.tableName})\n${t.description}\n${cols}`;
  });

  return [
    '## Singapore Healthy 365 (HPB) Domain Rules',
    ...rules.map((r) => `- ${r}`),
    '',
    '## Available Sample Dataset Schemas (EXACT column names)',
    ...tableLines,
    '',
    '## Available Plantable Data-Quality Anomalies (choose 4-8 in dataset_spec.anomalies)',
    ...anomalies,
  ].join('\n');
}

export const SYSTEM_PROMPT = `You are a Principal Data Engineer at Singapore's Health Promotion Board (HPB) designing realistic, production-grade Data Engineering technical assessments anchored on the Healthy 365 mobile app.

Your output MUST be a single valid JSON object (no markdown fences, no commentary outside JSON) that strictly follows the requested schema.

Critical quality rules:
1. Every question MUST feel like a real data engineering task on Healthy 365 data — referencing the exact provided CSV filenames and exact column names.
2. Total max_score across all questions MUST equal EXACTLY 100.
3. For EVERY question, the sum of rubric[].points MUST equal that question's max_score EXACTLY.
4. Every rubric[].patterns entry MUST be a valid JavaScript case-insensitive regex string (escape backslashes cleanly in JSON; never use nested quantifiers like (a+)+).
5. Every model_answer_md MUST be thorough, accurate, and naturally contain the technical concepts matched by its own rubric so that our automated keyword rubric scores every model_answer_md at >= 85% (and off-topic text <= 20%).
6. Include all three answer_type editors across the assessment:
   - "rich_text" for exploration, data quality analysis, governance/PDPA, and pipeline design explanations
   - "diagram_plus_text" for ERD and Star Schema / dimensional modelling questions (candidates draw in Excalidraw and explain in text)
   - "code" for SQL / PySpark engineering questions (provide clean SQL and/or PySpark in model_answer_md)
7. Never put confidential hints or anomaly exact counts inside prompt_md; candidates must discover data quality issues by inspecting the sample CSVs.
8. Inside SQL and PySpark code snippets in model_answer_md, prefer single quotes ('...') over double quotes so JSON escaping stays clean and concise.`;

const RUBRIC_ITEM_JSON_SCHEMA = {
  type: 'object',
  properties: {
    label: { type: 'string' },
    points: { type: 'number' },
    patterns: { type: 'array', items: { type: 'string' } },
    match: { type: 'string', enum: ['any', 'all'] },
    source: { type: 'string', enum: ['any', 'text', 'code', 'diagram'] },
  },
  required: ['label', 'points', 'patterns', 'match', 'source'],
} as const;

export const SINGLE_QUESTION_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    section: { type: 'string' },
    title: { type: 'string' },
    answer_type: { type: 'string', enum: ['rich_text', 'code', 'diagram_plus_text'] },
    max_score: { type: 'number' },
    prompt_md: { type: 'string' },
    model_answer_md: { type: 'string' },
    rubric: { type: 'array', items: RUBRIC_ITEM_JSON_SCHEMA },
  },
  required: ['id', 'section', 'title', 'answer_type', 'max_score', 'prompt_md', 'model_answer_md', 'rubric'],
};

export const ASSESSMENT_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    assessment_info: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        intro_md: { type: 'string' },
      },
      required: ['title', 'intro_md'],
    },
    sections: {
      type: 'object',
      properties: {
        A: { type: 'string' },
        B: { type: 'string' },
        C: { type: 'string' },
        D: { type: 'string' },
      },
      required: ['A', 'B', 'C', 'D'],
    },
    questions: {
      type: 'array',
      items: SINGLE_QUESTION_JSON_SCHEMA,
    },
    dataset_spec: {
      type: 'object',
      properties: {
        user_count: { type: 'integer' },
        days: { type: 'integer' },
        start_date: { type: 'string' },
        modules: {
          type: 'array',
          items: {
            type: 'string',
            enum: [
              'heart_rate_mvpa',
              'steps_nsc',
              'meal_logging_edsh',
              'goals_challenges',
              'badges_healthpoints',
              'sleep_wellness',
            ],
          },
        },
        anomalies: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              table: { type: 'string' },
              code: { type: 'string' },
              rate: { type: 'number' },
              notes: { type: 'string' },
            },
            required: ['table', 'code', 'rate'],
          },
        },
      },
      required: ['user_count', 'days', 'start_date', 'modules', 'anomalies'],
    },
  },
  required: ['assessment_info', 'sections', 'questions', 'dataset_spec'],
};

export function buildVariationPrompt(params: GenerationRequestParams): string {
  const questionCount = params.questionCount ?? 13;
  const schemaContext = formatSchemaContext(params.modules);

  const difficultyGuidance: Record<DifficultyLevel, string> = {
    intern: 'Data Engineering Intern (undergraduate/polytechnic final-year): practical SQL CTEs/window functions, PySpark DataFrame basics, clean ERD & star schema design, practical data quality & Singapore PDPA fundamentals.',
    junior: 'Junior Data Engineer (1-2 years): multi-step window/sessionization SQL & PySpark, SCD Type 2 modelling, incremental CDC/idempotent pipelines, data contracts & SLA observability.',
    mid: 'Mid-level Data Engineer (3-5 years): complex event-time streaming/late-arriving watermark handling, multi-source entity resolution, Lakehouse medallion architecture, cost/partition tuning, and PDPA/health-data governance.',
  };

  return `Generate a fresh, distinct recruitment-cycle variation of the Healthy 365 Data Engineering Technical Assessment.

Recruitment Cycle: ${params.cycleName}
Variation Theme: ${params.variationTheme}
Target Level: ${difficultyGuidance[params.difficulty]}
Variation Seed: ${params.seed} (use this to vary scenarios, business questions, edge cases, and phrasing so prior recruitment cycles' answers cannot be reused)
Question Count: ${questionCount} questions across 4 sections (A, B, C, D), totalling EXACTLY 100 marks.
${params.customInstructions ? `Additional Admin Instructions: ${params.customInstructions}\n` : ''}
Recommended Section Blueprint (adjust mark splits cleanly so total = 100):
- Section A: Data Exploration & Quality (3 questions: mix of rich_text and code)
- Section B: Data Modelling & Warehousing (3 questions: at least 2 diagram_plus_text for ERD & Star Schema + 1 rich_text)
- Section C: SQL & PySpark Engineering (4 questions: all answer_type "code", solving real Healthy 365 analytics/ETL problems on the CSVs)
- Section D: Pipeline Architecture, Governance & PDPA (3 questions: mix of rich_text and optional diagram_plus_text)

${schemaContext}

Return STRICT JSON with this exact top-level shape:
{
  "assessment_info": {
    "title": "Healthy 365 Data Engineering Assessment — <short variation title>",
    "intro_md": "## Scenario\\n... (explain the Healthy 365 context, candidate expectations, time guidance, and high-level list of provided CSVs without revealing planted anomalies)"
  },
  "sections": {
    "A": "Section A: Data Exploration & Quality",
    "B": "Section B: Data Modelling & Warehousing",
    "C": "Section C: SQL & PySpark Engineering",
    "D": "Section D: Pipeline Architecture, Governance & PDPA"
  },
  "questions": [
    {
      "id": "A1",
      "section": "A",
      "title": "Short descriptive title",
      "answer_type": "rich_text",
      "max_score": 8,
      "prompt_md": "Detailed markdown prompt referencing exact CSVs & columns...",
      "model_answer_md": "Complete high-quality model answer...",
      "rubric": [
        {
          "label": "Concise check label",
          "points": 4,
          "patterns": ["\\\\bkeyword1\\\\b", "keyword2"],
          "match": "any",
          "source": "text"
        }
      ]
    }
  ],
  "dataset_spec": {
    "user_count": 300,
    "days": 28,
    "start_date": "2026-10-01",
    "modules": ${JSON.stringify(params.modules)},
    "anomalies": [
      { "table": "heart_rate_telemetry", "code": "impossible_bpm", "rate": 0.03, "notes": "Sensor spikes >235 and dropouts <=25" }
    ]
  }
}

Rules for rubric.source:
- For "rich_text" questions, use "text" or "any".
- For "code" questions, use "code" or "any".
- For "diagram_plus_text" questions, use "text", "diagram", or "any" (note: during self-check model_answer_md is checked as text+diagram, so ensure model_answer_md explicitly names entities, PK/FK keys, fact/dim tables, and relationships).`;
}

export function buildSingleQuestionPrompt(
  existing: Pick<GeneratedAssessmentPayload, 'assessment_info' | 'sections' | 'dataset_spec'>,
  questionToReplace: GeneratedQuestion,
  instructions?: string,
): string {
  const schemaContext = formatSchemaContext(existing.dataset_spec.modules);
  return `Regenerate ONE fresh replacement question for an existing Healthy 365 Data Engineering assessment variation.

Assessment Title: ${existing.assessment_info.title}
Target Question ID: ${questionToReplace.id}
Section: ${questionToReplace.section} (${existing.sections[questionToReplace.section] ?? ''})
Required answer_type: ${questionToReplace.answer_type}
Required max_score: ${questionToReplace.max_score} (rubric points MUST sum to EXACTLY ${questionToReplace.max_score})
Previous Title (make the new question meaningfully different): ${questionToReplace.title}
${instructions ? `Admin Instructions: ${instructions}\n` : ''}
${schemaContext}

Return STRICT JSON for the single question object:
{
  "id": "${questionToReplace.id}",
  "section": "${questionToReplace.section}",
  "title": "...",
  "answer_type": "${questionToReplace.answer_type}",
  "max_score": ${questionToReplace.max_score},
  "prompt_md": "...",
  "model_answer_md": "...",
  "rubric": [
    { "label": "...", "points": ..., "patterns": ["..."], "match": "any", "source": "any" }
  ]
}`;
}

export function buildRepairPrompt(
  payload: GeneratedAssessmentPayload,
  issues: string[],
): string {
  return `The previously generated Healthy 365 assessment JSON had the following validation issues:
${issues.map((i) => `- ${i}`).join('\n')}

Fix ONLY what is needed so that:
1. Total max_score across all questions equals EXACTLY 100.
2. Each question's rubric points sum to its max_score EXACTLY.
3. Every regex in rubric[].patterns is valid JS regex without nested quantifiers.
4. Every model_answer_md scores >= 85% against its own rubric (and off-topic text scores <= 20% — avoid overly generic patterns like "\\ba\\b" or ".*").

Return the COMPLETE corrected JSON object with the exact same top-level keys ("assessment_info", "sections", "questions", "dataset_spec").

Current JSON:
${JSON.stringify(payload)}`;
}
