import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import CandidateHeader from './CandidateHeader';

describe('CandidateHeader & AssessmentPage title display', () => {
  it('renders CandidateHeader without truncating title or subtitle and wraps cleanly on smaller viewports', () => {
    const html = renderToStaticMarkup(
      createElement(CandidateHeader, {
        subtitle: '2026-Q3 Data Engineering Interns',
      }),
    );

    expect(html).toContain('Healthy 365 Tech Assessment');
    expect(html).toContain('2026-Q3 Data Engineering Interns');
    expect(html).toContain('flex-wrap');
    expect(html).not.toContain('truncate');
  });

  it('renders an optional sticky banner slot inside the header so save errors remain visible while scrolled', () => {
    const html = renderToStaticMarkup(
      createElement(CandidateHeader, {
        subtitle: '2026-Q3 Data Engineering Interns',
        banner: createElement('div', { role: 'alert' }, 'Code exceeds the 200 KB maximum allowed size.'),
      }),
    );

    expect(html).toContain('sticky top-0');
    expect(html).toContain('Code exceeds the 200 KB maximum allowed size.');
  });

  it('displays the full assessment title in a dedicated full-width bar on CandidateWorkspacePage instead of cramming it into the header subtitle', () => {
    const src = readFileSync(resolve('src/pages/candidate/CandidateWorkspacePage.tsx'), 'utf8');
    expect(src).toContain('subtitle={assessment?.cycle_name}');
    expect(src).not.toContain('`${assessment.cycle_name} · ${assessment.title}`');
    expect(src).toContain('{assessment.title}');
  });
});
