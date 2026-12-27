import { lazy, Suspense, useEffect } from 'react';
import RichTextEditor from '../../../components/RichTextEditor';
import { Badge, Button, Markdown, Spinner } from '../../../components/ui';
import type { Answer, CodeLanguage, Question } from '../../../lib/types';

const loadCodeEditor = () => import('../../../components/CodeEditor');
const CodeEditor = lazy(loadCodeEditor);
const loadDiagramEditor = () => import('../../../components/DiagramEditor');
const DiagramEditor = lazy(loadDiagramEditor);

export interface QuestionAnswerPanelProps {
  question: Question;
  questionIndex: number;
  totalQuestions: number;
  answer: Answer | undefined;
  canEdit: boolean;
  diagramError: string | null;
  submitDisabled: boolean;
  onCodeChange: (code: string) => void;
  onLanguageChange: (lang: CodeLanguage) => void;
  onRichTextChange: (payload: { json: Answer['rich_text_json'] }) => void;
  onDiagramSave: (scene: Answer['diagram_scene']) => void;
  onPrevious: () => void;
  onNext: () => void;
  onOpenSubmitModal: () => void;
}

export function useWarmQuestionEditorBundles(questions: Question[]) {
  useEffect(() => {
    const hasCode = questions.some((q) => q.answer_type === 'code');
    const hasDiagram = questions.some((q) => q.answer_type === 'diagram_plus_text');
    if (!hasCode && !hasDiagram) return;
    const id = window.setTimeout(() => {
      if (hasCode) void loadCodeEditor();
      if (hasDiagram) void loadDiagramEditor();
    }, 250);
    return () => window.clearTimeout(id);
  }, [questions]);
}

export default function QuestionAnswerPanel({
  question,
  questionIndex,
  totalQuestions,
  answer,
  canEdit,
  diagramError,
  submitDisabled,
  onCodeChange,
  onLanguageChange,
  onRichTextChange,
  onDiagramSave,
  onPrevious,
  onNext,
  onOpenSubmitModal,
}: QuestionAnswerPanelProps) {
  return (
    <div className="rounded-xl border border-slate-200 bg-surface p-6 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge tone="indigo">{question.section_title}</Badge>
          <Badge tone="slate">{question.max_score} marks</Badge>
          <Badge tone="sky">
            {question.answer_type === 'code'
              ? 'SQL / PySpark'
              : question.answer_type === 'diagram_plus_text'
                ? 'Diagram + Explanation'
                : 'Written Response'}
          </Badge>
        </div>
        <span className="font-mono text-xs text-slate-500">
          Question {questionIndex + 1} of {totalQuestions}
        </span>
      </div>

      <h1 className="text-xl font-bold text-slate-800">
        {question.id}. {question.title}
      </h1>

      <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
        <Markdown md={question.prompt_md} />
      </div>

      <div className="mt-6 space-y-5">
        {question.answer_type === 'code' && (
          <>
            <div>
              <label className="mb-2 block text-sm font-medium text-slate-700">SQL or PySpark Solution</label>
              <Suspense
                fallback={
                  <div className="flex h-[358px] w-full items-center justify-center rounded-lg border border-slate-300 bg-surface">
                    <Spinner label="Loading code editor…" />
                  </div>
                }
              >
                <CodeEditor
                  key={`${question.id}-code`}
                  value={answer?.code ?? ''}
                  language={(answer?.code_language ?? 'sql') as CodeLanguage}
                  disabled={!canEdit}
                  onChange={onCodeChange}
                  onLanguageChange={onLanguageChange}
                />
              </Suspense>
            </div>
            <div>
              <label className="mb-2 block text-sm font-medium text-slate-700">
                Assumptions &amp; Explanation Notes (optional)
              </label>
              <RichTextEditor
                key={`${question.id}-notes`}
                value={answer?.rich_text_json ?? null}
                disabled={!canEdit}
                onChange={onRichTextChange}
              />
            </div>
          </>
        )}

        {question.answer_type === 'diagram_plus_text' && (
          <>
            <div>
              <label className="mb-2 block text-sm font-medium text-slate-700">
                Diagram Canvas (ERD / Star Schema)
              </label>
              <Suspense
                fallback={
                  <div className="space-y-2">
                    <div className="h-[46px] rounded-lg border border-slate-300 bg-surface" />
                    <div className="flex h-[540px] w-full items-center justify-center rounded-lg border border-slate-300 bg-surface dark:bg-[#121212]">
                      <Spinner label="Loading diagram canvas…" />
                    </div>
                  </div>
                }
              >
                <DiagramEditor
                  key={`${question.id}-diagram`}
                  initialScene={answer?.diagram_scene ?? null}
                  disabled={!canEdit}
                  saveError={diagramError}
                  isPermanentError={Boolean(diagramError)}
                  onSaveDiagram={onDiagramSave}
                />
              </Suspense>
            </div>
            <div>
              <label className="mb-2 block text-sm font-medium text-slate-700">
                Design Explanation &amp; Grain / Key Decisions
              </label>
              <RichTextEditor
                key={`${question.id}-desc`}
                value={answer?.rich_text_json ?? null}
                disabled={!canEdit}
                onChange={onRichTextChange}
              />
            </div>
          </>
        )}

        {question.answer_type === 'rich_text' && (
          <div>
            <label className="mb-2 block text-sm font-medium text-slate-700">Your Answer</label>
            <RichTextEditor
              key={`${question.id}-rt`}
              value={answer?.rich_text_json ?? null}
              disabled={!canEdit}
              onChange={onRichTextChange}
            />
          </div>
        )}
      </div>

      <div className="mt-6 flex items-center justify-between border-t border-slate-200 pt-4">
        <Button variant="secondary" disabled={questionIndex <= 0} onClick={onPrevious}>
          ← Previous
        </Button>
        {questionIndex < totalQuestions - 1 ? (
          <Button onClick={onNext}>Next →</Button>
        ) : (
          <Button onClick={onOpenSubmitModal} disabled={submitDisabled}>
            Review &amp; submit →
          </Button>
        )}
      </div>
    </div>
  );
}
