import { memo, useCallback, useMemo } from 'react';
import { ClockIcon, MaximizeIcon } from '../../../components/icons';
import RubricChecklist from '../../../components/RubricChecklist';
import { Badge, Button, Markdown } from '../../../components/ui';
import { hasDiagramContent } from '../../../lib/diagram/diagramScene';
import { describeAnswerTimestamp } from '../../../lib/format';
import { effectiveScore } from '../../../lib/scoring/marking';
import type { Answer, AnswerKey, Mark, Question } from '../../../lib/types';
import ReviewerOverrideForm from './ReviewerOverrideForm';

export interface ReviewQuestionCardProps {
  question: Question;
  answer: Answer | undefined;
  answerKey: AnswerKey | undefined;
  mark: Mark | undefined;
  renderedHtml: string;
  diagImg: string | null | undefined;
  saving: boolean;
  onViewDiagram: (questionId: string) => void;
  onSaveMark: (questionId: string, scoreStr: string, comment: string) => Promise<void>;
}

const ReviewQuestionCard = memo(function ReviewQuestionCard({
  question: q,
  answer: ans,
  answerKey: key,
  mark,
  renderedHtml,
  diagImg,
  saving,
  onViewDiagram,
  onSaveMark,
}: ReviewQuestionCardProps) {
  const eff = effectiveScore(mark);
  const hasDiagram = q.answer_type === 'diagram_plus_text' && hasDiagramContent(ans?.diagram_scene);
  const answerTs = useMemo(() => describeAnswerTimestamp(ans), [ans]);
  const htmlObj = useMemo(() => (renderedHtml ? { __html: renderedHtml } : null), [renderedHtml]);
  const handleSave = useCallback(
    (scoreStr: string, comment: string) => {
      void onSaveMark(q.id, scoreStr, comment);
    },
    [onSaveMark, q.id],
  );

  return (
    <section className="rounded-xl border border-slate-200 bg-surface p-6 shadow-sm">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <span className="text-xs font-medium text-slate-500">{q.section_title}</span>
          <h2 className="text-lg font-semibold text-slate-800">
            {q.id}. {q.title}
          </h2>
        </div>
        <div className="flex items-center gap-2 font-mono text-sm">
          <Badge tone="slate">Auto: {mark?.auto_score ?? '—'}</Badge>
          <Badge tone="emerald">
            Effective: {eff} / {q.max_score}
          </Badge>
        </div>
      </div>

      <details className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
        <summary className="cursor-pointer font-medium text-slate-700">Question prompt</summary>
        <div className="mt-2">
          <Markdown md={q.prompt_md} />
        </div>
      </details>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Candidate answer */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h3 className="text-xs font-semibold uppercase text-slate-500">Candidate Answer</h3>
            {answerTs && (
              <div
                className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-xs text-slate-500"
                title={answerTs.tooltip}
              >
                <span className="inline-flex items-center gap-1">
                  <ClockIcon />
                  <span>{answerTs.primaryLabel}:</span>
                  <time dateTime={answerTs.updatedAtIso} className="text-slate-700">
                    {answerTs.updatedAtDisplay}
                  </time>
                </span>
                {answerTs.createdAtDisplay && answerTs.createdAtIso && (
                  <span>
                    · First saved:{' '}
                    <time dateTime={answerTs.createdAtIso} className="text-slate-700">
                      {answerTs.createdAtDisplay}
                    </time>
                  </span>
                )}
              </div>
            )}
          </div>
          {ans?.code?.trim() && (
            <div>
              <Badge tone="sky">{ans.code_language.toUpperCase()}</Badge>
              <pre className="mt-1.5 max-h-96 overflow-auto rounded-lg bg-code-bg p-3 text-xs text-code-fg">
                <code>{ans.code}</code>
              </pre>
            </div>
          )}
          {(diagImg || hasDiagram) && (
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-surface">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-1.5">
                <span className="text-xs font-medium text-slate-600">Candidate Diagram</span>
                {hasDiagram && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-7 whitespace-nowrap"
                    onClick={() => onViewDiagram(q.id)}
                    aria-label={`Open ${q.id} diagram in full screen interactive view`}
                    title="Inspect diagram in full screen (pan & zoom)"
                  >
                    <MaximizeIcon />
                    <span>Full screen</span>
                  </Button>
                )}
              </div>
              {diagImg ? (
                <button
                  type="button"
                  onClick={() => hasDiagram && onViewDiagram(q.id)}
                  disabled={!hasDiagram}
                  className="group relative block w-full cursor-zoom-in bg-white p-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 disabled:cursor-default"
                  aria-label={`Inspect ${q.id} diagram in full screen interactive view`}
                  title="Click to open interactive full-screen view (pan & zoom)"
                >
                  <img src={diagImg} alt={`${q.id} diagram`} className="max-h-96 w-full object-contain" />
                  {hasDiagram && (
                    <span className="pointer-events-none absolute right-3 bottom-3 rounded-md bg-slate-900/80 px-2.5 py-1 text-xs font-medium text-white opacity-0 shadow-sm transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
                      Click to pan &amp; zoom in full screen
                    </span>
                  )}
                </button>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3 bg-surface p-4 text-sm text-slate-600">
                  <span>Interactive diagram available (thumbnail preview unavailable).</span>
                  <Button type="button" size="sm" onClick={() => onViewDiagram(q.id)}>
                    <MaximizeIcon />
                    <span>Open interactive view</span>
                  </Button>
                </div>
              )}
            </div>
          )}
          {htmlObj ? (
            <div
              className="prose prose-sm max-w-none prose-slate rounded-lg border border-slate-200 bg-slate-50 p-3.5 dark:prose-invert prose-pre:bg-code-bg prose-pre:text-code-fg"
              dangerouslySetInnerHTML={htmlObj}
            />
          ) : (
            !ans?.code?.trim() &&
            !diagImg &&
            !hasDiagram && <p className="italic text-sm text-slate-500">No answer submitted.</p>
          )}
        </div>

        {/* Model answer + Rubric + Reviewer Override */}
        <div className="space-y-4">
          <div>
            <h3 className="mb-1.5 text-xs font-semibold uppercase text-slate-500">Model Answer</h3>
            <div className="max-h-80 overflow-y-auto rounded-lg border border-emerald-200 bg-emerald-50/40 p-3.5">
              <Markdown md={key?.model_answer_md ?? '*No model answer configured.*'} />
            </div>
          </div>

          {mark?.rubric_hits && mark.rubric_hits.length > 0 && <RubricChecklist hits={mark.rubric_hits} />}

          <ReviewerOverrideForm
            maxScore={Number(q.max_score)}
            initialFinalScore={mark?.final_score ?? null}
            initialComment={mark?.reviewer_comment ?? ''}
            saving={saving}
            onSave={handleSave}
          />
        </div>
      </div>
    </section>
  );
});

export default ReviewQuestionCard;
