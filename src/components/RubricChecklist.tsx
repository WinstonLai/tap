import type { RubricHit } from '../lib/types';
import { Badge } from './ui';

export default function RubricChecklist({ hits }: { hits: RubricHit[] }) {
  return (
    <div>
      <h3 className="mb-1.5 text-xs font-semibold uppercase text-slate-500">Keyword Rubric Checks</h3>
      <ul className="space-y-1 text-xs">
        {hits.map((h) => (
          <li key={h.id} className="flex items-center justify-between gap-2 rounded bg-slate-50 px-2.5 py-1.5">
            <span className="flex flex-wrap items-center gap-1.5">
              <span>
                <span
                  className={
                    h.matched
                      ? 'mr-1.5 font-bold text-emerald-700 dark:text-emerald-400'
                      : 'mr-1.5 font-bold text-rose-700 dark:text-rose-400'
                  }
                >
                  {h.matched ? '✓' : '✗'}
                </span>
                {h.label}
              </span>
              {h.matchedViaFallback && <Badge tone="amber">matched in notes, not code</Badge>}
            </span>
            <span className="font-mono text-slate-500">
              {h.matched ? h.points : 0}/{h.points}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
