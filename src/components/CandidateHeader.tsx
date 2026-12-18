import { type ReactNode } from 'react';
import { toggleTheme, useTheme } from '../lib/theme';
import BrandMark from './BrandMark';
import { Button } from './ui';

export default function CandidateHeader({
  subtitle,
  right,
  banner,
}: {
  subtitle?: string;
  right?: ReactNode;
  banner?: ReactNode;
}) {
  const theme = useTheme();

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-surface/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <BrandMark className="h-8 w-8 shrink-0 shadow-sm" />
          <div className="min-w-0">
            <p className="text-sm font-semibold leading-tight text-slate-800">Healthy 365 Tech Assessment</p>
            {subtitle && (
              <p className="mt-0.5 text-xs leading-snug text-slate-500">
                {subtitle}
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            className="h-8 whitespace-nowrap"
            onClick={() => toggleTheme()}
            aria-label="Toggle color theme"
            title="Toggle light/dark theme"
          >
            {theme === 'dark' ? '☀ Light' : '☾ Dark'}
          </Button>
          {right}
        </div>
      </div>
      {banner && (
        <div className="border-t border-slate-200 bg-surface/95">
          <div className="mx-auto max-w-7xl space-y-2 px-4 py-2">{banner}</div>
        </div>
      )}
    </header>
  );
}
