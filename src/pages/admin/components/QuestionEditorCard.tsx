import { memo, useEffect, useState } from 'react';
import { checkRegexSafety } from '../../../../supabase/functions/_shared/ai/assessmentValidator';
import { Alert, Badge, Button, Markdown } from '../../../components/ui';
import type { AnswerKey, Question, RubricItem } from '../../../lib/types';

export interface QuestionSavePatch {
  title: string;
  prompt_md: string;
  max_score: number;
  model_answer_md: string;
  rubric: RubricItem[];
}

export interface QuestionEditorCardProps {
  question: Question;
  answerKey?: AnswerKey;
  isDraft: boolean;
  busy: boolean;
  savingThis: boolean;
  onSave: (q: Question, patch: QuestionSavePatch) => Promise<void>;
  onRegenerate: (questionId: string) => void;
}

function parseEditedRubricJson(rubricText: string, questionId: string): RubricItem[] {
  const parsed = JSON.parse(rubricText) as unknown;
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('Rubric must be a non-empty JSON array');
  }
  return parsed.map((raw, idx) => {
    if (!raw || typeof raw !== 'object') throw new Error(`Rubric item #${idx + 1} must be an object`);
    const r = raw as Record<string, unknown>;
    const label = typeof r.label === 'string' ? r.label.trim() : '';
    if (!label) throw new Error(`Rubric item #${idx + 1} is missing a label`);
    const points = Number(r.points);
    if (!Number.isFinite(points) || points <= 0) {
      throw new Error(`Rubric item "${label}" must have positive numeric points`);
    }
    if (!Array.isArray(r.patterns) || r.patterns.length === 0) {
      throw new Error(`Rubric item "${label}" must have at least one regex pattern`);
    }
    const patterns = r.patterns.map((p) => {
      if (typeof p !== 'string') throw new Error(`Rubric item "${label}" contains a non-string pattern`);
      const safeErr = checkRegexSafety(p);
      if (safeErr) throw new Error(`Rubric item "${label}": unsafe regex "${p}" (${safeErr})`);
      return p;
    });
    const match = r.match === 'all' ? 'all' : 'any';
    const source =
      r.source === 'text' || r.source === 'code' || r.source === 'diagram' || r.source === 'any' ? r.source : 'any';
    return {
      id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `${questionId}-${idx + 1}`,
      label,
      points,
      patterns,
      match,
      source,
    };
  });
}

const QuestionEditorCard = memo(function QuestionEditorCard({
  question,
  answerKey,
  isDraft,
  busy,
  savingThis,
  onSave,
  onRegenerate,
}: QuestionEditorCardProps) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(question.title);
  const [maxScore, setMaxScore] = useState(Number(question.max_score));
  const [promptMd, setPromptMd] = useState(question.prompt_md);
  const [modelMd, setModelMd] = useState(answerKey?.model_answer_md ?? '');
  const [rubricText, setRubricText] = useState(() => JSON.stringify(answerKey?.rubric ?? [], null, 2));
  const [jsonErr, setJsonErr] = useState<string | null>(null);

  useEffect(() => {
    setTitle(question.title);
    setMaxScore(Number(question.max_score));
    setPromptMd(question.prompt_md);
    setModelMd(answerKey?.model_answer_md ?? '');
    setRubricText(JSON.stringify(answerKey?.rubric ?? [], null, 2));
  }, [question, answerKey]);

  const submitSave = () => {
    try {
      const trimmedTitle = title.trim();
      const trimmedPrompt = promptMd.trim();
      if (!trimmedTitle) throw new Error('Question title cannot be empty');
      if (!trimmedPrompt) throw new Error('Question prompt cannot be empty');
      if (!Number.isFinite(maxScore) || maxScore <= 0) {
        throw new Error('Max score must be a positive number');
      }
      const normalized = parseEditedRubricJson(rubricText, question.id);
      setJsonErr(null);
      void onSave(question, {
        title: trimmedTitle,
        prompt_md: trimmedPrompt,
        max_score: maxScore,
        model_answer_md: modelMd,
        rubric: normalized,
      });
    } catch (e) {
      setJsonErr(e instanceof Error ? e.message : 'Invalid JSON');
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-surface shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left hover:bg-slate-50/70"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm font-bold text-emerald-700 dark:text-emerald-300">{question.id}</span>
          <span className="font-medium text-slate-800">{question.title}</span>
          <Badge tone="slate">{question.answer_type}</Badge>
          <Badge tone="indigo">{question.max_score} marks</Badge>
        </div>
        <span className="text-xs text-slate-500">{open ? '▲ Hide' : '▼ Inspect / edit'}</span>
      </button>

      {open && (
        <div className="space-y-4 border-t border-slate-200 p-5">
          {jsonErr && <Alert tone="rose">Rubric JSON error: {jsonErr}</Alert>}

          {isDraft ? (
            <>
              <div className="grid gap-3 sm:grid-cols-[1fr_120px]">
                <div>
                  <label className="block text-xs font-medium text-slate-600">Title</label>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">Max Score</label>
                  <input
                    type="number"
                    value={maxScore}
                    onChange={(e) => setMaxScore(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-3 py-1.5 font-mono text-sm"
                  />
                </div>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-600">Prompt (Markdown)</label>
                  <textarea
                    rows={8}
                    value={promptMd}
                    onChange={(e) => setPromptMd(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-surface p-2.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600">
                    Model Answer (Markdown, Admin-Only)
                  </label>
                  <textarea
                    rows={8}
                    value={modelMd}
                    onChange={(e) => setModelMd(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-surface p-2.5 font-mono text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600">Keyword Rubric (JSON array)</label>
                <textarea
                  rows={6}
                  value={rubricText}
                  onChange={(e) => setRubricText(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-surface p-2.5 font-mono text-xs"
                />
              </div>

              <div className="flex justify-end gap-2">
                <Button size="sm" variant="secondary" onClick={() => onRegenerate(question.id)} disabled={busy}>
                  ✨ Regenerate with AI
                </Button>
                <Button size="sm" onClick={submitSave} disabled={busy}>
                  {savingThis ? 'Saving…' : 'Save question'}
                </Button>
              </div>
            </>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              <div>
                <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Prompt</p>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <Markdown md={question.prompt_md} />
                </div>
              </div>
              <div>
                <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Model Answer (Admin-Only)</p>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3">
                  <Markdown md={answerKey?.model_answer_md ?? '*None*'} />
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

export default QuestionEditorCard;
