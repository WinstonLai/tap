import { useEffect, useState, type FormEvent } from 'react';
import {
  HEALTHY365_MODULES,
  randomVariationSeed,
  VARIATION_PRESETS,
  type AiProviderName,
  type DifficultyLevel,
  type Healthy365ModuleId,
} from '../../../../supabase/functions/_shared/ai/healthy365Domain';
import { Alert, Button, FORM_INPUT_CLASS, FORM_LABEL_CLASS, Modal } from '../../../components/ui';
import { errorMessage, supabase } from '../../../lib/supabase';
import type { Assessment } from '../../../lib/types';

export interface AiStatusInfo {
  configuredProviders: AiProviderName[];
  defaultProvider: AiProviderName;
  defaultModels?: Record<AiProviderName, string>;
}

export interface AiVariationWizardModalProps {
  open: boolean;
  aiStatus: AiStatusInfo | null;
  onClose: () => void;
  onGenerated: (assessment: Assessment) => void;
}

export default function AiVariationWizardModal({
  open,
  aiStatus,
  onClose,
  onGenerated,
}: AiVariationWizardModalProps) {
  const [cycleName, setCycleName] = useState('2026-Q3 Data Engineering Interns');
  const [presetId, setPresetId] = useState(VARIATION_PRESETS[0].id);
  const [variationTheme, setVariationTheme] = useState(VARIATION_PRESETS[0].defaultTheme);
  const [modules, setModules] = useState<Healthy365ModuleId[]>(VARIATION_PRESETS[0].modules);
  const [difficulty, setDifficulty] = useState<DifficultyLevel>('intern');
  const [questionCount, setQuestionCount] = useState(13);
  const [seed, setSeed] = useState(randomVariationSeed);
  const [provider, setProvider] = useState<AiProviderName>('gemini');
  const [modelOverride, setModelOverride] = useState('');
  const [customInstructions, setCustomInstructions] = useState('');
  const [generating, setGenerating] = useState(false);
  const [wizardError, setWizardError] = useState<string | null>(null);

  useEffect(() => {
    if (aiStatus?.defaultProvider) {
      setProvider(aiStatus.defaultProvider);
    }
  }, [aiStatus?.defaultProvider]);

  useEffect(() => {
    if (open) setWizardError(null);
  }, [open]);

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
      onGenerated(data.assessment as Assessment);
    } catch (err) {
      setWizardError(await errorMessage(err));
    } finally {
      setGenerating(false);
    }
  };

  return (
    <Modal
      open={open}
      title="Generate Healthy 365 Assessment Variation with AI"
      onClose={() => !generating && onClose()}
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
            <label className={FORM_LABEL_CLASS}>Recruitment Cycle / Batch Name</label>
            <input
              type="text"
              required
              value={cycleName}
              onChange={(e) => setCycleName(e.target.value)}
              placeholder="e.g. 2026-Q3 Intern Batch"
              className={FORM_INPUT_CLASS}
            />
          </div>

          <div>
            <label className={FORM_LABEL_CLASS}>Healthy 365 Variation Preset</label>
            <select value={presetId} onChange={(e) => applyPreset(e.target.value)} className={FORM_INPUT_CLASS}>
              {VARIATION_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className={FORM_LABEL_CLASS}>Variation Scenario Theme</label>
          <input
            type="text"
            required
            value={variationTheme}
            onChange={(e) => setVariationTheme(e.target.value)}
            className={FORM_INPUT_CLASS}
          />
        </div>

        <div>
          <span className={FORM_LABEL_CLASS}>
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
                  <input type="checkbox" checked={checked} onChange={() => toggleModule(id)} className="mt-0.5" />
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
                onClick={() => setSeed(randomVariationSeed())}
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
          <Button type="button" variant="secondary" onClick={onClose} disabled={generating}>
            Cancel
          </Button>
          <Button type="submit" disabled={generating}>
            {generating ? 'Generating variation & dataset…' : '✨ Generate Draft Variation'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
