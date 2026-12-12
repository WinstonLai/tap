import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import BrandMark from './BrandMark';

describe('BrandMark & favicon healthy-life icon', () => {
  it('renders an aria-hidden SVG brand mark without 365 text and supports sparkle animation', () => {
    const html = renderToStaticMarkup(createElement(BrandMark, { animated: true }));
    expect(html).toContain('<svg');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('brand-sparkle');
    expect(html).not.toContain('365');
  });

  it('ships a matching SVG favicon wired into index.html', () => {
    const favicon = readFileSync(resolve('public/favicon.svg'), 'utf8');
    const html = readFileSync(resolve('index.html'), 'utf8');
    expect(favicon).toContain('<svg');
    expect(favicon).toContain('viewBox="0 0 64 64"');
    expect(favicon).not.toContain('365');
    expect(html).toContain('<link rel="icon" type="image/svg+xml" href="./favicon.svg" />');
  });

  it('uses BrandMark across LoginPage, CandidateHeader, and AdminHeader', () => {
    for (const file of [
      'src/pages/LoginPage.tsx',
      'src/components/CandidateHeader.tsx',
      'src/pages/admin/AdminHeader.tsx',
    ]) {
      const src = readFileSync(resolve(file), 'utf8');
      expect(src, `${file} should render BrandMark`).toContain('<BrandMark');
      expect(src, `${file} should not render the old 365 badge`).not.toMatch(/>\s*365\s*</);
    }
  });
});
