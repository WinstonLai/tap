import type { Question } from '../../../lib/types';

export interface QuestionNavigatorSidebarProps {
  questions: Question[];
  answeredCount: number;
  answeredById: Record<string, boolean>;
  erroredQuestionIds: Set<string>;
  currentQuestionId: string | undefined;
  onSelectQuestion: (questionId: string) => void;
}

export default function QuestionNavigatorSidebar({
  questions,
  answeredCount,
  answeredById,
  erroredQuestionIds,
  currentQuestionId,
  onSelectQuestion,
}: QuestionNavigatorSidebarProps) {
  return (
    <aside className="space-y-3">
      <div className="rounded-xl border border-slate-200 bg-surface p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between text-xs font-medium text-slate-500">
          <span>PROGRESS</span>
          <span>
            {answeredCount} / {questions.length} answered
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
          <div
            className="h-full rounded-full bg-emerald-600 transition-all"
            style={{ width: `${questions.length ? (answeredCount / questions.length) * 100 : 0}%` }}
          />
        </div>

        <nav className="mt-4 space-y-1">
          {questions.map((q) => {
            const answered = Boolean(answeredById[q.id]);
            const hasError = erroredQuestionIds.has(q.id);
            const selected = q.id === currentQuestionId;
            return (
              <button
                key={q.id}
                type="button"
                onClick={() => onSelectQuestion(q.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                  selected
                    ? 'bg-emerald-50 font-semibold text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-200'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="truncate">
                  <span className="mr-1.5 font-mono">{q.id}</span>
                  {q.title}
                </span>
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    hasError ? 'bg-rose-500' : answered ? 'bg-emerald-500' : 'bg-slate-300'
                  }`}
                  title={hasError ? 'Save error — action needed' : answered ? 'Answered' : 'Not answered'}
                />
              </button>
            );
          })}
        </nav>
      </div>
    </aside>
  );
}
