import { useState, type ReactNode } from 'react';
import { getTheme, toggleTheme } from '../lib/theme';
import BrandMark from './BrandMark';
import { Button } from './ui';

export default function CandidateHeader({
  subtitle,
  right,
}: {
  subtitle?: string;
  right?: ReactNode;
}) {
  const [theme, setTheme] = useState(getTheme);

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-surface/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3">
        <div className="flex items-center gap-3">
          <BrandMark className="h-8 w-8 shrink-0 shadow-sm" />
          <div>
            <p className="text-sm font-semibold leading-tight text-slate-800">Healthy 365 Tech Assessment</p>
            {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setTheme(toggleTheme())}
            aria-label="Toggle color theme"
            title="Toggle light/dark theme"
          >
            {theme === 'dark' ? '☀ Light' : '☾ Dark'}
          </Button>
          {right}
        </div>
      </div>
    </header>
  );
}
