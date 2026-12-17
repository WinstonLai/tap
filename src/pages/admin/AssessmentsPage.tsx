import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { errorMessage, supabase } from '../../lib/supabase';
import { normalizeDatabricksEdition } from '../../lib/candidateInstructions';
import { fetchAllRows } from '../../lib/paginate';
import type { AnswerKey, Assessment, Candidate, Question } from '../../lib/types';
import {
  HEALTHY365_MODULES,
  slugify,
  VARIATION_PRESETS,
  type AiProviderName,
  type DifficultyLevel,
  type Healthy365ModuleId,
} from '../../../supabase/functions/_shared/ai/healthy365Domain';
import { formatDateTime } from '../../lib/format';
import AdminHeader from './AdminHeader';
import { Alert, assessmentStatusTone, Badge, Button, Modal, Spinner } from '../../components/ui';

interface AiStatusInfo {
  configuredProviders: AiProviderName[];
  defaultProvider: AiProviderName;
  defaultModels?: Record<AiProviderName, string>;
}

export default function AssessmentsPage() {
  const navigate = useNavigate();

  const [assessments, setAssessments] = useState<Assessment[]>([]);
  const [candidateCounts, setCandidateCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [aiStatus, setAiStatus] = useState<AiStatusInfo | null>(null);

  // AI Studio Wizard modal state
  const [wizardOpen, setWizardOpen] = useState(false);
  const [cycleName, setCycleName] = useState('2026-Q3 Data Engineering Interns');
  const [presetId, setPresetId] = useState(VARIATION_PRESETS[0].id);
  const [variationTheme, setVariationTheme] = useState(VARIATION_PRESETS[0].defaultTheme);
  const [modules, setModules] = useState<Healthy365ModuleId[]>(VARIATION_PRESETS[0].modules);
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('intern');
  const [questionCount, setQuestionCount] = useState(13);
  const [seed, setSeed] = useState(() => Math.floor(1000 + Math.random() * 8999));
  const [provider, setProvider] = useState<AiProviderName>('gemini');
  const [modelOverride, setModelOverride] = useState('');
  const [customInstructions, setCustomInstructions] = useState('');
  const [generating, setGenerating] = useState(false);
  const [wizardError, setWizardError] = useState<string | null>(null);
  const [cloningId, setCloningId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [aRows, cRows] = await Promise.all([
        fetchAllRows<Assessment>((from, to) =>
          supabase
            .from('assessments')
            .select('*')
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(from, to),
        ),
        fetchAllRows<Pick<Candidate, 'id' | 'assessment_id'>>((from, to) =>
          supabase.from('candidates').select('id,assessment_id').order('id').range(from, to),
        ),
      ]);
      setAssessments(aRows);
      const counts: Record<string, number> = {};
      for (const c of cRows) counts[c.assessment_id] = (counts[c.assessment_id] ?? 0) + 1;
      setCandidateCounts(counts);
    } catch (e) {
      setError(await errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
    supabase.functions
      .invoke('ai-generate-assessment', { body: { action: 'status' } })
      .then(({ data }) => {
        if (data?.configuredProviders) {
          setAiStatus(data as AiStatusInfo);
          setProvider(data.defaultProvider ?? 'gemini');
        }
      })
      .catch(() => undefined);
  }, [loadData]);

  const applyPreset = (id: string) => {
    setPresetId(id);
    const p = VARIATION_PRESETS.find((x) => x.id === id);
    if (p) {
      setVariationTheme(p.defaultTheme);
      setModules(p.modules);
    }
  };

  const toggleModule = (mod: Healthy365ModuleId) => {
    setModules((prev) =>
      prev.includes(mod) ? (prev.length > 1 ? prev.filter((m) => m !== mod) : prev) : [...prev, mod],
    );
  };

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault();
    setWizardError(null);
    setGenerating(true);
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('ai-generate-assessment', {
        body: {
          action: 'generate_variation',
          cycleName,
          variationTheme,
          modules,
          difficulty,
          questionCount,
          seed,
          provider,
          ...(modelOverride.trim() ? { model: modelOverride.trim() } : {}),
          ...(customInstructions.trim() ? { customInstructions: customInstructions.trim() } : {}),
        },
      });
      if (fnErr || !data?.assessment) {
        setWizardError(await errorMessage(fnErr ?? data?.error ?? 'AI generation failed'));
        return;
      }
      setWizardOpen(false);
      navigate(`/admin/assessments/${(data.assessment as Assessment).id}`);
    } catch (err) {
      setWizardError(await errorMessage(err));
    } finally {
      setGenerating(false);
    }
  };

  const handleClone = async (source: Assessment) => {
    setCloningId(source.id);
    setError(null);
    let createdId: string | null = null;
    try {
      const [{ data: qs, error: qFetchErr }, { data: ks, error: kFetchErr }] = await Promise.all([
        supabase.from('questions').select('*').eq('assessment_id', source.id).order('sort_order'),
        supabase.from('answer_key').select('*').eq('assessment_id', source.id),
      ]);
      if (qFetchErr || kFetchErr) throw qFetchErr ?? kFetchErr;

      const suffix = Date.now().toString(36).slice(-4);
      const newSlug = `${slugify(source.slug).slice(0, 48)}-copy-${suffix}`;
      // Do NOT copy sample_data_path verbatim: sharing a Storage path lets draft regeneration overwrite a live variation's ZIP.
      const { data: created, error: aErr } = await supabase
        .from('assessments')
        .insert({
          slug: newSlug,
          cycle_name: `${source.cycle_name} (Copy)`,
          title: `${source.title} (Draft Copy)`,
          intro_md: normalizeDatabricksEdition(source.intro_md),
          domain_modules: source.domain_modules,
          sample_data_path: null,
          sample_data_files: [],
          status: 'draft',
          total_marks: source.total_marks,
        })
        .select()
        .single();
      if (aErr || !created) throw aErr ?? new Error('Clone failed');
      createdId = created.id;

      const qRows = ((qs ?? []) as Question[]).map((q) => ({
        assessment_id: created.id,
        id: q.id,
        section: q.section,
        section_title: q.section_title,
        sort_order: q.sort_order,
        title: q.title,
        prompt_md: q.prompt_md,
        answer_type: q.answer_type,
        max_score: q.max_score,
      }));
      if (qRows.length) {
        const { error: qInsErr } = await supabase.from('questions').insert(qRows);
        if (qInsErr) throw qInsErr;
      }

      const kRows = ((ks ?? []) as AnswerKey[]).map((k) => ({
        assessment_id: created.id,
        question_id: k.question_id,
        model_answer_md: k.model_answer_md,
        rubric: k.rubric,
      }));
      if (kRows.length) {
        const { error: kInsErr } = await supabase.from('answer_key').insert(kRows);
        if (kInsErr) throw kInsErr;
      }

      navigate(`/admin/assessments/${created.id}`);
    } catch (e) {
      if (createdId) {
        try {
          await supabase.from('assessments').delete().eq('id', createdId);
        } catch {
          // Best-effort rollback: never mask the primary clone error
        }
      }
      setError(await errorMessage(e));
    } finally {
      setCloningId(null);
    }
  };

  return (
    <div className="min-h-screen">
      <AdminHeader />
      <main className="mx-auto max-w-7xl px-4 py-6">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-800">Assessments &amp; Healthy 365 AI Studio</h1>
            <p className="mt-1 text-sm text-slate-500">
              Generate fresh Healthy 365 assessment variations, model answers, rubrics, and realistic sample CSV datasets for each recruitment cycle.
            </p>
          </div>
          <Button onClick={() => { setWizardError(null); setWizardOpen(true); }}>✨ Generate Healthy 365 Variation with AI</Button>
        </div>

        {error && <div className="mb-4"><Alert tone="rose">{error}</Alert></div>}

        {loading ? (
          <Spinner label="Loading assessment variations…" />
        ) : assessments.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-surface p-12 text-center">
            <h2 className="text-lg font-semibold text-slate-800">No assessment variations yet</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-slate-500">
              Use the AI Studio to generate your first Healthy 365 Data Engineering assessment (13 questions, 100 marks, model answers, keyword rubrics, and realistic sample CSVs) or seed one via <code>npm run ai:generate</code>.
            </p>
            <Button className="mt-5" onClick={() => { setWizardError(null); setWizardOpen(true); }}>
              ✨ Generate first variation with AI
            </Button>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {assessments.map((a) => (
              <div
                key={a.id}
                className="flex flex-col justify-between rounded-xl border border-slate-200 bg-surface p-5 shadow-sm transition hover:border-emerald-300"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge tone={assessmentStatusTone(a.status)}>{a.status}</Badge>
                      <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">{a.cycle_name}</span>
                    </div>
                    <span className="font-mono text-xs text-slate-500">{a.total_marks} marks</span>
                  </div>

                  <h2 className="mt-2 text-lg font-semibold text-slate-800">{a.title}</h2>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {(a.domain_modules ?? []).map((m) => (
                      <Badge key={m} tone="sky">
                        {HEALTHY365_MODULES[m]?.shortLabel ?? m}
                      </Badge>
                    ))}
                  </div>

                  <dl className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                    <div>
                      <dt className="text-slate-500">Candidates</dt>
                      <dd className="mt-0.5 font-mono font-semibold text-slate-800">{candidateCounts[a.id] ?? 0}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Sample CSVs</dt>
                      <dd className="mt-0.5 font-mono font-semibold text-slate-800">
                        {a.sample_data_files?.length ?? 0} files
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Updated</dt>
                      <dd className="mt-0.5 text-slate-700">{formatDateTime(a.updated_at)}</dd>
                    </div>
                  </dl>
                </div>

                <div className="mt-4 flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleClone(a)}
                    disabled={cloningId === a.id}
                  >
                    {cloningId === a.id ? 'Cloning…' : 'Clone for next batch'}
                  </Button>
                  <Button size="sm" onClick={() => navigate(`/admin/assessments/${a.id}`)}>
                    Inspect &amp; manage →
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {/* AI Generation Wizard Modal */}
      <Modal
        open={wizardOpen}
        title="Generate Healthy 365 Assessment Variation with AI"
        onClose={() => !generating && setWizardOpen(false)}
        maxWidth="max-w-2xl"
      >
        <form onSubmit={handleGenerate} className="space-y-4">
          {wizardError && <Alert tone="rose">{wizardError}</Alert>}

          {aiStatus && aiStatus.configuredProviders.length === 0 && (
            <Alert tone="amber">
              No AI provider API key detected in Supabase Edge Function secrets yet. Set{' '}
              <code>GEMINI_API_KEY</code>, <code>OPENAI_API_KEY</code>, or <code>ANTHROPIC_API_KEY</code> via{' '}
              <code>supabase secrets set</code>, or use the local CLI (<code>npm run ai:generate</code>).
            </Alert>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-slate-700">Recruitment Cycle / Batch Name</label>
              <input
                type="text"
                required
                value={cycleName}
                onChange={(e) => setCycleName(e.target.value)}
                placeholder="e.g. 2026-Q3 Intern Batch"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-800"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700">Healthy 365 Variation Preset</label>
              <select
                value={presetId}
                onChange={(e) => applyPreset(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-800"
              >
                {VARIATION_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700">Variation Scenario Theme</label>
            <input
              type="text"
              required
              value={variationTheme}
              onChange={(e) => setVariationTheme(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-2 text-sm text-slate-800"
            />
          </div>

          <div>
            <span className="block text-sm font-medium text-slate-700">
              Healthy 365 Feature Modules (drives questions &amp; generated sample CSVs)
            </span>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {(Object.keys(HEALTHY365_MODULES) as Healthy365ModuleId[]).map((id) => {
                const mod = HEALTHY365_MODULES[id];
                const checked = modules.includes(id);
                return (
                  <label
                    key={id}
                    className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 text-xs transition ${
                      checked
                        ? 'border-emerald-400 bg-emerald-50/70'
                        : 'border-slate-200 bg-surface hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleModule(id)}
                      className="mt-0.5"
                    />
                    <div>
                      <div className="font-semibold text-slate-800">{mod.label}</div>
                      <div className="text-slate-500">{mod.tables.map((t) => t.filename).join(', ')}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label className="block text-xs font-medium text-slate-700">Difficulty</label>
              <select
                value={difficulty}
                onChange={(e) => setDifficulty(e.target.value as DifficultyLevel)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-2.5 py-2 text-sm text-slate-800"
              >
                <option value="intern">Intern</option>
                <option value="junior">Junior</option>
                <option value="mid">Mid-level</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Questions</label>
              <input
                type="number"
                min={5}
                max={20}
                value={questionCount}
                onChange={(e) => setQuestionCount(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-2.5 py-2 text-sm text-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">AI Provider</label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as AiProviderName)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-2.5 py-2 text-sm text-slate-800"
              >
                <option value="gemini">Gemini (Default)</option>
                <option value="openai">OpenAI</option>
                <option value="anthropic">Anthropic Claude</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Variation Seed</label>
              <div className="mt-1 flex gap-1">
                <input
                  type="number"
                  value={seed}
                  onChange={(e) => setSeed(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 bg-surface px-2 py-2 font-mono text-sm text-slate-800"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setSeed(Math.floor(1000 + Math.random() * 8999))}
                  title="Randomize seed"
                >
                  🎲
                </Button>
              </div>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700">Optional Model Override</label>
              <input
                type="text"
                value={modelOverride}
                onChange={(e) => setModelOverride(e.target.value)}
                placeholder={aiStatus?.defaultModels?.[provider] ?? 'Default server model'}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-800"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700">Extra Instructions (optional)</label>
              <input
                type="text"
                value={customInstructions}
                onChange={(e) => setCustomInstructions(e.target.value)}
                placeholder="e.g. Emphasize PySpark window functions"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-1.5 text-sm text-slate-800"
              />
            </div>
          </div>

          <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900 dark:text-sky-300">
            The generator creates a <strong>Draft</strong> variation with 100 total marks, runs automated rubric
            self-checks (model answers ≥ 85%, off-topic ≤ 20%), synthesizes relational Healthy 365 CSVs with planted
            data-quality anomalies, and packages <code>sample_data.zip</code> into private Storage.
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setWizardOpen(false)} disabled={generating}>
              Cancel
            </Button>
            <Button type="submit" disabled={generating}>
              {generating ? 'Generating variation & dataset…' : '✨ Generate Draft Variation'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
