// Supabase Edge Function: admin-only AI Healthy 365 assessment & sample-data generator.
// Actions:
//   status               {}                                                                 -> { configuredProviders, defaultProvider }
//   generate_variation   { cycleName, variationTheme, modules, difficulty, questionCount?,
//                          provider?, model?, seed?, customInstructions? }                  -> { assessment, validation, anomalies }
//   regenerate_question  { assessmentId, questionId, provider?, model?, instructions? }     -> { question, answerKey, validation }
//   regenerate_data      { assessmentId, seed? }                                            -> { sampleDataFiles, anomalies }
// Deploy: supabase functions deploy ai-generate-assessment
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  isHealthy365ModuleId,
  slugify,
  type AiProviderName,
  type DatasetSpec,
  type DifficultyLevel,
  type GeneratedAssessmentPayload,
  type GeneratedQuestion,
  type Healthy365ModuleId,
} from '../_shared/ai/healthy365Domain.ts';
import { callLlmJson, DEFAULT_MODELS, extractJsonObject, LlmTimeoutError } from '../_shared/ai/llmProviders.ts';
import { buildCorsHeaders, warnIfCorsWildcard } from '../_shared/ai/cors.ts';
import {
  ASSESSMENT_JSON_SCHEMA,
  buildRepairPrompt,
  buildSingleQuestionPrompt,
  buildVariationPrompt,
  SINGLE_QUESTION_JSON_SCHEMA,
  SYSTEM_PROMPT,
} from '../_shared/ai/promptBuilder.ts';
import { normalizeGeneratedPayload, validateGeneratedAssessment, validateQuestion } from '../_shared/ai/validator.ts';
import { synthesizeHealthy365Dataset } from '../_shared/ai/healthy365DataGen.ts';
import { buildZip } from '../_shared/ai/zipBuilder.ts';

const ALLOWED_ORIGIN_ENV = Deno.env.get('ALLOWED_ORIGIN');
warnIfCorsWildcard('ai-generate-assessment', ALLOWED_ORIGIN_ENV);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODEL_NAME_RE = /^[A-Za-z0-9._:/-]{1,120}$/;
const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,120}$/;
const DATA_BUCKET = 'assessment-data';
// Overall LLM budget kept inside Supabase's 150s wall-clock limit so Stage 3 (ZIP + DB) finishes cleanly.
const GENERATE_VARIATION_LLM_BUDGET_MS = 120_000;
const REGENERATE_QUESTION_LLM_BUDGET_MS = 110_000;
const MIN_REPAIR_BUDGET_MS = 30_000;

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  let out = raw.replace(/([?&]key=)[^&\s)]+/gi, '$1[REDACTED]');
  for (const secret of Object.values(getProviderKeys())) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join('[REDACTED]');
    }
  }
  return out;
}

function getProviderKeys(): Record<AiProviderName, string> {
  return {
    gemini: Deno.env.get('GEMINI_API_KEY') ?? '',
    openai: Deno.env.get('OPENAI_API_KEY') ?? '',
    anthropic: Deno.env.get('ANTHROPIC_API_KEY') ?? '',
  };
}

function parseInt4Seed(raw: unknown): number {
  if (raw !== undefined && raw !== null && raw !== '') {
    const n = Number(raw);
    if (Number.isFinite(n)) {
      const t = Math.trunc(Math.abs(n));
      return t <= 2_147_483_647 ? t : t % 2_147_483_647;
    }
  }
  return Math.floor(1000 + Math.random() * 8999);
}

function resolveDatasetSpec(rawSpec: unknown, fallbackModules: Healthy365ModuleId[]): DatasetSpec {
  const rec = rawSpec && typeof rawSpec === 'object' ? (rawSpec as Record<string, unknown>) : {};
  const rawMods = Array.isArray(rec.modules)
    ? [...new Set(rec.modules.map(String).filter(isHealthy365ModuleId))]
    : [];
  const modules = rawMods.length
    ? rawMods
    : fallbackModules.length
      ? fallbackModules
      : (['heart_rate_mvpa', 'steps_nsc'] as Healthy365ModuleId[]);
  const rawAnomalies = Array.isArray(rec.anomalies)
    ? rec.anomalies.filter((a) => Boolean(a && typeof a === 'object' && !Array.isArray(a)))
    : [];
  return {
    user_count: Number.isFinite(Number(rec.user_count)) ? Number(rec.user_count) : 250,
    days: Number.isFinite(Number(rec.days)) ? Number(rec.days) : 28,
    start_date: typeof rec.start_date === 'string' && rec.start_date ? rec.start_date : '2026-10-01',
    modules,
    anomalies: rawAnomalies as DatasetSpec['anomalies'],
  };
}

function resolveProvider(requested?: string): { provider: AiProviderName; apiKey: string; model: string } {
  const keys = getProviderKeys();
  const envDefault = (Deno.env.get('AI_PROVIDER') ?? 'gemini').toLowerCase() as AiProviderName;
  const candidate = (requested?.toLowerCase() || envDefault) as AiProviderName;
  if (!(['gemini', 'openai', 'anthropic'] as const).includes(candidate)) {
    throw new Error(`Unsupported AI provider "${requested}". Choose gemini, openai, or anthropic.`);
  }
  const apiKey = keys[candidate];
  if (!apiKey) {
    throw new Error(
      `API key for "${candidate}" is not configured in Supabase Edge Function secrets. Set ${candidate.toUpperCase()}_API_KEY.`,
    );
  }
  // Only apply generic AI_MODEL to the default provider so switching providers never sends e.g. a Gemini model to OpenAI
  const providerModelEnv = Deno.env.get(`${candidate.toUpperCase()}_MODEL`);
  const genericModelEnv = candidate === envDefault ? Deno.env.get('AI_MODEL') : undefined;
  const model = providerModelEnv || genericModelEnv || DEFAULT_MODELS[candidate];
  return { provider: candidate, apiKey, model };
}

Deno.serve(async (req) => {
  const corsHeaders = buildCorsHeaders(req.headers.get('Origin'), ALLOWED_ORIGIN_ENV);
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const authHeader = req.headers.get('Authorization') ?? '';
  const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } });
  const { data: userData, error: userErr } = await userClient.auth.getUser();
  if (userErr || !userData.user) return json({ error: 'Not signed in' }, 401);
  const { data: adminRow, error: adminErr } = await userClient
    .from('admins')
    .select('user_id')
    .eq('user_id', userData.user.id)
    .maybeSingle();
  if (adminErr) return json({ error: adminErr.message }, 500);
  if (!adminRow) return json({ error: 'Admin access required' }, 403);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return json({ error: 'JSON body must be an object' }, 400);
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  try {
    switch (body.action) {
      case 'status': {
        const keys = getProviderKeys();
        const configuredProviders = (['gemini', 'openai', 'anthropic'] as const).filter((p) => Boolean(keys[p]));
        const envDefault = (Deno.env.get('AI_PROVIDER') ?? 'gemini').toLowerCase() as AiProviderName;
        const defaultProvider = configuredProviders.includes(envDefault)
          ? envDefault
          : configuredProviders[0] ?? 'gemini';
        return json({ configuredProviders, defaultProvider, defaultModels: DEFAULT_MODELS });
      }

      case 'generate_variation': {
        const cycleName = String(body.cycleName ?? '').trim();
        const variationTheme = String(body.variationTheme ?? '').trim();
        const difficulty = (['intern', 'junior', 'mid'].includes(String(body.difficulty))
          ? String(body.difficulty)
          : 'intern') as DifficultyLevel;
        const rawModules = Array.isArray(body.modules) ? body.modules.map(String) : [];
        const modules = [...new Set(rawModules.filter(isHealthy365ModuleId))];
        const questionCount = Math.min(20, Math.max(5, Number(body.questionCount) || 13));
        const seed = parseInt4Seed(body.seed);
        const customInstructions = String(body.customInstructions ?? '').trim() || undefined;

        if (!cycleName) return json({ error: 'Cycle name is required' }, 400);
        if (!variationTheme) return json({ error: 'Variation theme is required' }, 400);
        if (!modules.length) return json({ error: 'Select at least one Healthy 365 module' }, 400);

        const resolved = resolveProvider(body.provider ? String(body.provider) : undefined);
        const model = body.model ? String(body.model).trim() : resolved.model;
        if (!MODEL_NAME_RE.test(model)) {
          return json({ error: 'Invalid model identifier format' }, 400);
        }
        const startedAt = Date.now();
        const deadlineMs = startedAt + GENERATE_VARIATION_LLM_BUDGET_MS;

        // Stage 1: LLM Structured Generation (shares one overall deadline across any fallbacks)
        console.log(
          `[ai-generate] stage1 start provider=${resolved.provider} model=${model} questions=${questionCount} modules=${modules.join(',')}`,
        );
        const prompt = buildVariationPrompt({
          cycleName,
          variationTheme,
          modules,
          difficulty,
          questionCount,
          seed,
          customInstructions,
        });
        const llmRes = await callLlmJson(
          {
            provider: resolved.provider,
            apiKey: resolved.apiKey,
            model,
            jsonSchema: ASSESSMENT_JSON_SCHEMA,
            deadlineMs,
          },
          SYSTEM_PROMPT,
          prompt,
        );
        console.log(`[ai-generate] stage1 model=${llmRes.model} chars=${llmRes.rawText.length} ms=${Date.now() - startedAt}`);
        let payload = normalizeGeneratedPayload(
          extractJsonObject<GeneratedAssessmentPayload>(llmRes.rawText),
          modules,
        );

        // Stage 2: Validation & optional 1-shot targeted repair pass within the same overall deadline
        let validation = validateGeneratedAssessment(payload);
        if (!validation.valid && deadlineMs - Date.now() >= MIN_REPAIR_BUDGET_MS) {
          try {
            const repairRes = await callLlmJson(
              {
                provider: resolved.provider,
                apiKey: resolved.apiKey,
                model: llmRes.model,
                temperature: 0.2,
                jsonSchema: ASSESSMENT_JSON_SCHEMA,
                deadlineMs,
                disableFallbacks: true,
              },
              SYSTEM_PROMPT,
              buildRepairPrompt(payload, validation.errors),
            );
            payload = normalizeGeneratedPayload(
              extractJsonObject<GeneratedAssessmentPayload>(repairRes.rawText),
              modules,
            );
            validation = validateGeneratedAssessment(payload);
            console.log(`[ai-generate] stage2 repaired valid=${validation.valid} ms=${Date.now() - startedAt}`);
          } catch (repairErr) {
            console.warn(`[ai-generate] stage2 repair skipped after error: ${sanitizeErrorMessage(repairErr)}`);
          }
        }

        if (!payload.questions.length) {
          return json({ error: 'AI generation returned zero questions. Please retry.' }, 502);
        }

        // Stage 3: Deterministic Healthy 365 Synthetic CSV & ZIP Generation
        const synthesized = synthesizeHealthy365Dataset(payload.dataset_spec, seed, payload.assessment_info.title);
        const zipBytes = await buildZip(
          synthesized.files.map((f) => ({ filename: f.filename, content: f.content })),
        );
        console.log(`[ai-generate] stage3 zipBytes=${zipBytes.length} ms=${Date.now() - startedAt}`);

        const uniqueSuffix = `${seed}-${crypto.randomUUID().slice(0, 8)}`;
        const slugBase = slugify(`${cycleName}-${variationTheme}`).slice(0, 42) || 'healthy365-variation';
        const slug = `${slugBase}-${uniqueSuffix}`;
        const sampleDataPath = `variations/${slug}/sample_data.zip`;

        const { error: uploadErr } = await admin.storage
          .from(DATA_BUCKET)
          .upload(sampleDataPath, zipBytes, { contentType: 'application/zip', upsert: true });
        if (uploadErr) return json({ error: `Failed to upload sample data ZIP: ${uploadErr.message}` }, 500);

        const cleanupUpload = async () => {
          const { error: rmErr } = await admin.storage.from(DATA_BUCKET).remove([sampleDataPath]);
          if (rmErr) console.warn(`[ai-generate] failed to clean up uploaded ZIP ${sampleDataPath}: ${rmErr.message}`);
        };

        // Persist draft assessment, questions, answer_key, and admin-only generation log
        const { data: assessment, error: aErr } = await admin
          .from('assessments')
          .insert({
            slug,
            cycle_name: cycleName,
            title: payload.assessment_info.title,
            intro_md: payload.assessment_info.intro_md,
            domain_modules: payload.dataset_spec.modules,
            sample_data_path: sampleDataPath,
            sample_data_files: synthesized.sampleDataManifest,
            status: 'draft',
            total_marks: validation.totalMarks || 100,
            created_by: userData.user.id,
          })
          .select()
          .single();
        if (aErr || !assessment) {
          await cleanupUpload();
          return json({ error: `Failed to save assessment: ${aErr?.message ?? 'unknown error'}` }, 500);
        }

        const rollbackAssessment = async () => {
          const { error: delErr } = await admin.from('assessments').delete().eq('id', assessment.id);
          if (delErr) console.warn(`[ai-generate] failed to roll back assessment ${assessment.id}: ${delErr.message}`);
          await cleanupUpload();
        };

        const qRows = payload.questions.map((q, i) => ({
          assessment_id: assessment.id,
          id: q.id,
          section: q.section,
          section_title: payload.sections[q.section] ?? `Section ${q.section}`,
          sort_order: i + 1,
          title: q.title,
          prompt_md: q.prompt_md,
          answer_type: q.answer_type,
          max_score: q.max_score,
        }));
        const { error: qErr } = await admin.from('questions').insert(qRows);
        if (qErr) {
          await rollbackAssessment();
          return json({ error: `Failed to save questions: ${qErr.message}` }, 500);
        }

        const kRows = payload.questions.map((q) => ({
          assessment_id: assessment.id,
          question_id: q.id,
          model_answer_md: q.model_answer_md,
          rubric: q.rubric,
        }));
        const { error: kErr } = await admin.from('answer_key').insert(kRows);
        if (kErr) {
          await rollbackAssessment();
          return json({ error: `Failed to save answer key: ${kErr.message}` }, 500);
        }

        const { error: logErr } = await admin.from('assessment_generation_logs').insert({
          assessment_id: assessment.id,
          provider: llmRes.provider,
          model: llmRes.model,
          variation_theme: variationTheme,
          difficulty,
          seed,
          dataset_spec: payload.dataset_spec,
          anomaly_manifest: synthesized.anomalyManifest,
          validation_report: validation,
          created_by: userData.user.id,
        });
        if (logErr) {
          await rollbackAssessment();
          return json({ error: `Failed to save generation log: ${logErr.message}` }, 500);
        }

        return json({ assessment, validation, anomalies: synthesized.anomalyManifest });
      }

      case 'regenerate_question': {
        const assessmentId = String(body.assessmentId ?? '');
        const questionId = String(body.questionId ?? '');
        const instructions = String(body.instructions ?? '').trim() || undefined;
        if (!UUID.test(assessmentId) || !questionId) return json({ error: 'Invalid assessmentId or questionId' }, 400);

        const [aRes, qRes, kRes, logRes] = await Promise.all([
          admin.from('assessments').select('*').eq('id', assessmentId).maybeSingle(),
          admin.from('questions').select('*').eq('assessment_id', assessmentId).eq('id', questionId).maybeSingle(),
          admin.from('answer_key').select('*').eq('assessment_id', assessmentId).eq('question_id', questionId).maybeSingle(),
          admin
            .from('assessment_generation_logs')
            .select('*')
            .eq('assessment_id', assessmentId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
        ]);
        if (aRes.error || qRes.error || kRes.error || logRes.error) {
          return json({ error: (aRes.error ?? qRes.error ?? kRes.error ?? logRes.error)!.message }, 500);
        }
        const assessment = aRes.data;
        const qRow = qRes.data;
        const kRow = kRes.data;
        const logRow = logRes.data;
        if (!assessment || !qRow) return json({ error: 'Assessment or question not found' }, 404);
        if (assessment.status !== 'draft') {
          return json({ error: 'Only draft assessments can be regenerated. Clone this variation first.' }, 400);
        }

        const resolved = resolveProvider(body.provider ? String(body.provider) : undefined);
        const model = body.model ? String(body.model).trim() : resolved.model;
        if (!MODEL_NAME_RE.test(model)) {
          return json({ error: 'Invalid model identifier format' }, 400);
        }

        const rawModules: string[] = Array.isArray(assessment.domain_modules) ? assessment.domain_modules.map(String) : [];
        const modules = [...new Set(rawModules.filter(isHealthy365ModuleId))];
        const existingQuestion: GeneratedQuestion = {
          id: qRow.id,
          section: qRow.section,
          title: qRow.title,
          answer_type: qRow.answer_type,
          max_score: Number(qRow.max_score),
          prompt_md: qRow.prompt_md,
          model_answer_md: kRow?.model_answer_md ?? '',
          rubric: kRow?.rubric ?? [],
        };

        const prompt = buildSingleQuestionPrompt(
          {
            assessment_info: { title: assessment.title, intro_md: assessment.intro_md },
            sections: { [qRow.section]: qRow.section_title },
            dataset_spec: resolveDatasetSpec(logRow?.dataset_spec, modules),
          },
          existingQuestion,
          instructions,
        );

        console.log(
          `[ai-generate] regenerate_question start provider=${resolved.provider} model=${model} questionId=${questionId}`,
        );
        const llmRes = await callLlmJson(
          {
            provider: resolved.provider,
            apiKey: resolved.apiKey,
            model,
            jsonSchema: SINGLE_QUESTION_JSON_SCHEMA,
            deadlineMs: Date.now() + REGENERATE_QUESTION_LLM_BUDGET_MS,
          },
          SYSTEM_PROMPT,
          prompt,
        );
        const rawQ = extractJsonObject<GeneratedQuestion>(llmRes.rawText);
        const nextQ: GeneratedQuestion = {
          id: qRow.id,
          section: qRow.section,
          title: String(rawQ.title ?? qRow.title).trim(),
          answer_type: qRow.answer_type,
          max_score: Number(qRow.max_score),
          prompt_md: String(rawQ.prompt_md ?? '').trim(),
          model_answer_md: String(rawQ.model_answer_md ?? '').trim(),
          rubric: (Array.isArray(rawQ.rubric) ? rawQ.rubric : []).map((r, idx) => ({
            id: `${qRow.id}-${idx + 1}`,
            label: String(r.label ?? '').trim(),
            points: Number(r.points) || 0,
            patterns: Array.isArray(r.patterns) ? r.patterns.map(String) : [],
            match: r.match === 'all' ? 'all' : 'any',
            source: (['any', 'text', 'code', 'diagram'].includes(r.source) ? r.source : 'any'),
          })),
        };

        const qCheck = validateQuestion(nextQ, { [qRow.section]: qRow.section_title });
        const blockingErrors = qCheck.errors.filter(
          (e) =>
            e.includes('missing prompt_md') ||
            e.includes('missing model_answer_md') ||
            e.includes('missing title') ||
            e.includes('must have at least one') ||
            e.includes('bad regex') ||
            e.includes('rubric points') ||
            e.includes('positive number'),
        );
        if (blockingErrors.length) {
          return json({ error: `Regenerated question failed validation: ${blockingErrors.join('; ')}` }, 422);
        }

        // Re-check draft status right before writing (prevents TOCTOU overwrite if published during LLM call)
        const { data: freshAssessment, error: freshErr } = await admin
          .from('assessments')
          .select('status')
          .eq('id', assessmentId)
          .maybeSingle();
        if (freshErr) return json({ error: freshErr.message }, 500);
        if (!freshAssessment || freshAssessment.status !== 'draft') {
          return json({ error: 'Assessment is no longer in draft status; regeneration aborted.' }, 409);
        }

        const { data: updatedQ, error: uqErr } = await admin
          .from('questions')
          .update({ title: nextQ.title, prompt_md: nextQ.prompt_md })
          .eq('assessment_id', assessmentId)
          .eq('id', questionId)
          .select()
          .single();
        if (uqErr) return json({ error: uqErr.message }, 500);

        const { data: updatedK, error: ukErr } = await admin
          .from('answer_key')
          .upsert({
            assessment_id: assessmentId,
            question_id: questionId,
            model_answer_md: nextQ.model_answer_md,
            rubric: nextQ.rubric,
          })
          .select()
          .single();
        if (ukErr) {
          // Restore previous question text to avoid mismatched question / answer key
          await admin
            .from('questions')
            .update({ title: qRow.title, prompt_md: qRow.prompt_md })
            .eq('assessment_id', assessmentId)
            .eq('id', questionId);
          return json({ error: ukErr.message }, 500);
        }
        return json({ question: updatedQ, answerKey: updatedK, validation: qCheck });
      }

      case 'regenerate_data': {
        const assessmentId = String(body.assessmentId ?? '');
        if (!UUID.test(assessmentId)) return json({ error: 'Invalid assessmentId' }, 400);

        const [aRes, logRes] = await Promise.all([
          admin.from('assessments').select('*').eq('id', assessmentId).maybeSingle(),
          admin
            .from('assessment_generation_logs')
            .select('*')
            .eq('assessment_id', assessmentId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
        ]);
        if (aRes.error || logRes.error) {
          return json({ error: (aRes.error ?? logRes.error)!.message }, 500);
        }
        const assessment = aRes.data;
        const logRow = logRes.data;
        if (!assessment) return json({ error: 'Assessment not found' }, 404);
        if (assessment.status !== 'draft') {
          return json({ error: 'Only draft assessments can regenerate sample data.' }, 400);
        }

        const seed = parseInt4Seed(body.seed);
        const rawModules: string[] = Array.isArray(assessment.domain_modules) ? assessment.domain_modules.map(String) : [];
        const modules = [...new Set(rawModules.filter(isHealthy365ModuleId))];
        const datasetSpec = resolveDatasetSpec(logRow?.dataset_spec, modules);

        const synthesized = synthesizeHealthy365Dataset(datasetSpec, seed, assessment.title);
        const zipBytes = await buildZip(synthesized.files.map((f) => ({ filename: f.filename, content: f.content })));
        const safeSlug = SAFE_SLUG_RE.test(String(assessment.slug ?? ''))
          ? String(assessment.slug)
          : slugify(String(assessment.slug ?? assessment.id)) || assessment.id;
        const previousPath = typeof assessment.sample_data_path === 'string' ? assessment.sample_data_path : null;
        // Upload to a fresh versioned path first so a concurrent publish can never have its live ZIP overwritten.
        const sampleDataPath = `variations/${safeSlug}/sample_data_${seed}_${crypto.randomUUID().slice(0, 8)}.zip`;

        const { error: upErr } = await admin.storage
          .from(DATA_BUCKET)
          .upload(sampleDataPath, zipBytes, { contentType: 'application/zip', upsert: false });
        if (upErr) return json({ error: upErr.message }, 500);

        const cleanupNewUpload = async () => {
          const { error: rmErr } = await admin.storage.from(DATA_BUCKET).remove([sampleDataPath]);
          if (rmErr) console.warn(`[ai-generate] failed to clean up regenerated ZIP ${sampleDataPath}: ${rmErr.message}`);
        };

        const { data: updatedRows, error: updErr } = await admin
          .from('assessments')
          .update({ sample_data_path: sampleDataPath, sample_data_files: synthesized.sampleDataManifest })
          .eq('id', assessmentId)
          .eq('status', 'draft')
          .select('id');
        if (updErr) {
          await cleanupNewUpload();
          return json({ error: updErr.message }, 500);
        }
        if (!updatedRows?.length) {
          await cleanupNewUpload();
          return json({ error: 'Assessment is no longer in draft status.' }, 409);
        }

        const { error: logErr } = await admin.from('assessment_generation_logs').insert({
          assessment_id: assessmentId,
          provider: logRow?.provider ?? 'manual',
          model: logRow?.model ?? 'data-synth',
          variation_theme: logRow?.variation_theme ?? assessment.title,
          difficulty: logRow?.difficulty ?? 'intern',
          seed,
          dataset_spec: datasetSpec,
          anomaly_manifest: synthesized.anomalyManifest,
          validation_report: logRow?.validation_report ?? {},
          created_by: userData.user.id,
        });
        if (logErr) return json({ error: logErr.message }, 500);

        // Best-effort cleanup of the previous unshared ZIP to conserve free-tier storage
        if (previousPath && previousPath !== sampleDataPath) {
          const { data: sharedPrev, error: sharedPrevErr } = await admin
            .from('assessments')
            .select('id')
            .eq('sample_data_path', previousPath)
            .neq('id', assessmentId)
            .limit(1);
          if (!sharedPrevErr && !sharedPrev?.length) {
            const { error: rmPrevErr } = await admin.storage.from(DATA_BUCKET).remove([previousPath]);
            if (rmPrevErr) console.warn(`[ai-generate] failed to remove old ZIP ${previousPath}: ${rmPrevErr.message}`);
          }
        }

        return json({ sampleDataFiles: synthesized.sampleDataManifest, anomalies: synthesized.anomalyManifest, seed });
      }

      default:
        return json({ error: 'Unknown action' }, 400);
    }
  } catch (e) {
    if (e instanceof LlmTimeoutError) {
      const detail = sanitizeErrorMessage(e);
      console.error(`[ai-generate] timeout: ${detail}`);
      return json(
        {
          error: `AI generation timed out before completing (${detail}). Try fewer questions, switch AI provider/model, or retry.`,
        },
        504,
      );
    }
    console.error(`[ai-generate] error: ${sanitizeErrorMessage(e)}`);
    return json({ error: sanitizeErrorMessage(e) }, 500);
  }
});
