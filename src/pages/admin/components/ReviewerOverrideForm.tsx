import { useEffect, useState } from 'react';
import { Button } from '../../../components/ui';

export interface ReviewerOverrideFormProps {
  maxScore: number;
  initialFinalScore: number | null;
  initialComment: string;
  saving: boolean;
  onSave: (scoreStr: string, comment: string) => void;
}

export default function ReviewerOverrideForm({
  maxScore,
  initialFinalScore,
  initialComment,
  saving,
  onSave,
}: ReviewerOverrideFormProps) {
  const [scoreStr, setScoreStr] = useState(initialFinalScore === null ? '' : String(initialFinalScore));
  const [comment, setComment] = useState(initialComment);
  const [validationErr, setValidationErr] = useState<string | null>(null);

  useEffect(() => {
    setScoreStr(initialFinalScore === null ? '' : String(initialFinalScore));
    setComment(initialComment);
    setValidationErr(null);
  }, [initialFinalScore, initialComment]);

  const handleSubmit = () => {
    const trimmed = scoreStr.trim();
    if (trimmed !== '') {
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n < 0 || n > maxScore) {
        setValidationErr(`Enter a score between 0 and ${maxScore} (or leave blank).`);
        return;
      }
    }
    setValidationErr(null);
    onSave(scoreStr, comment);
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      {validationErr && <p className="mb-2 text-xs font-medium text-rose-700 dark:text-rose-400">{validationErr}</p>}
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-36">
          <label className="block text-xs font-medium text-slate-600">Final score override</label>
          <input
            type="number"
            step="0.5"
            min="0"
            max={maxScore}
            placeholder="Auto"
            value={scoreStr}
            onChange={(e) => {
              setScoreStr(e.target.value);
              if (validationErr) setValidationErr(null);
            }}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-800"
          />
        </div>
        <div className="min-w-[200px] flex-1">
          <label className="block text-xs font-medium text-slate-600">Reviewer comment</label>
          <input
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Notes for hiring panel…"
            className="mt-1 w-full rounded-lg border border-slate-300 bg-surface px-2.5 py-1.5 text-sm text-slate-800"
          />
        </div>
        <Button size="sm" onClick={handleSubmit} disabled={saving}>
          {saving ? 'Saving…' : 'Save mark'}
        </Button>
      </div>
    </div>
  );
}
