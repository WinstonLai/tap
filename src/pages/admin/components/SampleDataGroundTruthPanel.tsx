import { Alert, Badge, Button } from '../../../components/ui';
import type { Assessment, GenerationLog } from '../../../lib/types';

export interface SampleDataGroundTruthPanelProps {
  assessment: Assessment;
  genLog: GenerationLog | null;
  isDraft: boolean;
  regenerating: boolean;
  onRegenerateData: () => void;
  onDownloadZip: () => void;
}

export default function SampleDataGroundTruthPanel({
  assessment,
  genLog,
  isDraft,
  regenerating,
  onRegenerateData,
  onDownloadZip,
}: SampleDataGroundTruthPanelProps) {
  return (
    <section className="rounded-xl border border-slate-200 bg-surface p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-slate-800">Healthy 365 Sample Data &amp; Ground Truth</h2>
        <div className="flex gap-2">
          {isDraft && (
            <Button size="sm" variant="secondary" onClick={onRegenerateData} disabled={regenerating}>
              {regenerating ? 'Synthesizing…' : '🎲 Regenerate CSVs'}
            </Button>
          )}
          {assessment.sample_data_path && (
            <Button size="sm" variant="secondary" onClick={onDownloadZip}>
              ⬇ Download ZIP
            </Button>
          )}
        </div>
      </div>

      <div className="mt-3 space-y-3 text-xs">
        {!assessment.sample_data_path && (
          <Alert tone="amber">
            No sample dataset ZIP is attached yet (cloned drafts clear the source ZIP to protect live variations).{' '}
            {isDraft
              ? 'Click “🎲 Regenerate CSVs” above to synthesize a fresh dataset before publishing.'
              : 'Candidates assigned to this variation will not see a sample data download.'}
          </Alert>
        )}
        <div>
          <p className="mb-1.5 font-medium text-slate-600">Packaged CSV Tables (visible to candidates):</p>
          {(assessment.sample_data_files ?? []).length > 0 ? (
            <ul className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
              {(assessment.sample_data_files ?? []).map((f) => (
                <li key={f.filename} className="flex justify-between gap-2">
                  <code className="font-mono text-emerald-700 dark:text-emerald-300">{f.filename}</code>
                  <span className="text-slate-500">{f.rows.toLocaleString()} rows</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-2.5 text-slate-500">
              No packaged CSV files yet.
            </p>
          )}
        </div>

        {genLog?.anomaly_manifest && genLog.anomaly_manifest.length > 0 && (
          <div>
            <p className="mb-1.5 font-medium text-amber-800 dark:text-amber-300">
              Planted Data-Quality Anomalies (Admin-Only Ground Truth):
            </p>
            <div className="max-h-40 space-y-1.5 overflow-y-auto rounded-lg border border-amber-200 bg-amber-50/50 p-2.5">
              {genLog.anomaly_manifest.map((a) => (
                <div
                  key={`${a.table}-${a.code}`}
                  className="border-b border-amber-200/60 pb-1.5 last:border-0 last:pb-0"
                >
                  <div className="flex items-center justify-between font-semibold text-slate-800">
                    <span>
                      <code>{a.table}</code> · {a.code}
                    </span>
                    <Badge tone="amber">{a.injectedCount} rows</Badge>
                  </div>
                  <p className="text-slate-600">{a.description}</p>
                  {a.sampleIds?.length > 0 && (
                    <p className="font-mono text-[11px] text-slate-500">Samples: {a.sampleIds.join(', ')}</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
