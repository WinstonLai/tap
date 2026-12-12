#!/usr/bin/env node
// Local CLI for generating Healthy 365 AI assessment variations, realistic CSVs, sample_data.zip,
// ground-truth anomaly manifests, and ready-to-run Supabase seed SQL.
//
// Usage:
//   npm run ai:generate -- --cycle "2026-Q3" --preset nsc_mvpa --provider gemini --seed 42
//   npm run ai:generate -- --cycle "2026-Q3" --modules heart_rate_mvpa,steps_nsc --theme "Custom Theme" --dry-run-mock
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import {
  HEALTHY365_MODULES,
  slugify,
  VARIATION_PRESETS,
  type AiProviderName,
  type DifficultyLevel,
  type GeneratedAssessmentPayload,
  type Healthy365ModuleId,
} from '../supabase/functions/_shared/ai/healthy365Domain.ts';
import { callLlmJson, DEFAULT_MODELS, extractJsonObject } from '../supabase/functions/_shared/ai/llmProviders.ts';
import {
  ASSESSMENT_JSON_SCHEMA,
  buildRepairPrompt,
  buildVariationPrompt,
  SYSTEM_PROMPT,
} from '../supabase/functions/_shared/ai/promptBuilder.ts';
import { normalizeGeneratedPayload, validateGeneratedAssessment } from '../supabase/functions/_shared/ai/validator.ts';
import { synthesizeHealthy365Dataset } from '../supabase/functions/_shared/ai/healthy365DataGen.ts';
import { buildZip } from '../supabase/functions/_shared/ai/zipBuilder.ts';
import { buildMockVariationPayload } from '../supabase/functions/_shared/ai/mockVariation.ts';

function loadEnvCli() {
  const envPath = resolve('.env.cli');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[key]) process.env[key] = val;
  }
}

function parseArgs(argv: string[]) {
  const map: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      map[key] = true;
    } else {
      map[key] = next;
      i++;
    }
  }
  return map;
}

async function main() {
  loadEnvCli();
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log(`Healthy 365 AI Assessment Variation CLI

Options:
  --cycle <name>         Recruitment cycle name (default: "2026-Q3")
  --preset <id>          Preset: ${VARIATION_PRESETS.map((p) => p.id).join(' | ')}
  --theme <text>         Custom variation theme (overrides preset default)
  --modules <csv>        Comma-separated Healthy 365 modules: ${Object.keys(HEALTHY365_MODULES).join(',')}
  --difficulty <level>   intern | junior | mid (default: intern)
  --questions <n>        Number of questions (default: 13)
  --seed <int>           Deterministic data/variation seed (default: random)
  --provider <name>      gemini | openai | anthropic (default: env AI_PROVIDER or gemini)
  --model <name>         Optional model override
  --dry-run-mock         Offline smoke-test using synthetic Healthy 365 fixture (no LLM API call)
`);
    process.exit(0);
  }

  const cycleName = String(args.cycle || '2026-Q3');
  const preset = VARIATION_PRESETS.find((p) => p.id === args.preset) ?? VARIATION_PRESETS[0];
  const modules: Healthy365ModuleId[] = args.modules
    ? String(args.modules)
        .split(',')
        .map((s) => s.trim())
        .filter((m): m is Healthy365ModuleId => m in HEALTHY365_MODULES)
    : preset.modules;
  const variationTheme = String(args.theme || preset.defaultTheme);
  const difficulty = (['intern', 'junior', 'mid'].includes(String(args.difficulty))
    ? String(args.difficulty)
    : 'intern') as DifficultyLevel;
  const questionCount = Number(args.questions) || 13;
  const seed = Number(args.seed) || Math.floor(1000 + Math.random() * 8999);
  const dryRunMock = Boolean(args['dry-run-mock']);

  let payload: GeneratedAssessmentPayload;
  let providerUsed = 'mock';
  let modelUsed = 'offline-smoke-fixture';

  if (dryRunMock) {
    console.log(`[CLI] Running offline --dry-run-mock for "${cycleName}" (${variationTheme}), seed=${seed}...`);
    payload = buildMockVariationPayload({ cycleName, variationTheme, modules, difficulty, seed });
  } else {
    const provider = String(args.provider || process.env.AI_PROVIDER || 'gemini').toLowerCase() as AiProviderName;
    const keyMap: Record<AiProviderName, string | undefined> = {
      gemini: process.env.GEMINI_API_KEY,
      openai: process.env.OPENAI_API_KEY,
      anthropic: process.env.ANTHROPIC_API_KEY,
    };
    const apiKey = keyMap[provider] ?? '';
    const model = String(args.model || process.env.AI_MODEL || DEFAULT_MODELS[provider]);
    if (!apiKey) {
      console.error(`Error: ${provider.toUpperCase()}_API_KEY is not set in environment or .env.cli.`);
      console.error('Tip: Pass --dry-run-mock to test the full validation, CSV/ZIP synthesis, and seed pipeline offline.');
      process.exit(1);
    }

    console.log(`[CLI] Generating Healthy 365 variation via ${provider} (${model})...`);
    const prompt = buildVariationPrompt({ cycleName, variationTheme, modules, difficulty, questionCount, seed });
    const llmRes = await callLlmJson(
      { provider, apiKey, model, jsonSchema: ASSESSMENT_JSON_SCHEMA },
      SYSTEM_PROMPT,
      prompt,
    );
    payload = normalizeGeneratedPayload(extractJsonObject<GeneratedAssessmentPayload>(llmRes.rawText), modules);

    const check1 = validateGeneratedAssessment(payload);
    if (!check1.valid) {
      console.log(`[CLI] Running 1-shot AI repair pass for ${check1.errors.length} validation issue(s)...`);
      const repaired = await callLlmJson(
        { provider, apiKey, model, temperature: 0.2, jsonSchema: ASSESSMENT_JSON_SCHEMA },
        SYSTEM_PROMPT,
        buildRepairPrompt(payload, check1.errors),
      );
      payload = normalizeGeneratedPayload(extractJsonObject<GeneratedAssessmentPayload>(repaired.rawText), modules);
    }
    providerUsed = llmRes.provider;
    modelUsed = llmRes.model;
  }

  const validation = validateGeneratedAssessment(payload);
  console.log(
    `[CLI] Validation: ${validation.valid ? 'PASSED' : 'HAS ISSUES'} (${validation.questionCount} questions, ${validation.totalMarks} marks)`,
  );
  if (validation.errors.length) {
    console.error('Errors:\n- ' + validation.errors.join('\n- '));
  }
  if (validation.warnings.length) {
    console.warn('Warnings:\n- ' + validation.warnings.join('\n- '));
  }

  // Stage 2: Deterministic Healthy 365 synthetic CSVs & ZIP
  const synthesized = synthesizeHealthy365Dataset(payload.dataset_spec, seed, payload.assessment_info.title);
  const zipBytes = await buildZip(synthesized.files.map((f) => ({ filename: f.filename, content: f.content })));

  const slug = `${slugify(`${cycleName}-${variationTheme}`).slice(0, 48)}-${seed}`;
  const outDir = resolve('private', 'variations', slug);
  const csvDir = resolve(outDir, 'csv');
  mkdirSync(csvDir, { recursive: true });

  for (const f of synthesized.files) {
    writeFileSync(resolve(csvDir, f.filename), f.content, 'utf8');
  }
  writeFileSync(resolve(outDir, 'sample_data.zip'), zipBytes);
  writeFileSync(
    resolve(outDir, 'ground_truth.json'),
    JSON.stringify(
      {
        slug,
        cycleName,
        variationTheme,
        provider: providerUsed,
        model: modelUsed,
        seed,
        validation,
        anomalies: synthesized.anomalyManifest,
      },
      null,
      2,
    ),
  );

  const contentModule = `// Generated Healthy 365 assessment variation — CONFIDENTIAL, gitignored under private/
export const assessmentMeta = ${JSON.stringify(
    {
      slug,
      cycle_name: cycleName,
      domain_modules: payload.dataset_spec.modules,
      sample_data_path: `variations/${slug}/sample_data.zip`,
      sample_data_files: synthesized.sampleDataManifest,
      status: 'draft',
    },
    null,
    2,
  )};

export const assessmentInfo = ${JSON.stringify(payload.assessment_info, null, 2)};

export const sections = ${JSON.stringify(payload.sections, null, 2)};

export const questions = ${JSON.stringify(payload.questions, null, 2)};
`;
  const contentPath = resolve(outDir, 'assessment_content.mjs');
  writeFileSync(contentPath, contentModule, 'utf8');

  // Generate Supabase seed SQL files
  execFileSync(process.execPath, [resolve('scripts', 'generate-seed.mjs'), contentPath], { stdio: 'inherit' });

  console.log(`\nDone! Generated variation "${slug}":`);
  console.log(`  Content:      private/variations/${slug}/assessment_content.mjs`);
  console.log(`  Sample ZIP:   private/variations/${slug}/sample_data.zip (${(zipBytes.length / 1024).toFixed(1)} KB)`);
  console.log(`  Ground truth: private/variations/${slug}/ground_truth.json (${synthesized.anomalyManifest.length} anomaly types)`);
  console.log(`  Seed SQL:     supabase/seed/${slug}_questions.sql & ${slug}_answer_key.sql`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
