import { describe, expect, it } from 'vitest';
import { CODE_EDITOR_GUIDELINE, normalizeDatabricksEdition, withCodeEditorGuideline } from './candidateInstructions';

describe('withCodeEditorGuideline', () => {
  it('appends a bullet under an existing Candidate Guidelines bullet list', () => {
    const intro = [
      '## Scenario',
      '',
      'Welcome to the HPB Data Engineering Assessment.',
      '',
      '## Candidate Guidelines',
      '',
      '- Allocate approximately 120 minutes across all 4 sections (A, B, C, D).',
      '- Total marks available: 100.',
      '- Answer every question thoroughly using exact column names and SQL/PySpark syntax where required.',
    ].join('\n');

    const result = withCodeEditorGuideline(intro);
    expect(result).toBe(`${intro}\n- ${CODE_EDITOR_GUIDELINE}`);
    expect(result).toContain('Databricks Free Edition');
    expect(result).toContain('does not support runtime execution');
  });

  it('appends the next item in a numbered Instructions list', () => {
    const intro = '## Instructions\n\n1. Download the sample dataset.\n2. Complete all 4 sections.';
    const result = withCodeEditorGuideline(intro);
    expect(result).toBe(`${intro}\n3. ${CODE_EDITOR_GUIDELINE}`);
  });

  it('keeps top-level bullet alignment even when the last bullet has nested sub-bullets', () => {
    const intro = [
      '## Candidate Guidelines',
      '',
      '- Allocate 120 minutes.',
      '- Check your work:',
      '  - Verify column names',
    ].join('\n');

    const result = withCodeEditorGuideline(intro);
    expect(result).toBe(`${intro}\n- ${CODE_EDITOR_GUIDELINE}`);
  });

  it('adds a dedicated Code Editor & Testing section when intro ends with non-guideline content', () => {
    const intro = [
      '## Provided Datasets',
      '',
      '- `users.csv` — Participant demographics.',
      '- `daily_steps.csv` — Daily step counts.',
    ].join('\n');

    const result = withCodeEditorGuideline(intro);
    expect(result).toBe(`${intro}\n\n## Code Editor & Testing\n\n- ${CODE_EDITOR_GUIDELINE}`);
  });

  it('matches heading level when adding a new Code Editor & Testing section', () => {
    const intro = '### Overview\n\nWelcome to this example assessment.';
    const result = withCodeEditorGuideline(intro);
    expect(result).toBe(`${intro}\n\n### Code Editor & Testing\n\n- ${CODE_EDITOR_GUIDELINE}`);
  });

  it('does not duplicate the guideline if intro_md already mentions Databricks', () => {
    const intro =
      '## Instructions\n\n- Test SQL/PySpark in Databricks Free Edition because the portal editor has no runtime.\n';
    expect(withCodeEditorGuideline(intro)).toBe(intro);
  });

  it('replaces legacy "Databricks Community Edition" with "Databricks Free Edition" without duplicating the guideline', () => {
    const intro =
      '*Note: The web portal code editor does not support runtime execution. Candidates are encouraged to set up a local environment or use Databricks Community Edition to test and verify their SQL and PySpark code prior to submission.*';
    const result = withCodeEditorGuideline(intro);
    expect(result).toBe(
      '*Note: The web portal code editor does not support runtime execution. Candidates are encouraged to set up a local environment or use Databricks Free Edition to test and verify their SQL and PySpark code prior to submission.*',
    );
    expect(result).not.toContain('Databricks Community Edition');
    expect(normalizeDatabricksEdition('Use **databricks community edition** here')).toBe(
      'Use **Databricks Free Edition** here',
    );
  });

  it('handles empty or whitespace-only intro_md gracefully', () => {
    expect(withCodeEditorGuideline('   ')).toBe(`## Code Editor & Testing\n\n- ${CODE_EDITOR_GUIDELINE}`);
  });
});
