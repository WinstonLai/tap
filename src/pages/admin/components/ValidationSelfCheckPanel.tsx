import type { ValidationReport } from '../../../../supabase/functions/_shared/ai/assessmentValidator';
import { Alert, Badge } from '../../../components/ui';

export default function ValidationSelfCheckPanel({ validation }: { validation: ValidationReport | null }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-surface p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-slate-800">Rubric Validation &amp; Model Self-Check</h2>
        {validation && (
          <Badge tone={validation.valid ? 'emerald' : 'rose'}>
            {validation.valid ? 'Ready to publish' : `${validation.errors.length} issue(s)`}
          </Badge>
        )}
      </div>
      {validation && (
        <div className="mt-3 space-y-3 text-xs">
          <div className="flex flex-wrap gap-4 text-slate-600">
            <span>
              Questions: <strong>{validation.questionCount}</strong>
            </span>
            <span>
              Total marks:{' '}
              <strong
                className={
                  validation.totalMarks === 100
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }
              >
                {validation.totalMarks} / 100
              </strong>
            </span>
          </div>
          {validation.errors.length > 0 && (
            <Alert tone="rose">
              <ul className="list-disc space-y-1 pl-4">
                {validation.errors.slice(0, 8).map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            </Alert>
          )}
          <div className="max-h-52 overflow-y-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-2.5 py-1.5">Q</th>
                  <th className="px-2.5 py-1.5">Rubric / Max</th>
                  <th className="px-2.5 py-1.5">Model Score</th>
                  <th className="px-2.5 py-1.5">Off-Topic</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 font-mono">
                {validation.selfChecks.map((sc) => (
                  <tr key={sc.questionId}>
                    <td className="px-2.5 py-1.5 font-semibold">{sc.questionId}</td>
                    <td className="px-2.5 py-1.5">
                      {sc.rubricSum}/{sc.maxScore}
                    </td>
                    <td
                      className={`px-2.5 py-1.5 font-medium ${
                        sc.modelPct >= 85
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {sc.modelPct}%
                    </td>
                    <td
                      className={`px-2.5 py-1.5 font-medium ${
                        sc.offTopicPct <= 20
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {sc.offTopicPct}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
