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
  HEALTHY365_MODULES,
  slugify,
  type AiProviderName,
  type DifficultyLevel,
  type GeneratedAssessmentPayload,
  type GeneratedQuestion,
  type Healthy365ModuleId,
} from '../_shared/ai/healthy365Domain.ts';
import { callLlmJson, DEFAULT_MODELS, extractJsonObject } from '../_shared/ai/llmProviders.ts';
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

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '7200',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATA_BUCKET = 'assessment-data';

function getProviderKeys(): Record<AiProviderName, string> {
  return {
    gemini: Deno.env.get('GEMINI_API_KEY') ?? '',
    openai: Deno.env.get('OPENAI_API_KEY') ?? '',
    anthropic: Deno.env.get('ANTHROPIC_API_KEY') ?? '',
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
  const model = Deno.env.get('AI_MODEL') || DEFAULT_MODELS[candidate];
  return { provider: candidate, apiKey, model };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

  const authHeader = req.headers.get('Authorization') ?? '';
  const userClient = createClient(url, anonKey, { global: { headers: { Authorization: authHeader } } });
  const [{ data: userData, error: userErr }, { data: adminRows, error: adminErr }] = await Promise.all([
    userClient.auth.getUser(),
    userClient.from('admins').select('user_id').limit(1),
  ]);
  if (userErr || !userData.user) return json({ error: 'Not signed in' }, 401);
  if (adminErr) return json({ error: adminErr.message }, 500);
  if (!adminRows?.length) return json({ error: 'Admin access required' }, 403);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false } });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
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
        const modules = rawModules.filter((m): m is Healthy365ModuleId => m in HEALTHY365_MODULES);
        const questionCount = Math.min(20, Math.max(5, Number(body.questionCount) || 13));
        const seed = Number(body.seed) || Math.floor(1000 + Math.random() * 8999);
        const customInstructions = String(body.customInstructions ?? '').trim() || undefined;

        if (!cycleName) return json({ error: 'Cycle name is required' }, 400);
        if (!variationTheme) return json({ error: 'Variation theme is required' }, 400);
        if (!modules.length) return json({ error: 'Select at least one Healthy 365 module' }, 400);

        const resolved = resolveProvider(body.provider ? String(body.provider) : undefined);
        const model = body.model ? String(body.model).trim() : resolved.model;
        const startedAt = Date.now();

        // Stage 1: LLM Structured Generation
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
          { provider: resolved.provider, apiKey: resolved.apiKey, model, jsonSchema: ASSESSMENT_JSON_SCHEMA },
          SYSTEM_PROMPT,
          prompt,
        );
        console.log(`[ai-generate] stage1 model=${llmRes.model} chars=${llmRes.rawText.length} ms=${Date.now() - startedAt}`);
        let payload = normalizeGeneratedPayload(
          extractJsonObject<GeneratedAssessmentPayload>(llmRes.rawText),
          modules,
        );

        // Stage 2: Validation & optional 1-shot targeted repair pass (skip if time budget is tight to avoid 150s Edge Function timeout)
        let validation = validateGeneratedAssessment(payload);
        if (!validation.valid && Date.now() - startedAt < 55_000) {
          try {
            const repairRes = await callLlmJson(
              {
                provider: resolved.provider,
                apiKey: resolved.apiKey,
                model: llmRes.model,
                temperature: 0.2,
                jsonSchema: ASSESSMENT_JSON_SCHEMA,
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
            console.warn(`[ai-generate] stage2 repair skipped after error: ${repairErr instanceof Error ? repairErr.message : String(repairErr)}`);
          }
        }

        // Stage 3: Deterministic Healthy 365 Synthetic CSV & ZIP Generation
        const synthesized = synthesizeHealthy365Dataset(payload.dataset_spec, seed, payload.assessment_info.title);
        const zipBytes = await buildZip(
          synthesized.files.map((f) => ({ filename: f.filename, content: f.content })),
        );
        console.log(`[ai-generate] stage3 zipBytes=${zipBytes.length} ms=${Date.now() - startedAt}`);

        const uniqueSuffix = `${seed}-${Date.now().toString(36).slice(-4)}`;
        const slug = `${slugify(`${cycleName}-${variationTheme}`).slice(0, 46)}-${uniqueSuffix}`;
        const sampleDataPath = `variations/${slug}/sample_data.zip`;

        const { error: uploadErr } = await admin.storage
          .from(DATA_BUCKET)
          .upload(sampleDataPath, zipBytes, { contentType: 'application/zip', upsert: true });
        if (uploadErr) return json({ error: `Failed to upload sample data ZIP: ${uploadErr.message}` }, 500);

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
          return json({ error: `Failed to save assessment: ${aErr?.message ?? 'unknown error'}` }, 500);
        }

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
          await admin.from('assessments').delete().eq('id', assessment.id);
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
          await admin.from('assessments').delete().eq('id', assessment.id);
          return json({ error: `Failed to save answer key: ${kErr.message}` }, 500);
        }

        await admin.from('assessment_generation_logs').insert({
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

        return json({ assessment, validation, anomalies: synthesized.anomalyManifest });
      }

      case 'regenerate_question': {
        const assessmentId = String(body.assessmentId ?? '');
        const questionId = String(body.questionId ?? '');
        const instructions = String(body.instructions ?? '').trim() || undefined;
        if (!UUID.test(assessmentId) || !questionId) return json({ error: 'Invalid assessmentId or questionId' }, 400);

        const [{ data: assessment }, { data: qRow }, { data: kRow }, { data: logRow }] = await Promise.all([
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
        if (!assessment || !qRow) return json({ error: 'Assessment or question not found' }, 404);
        if (assessment.status !== 'draft') {
          return json({ error: 'Only draft assessments can be regenerated. Clone this variation first.' }, 400);
        }

        const resolved = resolveProvider(body.provider ? String(body.provider) : undefined);
        const model = body.model ? String(body.model).trim() : resolved.model;

        const modules = (assessment.domain_modules ?? []).filter(
          (m: string): m is Healthy365ModuleId => m in HEALTHY365_MODULES,
        );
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
            dataset_spec: logRow?.dataset_spec ?? {
              user_count: 250,
              days: 28,
              start_date: '2026-10-01',
              modules: modules.length ? modules : ['heart_rate_mvpa', 'steps_nsc'],
              anomalies: [],
            },
          },
          existingQuestion,
          instructions,
        );

        const llmRes = await callLlmJson(
          { provider: resolved.provider, apiKey: resolved.apiKey, model, jsonSchema: SINGLE_QUESTION_JSON_SCHEMA },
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
          rubric: (rawQ.rubric ?? []).map((r, idx) => ({
            id: `${qRow.id}-${idx + 1}`,
            label: String(r.label ?? '').trim(),
            points: Number(r.points) || 0,
            patterns: Array.isArray(r.patterns) ? r.patterns.map(String) : [],
            match: r.match === 'all' ? 'all' : 'any',
            source: (['any', 'text', 'code', 'diagram'].includes(r.source) ? r.source : 'any'),
          })),
        };

        const qCheck = validateQuestion(nextQ, { [qRow.section]: qRow.section_title });

        const [{ data: updatedQ, error: uqErr }, { data: updatedK, error: ukErr }] = await Promise.all([
          admin
            .from('questions')
            .update({ title: nextQ.title, prompt_md: nextQ.prompt_md })
            .eq('assessment_id', assessmentId)
            .eq('id', questionId)
            .select()
            .single(),
          admin
            .from('answer_key')
            .upsert({
              assessment_id: assessmentId,
              question_id: questionId,
              model_answer_md: nextQ.model_answer_md,
              rubric: nextQ.rubric,
            })
            .select()
            .single(),
        ]);
        if (uqErr || ukErr) return json({ error: (uqErr ?? ukErr)!.message }, 500);
        return json({ question: updatedQ, answerKey: updatedK, validation: qCheck });
      }

      case 'regenerate_data': {
        const assessmentId = String(body.assessmentId ?? '');
        if (!UUID.test(assessmentId)) return json({ error: 'Invalid assessmentId' }, 400);

        const [{ data: assessment }, { data: logRow }] = await Promise.all([
          admin.from('assessments').select('*').eq('id', assessmentId).maybeSingle(),
          admin
            .from('assessment_generation_logs')
            .select('*')
            .eq('assessment_id', assessmentId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
        ]);
        if (!assessment) return json({ error: 'Assessment not found' }, 404);
        if (assessment.status !== 'draft') {
          return json({ error: 'Only draft assessments can regenerate sample data.' }, 400);
        }

        const seed = Number(body.seed) || Math.floor(1000 + Math.random() * 8999);
        const modules = (assessment.domain_modules ?? []).filter(
          (m: string): m is Healthy365ModuleId => m in HEALTHY365_MODULES,
        );
        const datasetSpec = logRow?.dataset_spec ?? {
          user_count: 250,
          days: 28,
          start_date: '2026-10-01',
          modules: modules.length ? modules : ['heart_rate_mvpa', 'steps_nsc'],
          anomalies: [],
        };

        const synthesized = synthesizeHealthy365Dataset(datasetSpec, seed, assessment.title);
        const zipBytes = await buildZip(synthesized.files.map((f) => ({ filename: f.filename, content: f.content })));
        const sampleDataPath = assessment.sample_data_path || `variations/${assessment.slug}/sample_data.zip`;

        const { error: upErr } = await admin.storage
          .from(DATA_BUCKET)
          .upload(sampleDataPath, zipBytes, { contentType: 'application/zip', upsert: true });
        if (upErr) return json({ error: upErr.message }, 500);

        await admin
          .from('assessments')
          .update({ sample_data_path: sampleDataPath, sample_data_files: synthesized.sampleDataManifest })
          .eq('id', assessmentId);

        await admin.from('assessment_generation_logs').insert({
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

        return json({ sampleDataFiles: synthesized.sampleDataManifest, anomalies: synthesized.anomalyManifest, seed });
      }

      default:
        return json({ error: 'Unknown action' }, 400);
    }
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
