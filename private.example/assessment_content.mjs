// Example confidential variation file. Never commit real assessments in `private/`.
// Copy to `private/variations/<slug>/assessment_content.mjs` or generate via `npm run ai:generate`,
// then run `npm run seed:generate -- private/variations/<slug>/assessment_content.mjs`.

export const assessmentMeta = {
  slug: 'example-healthy365-variation',
  cycle_name: '2026-Q3 Example Cycle',
  domain_modules: ['heart_rate_mvpa', 'steps_nsc'],
  sample_data_path: 'variations/example-healthy365-variation/sample_data.zip',
  sample_data_files: [
    { filename: 'users.csv', rows: 200, description: 'Participant demographics and paired devices.' },
    { filename: 'heart_rate_telemetry.csv', rows: 2000, description: 'Minute-level wearable heart rate readings.' },
    { filename: 'daily_steps.csv', rows: 2500, description: 'Daily step sync records.' },
  ],
  status: 'draft', // 'draft' | 'published' | 'archived'
};

export const assessmentInfo = {
  title: 'Example Healthy 365 Data Engineering Assessment',
  intro_md: '## Introduction\n\nWelcome to this example Healthy 365 assessment variation.',
};

export const sections = {
  A: 'Section A: Example',
};

export const questions = [
  {
    id: 'A1',
    section: 'A',
    title: 'Example MVPA threshold question',
    answer_type: 'rich_text', // 'rich_text' | 'code' | 'diagram_plus_text'
    max_score: 100,           // all max_scores must add up to 100
    prompt_md: 'Explain how Healthy 365 computes **MVPA** from heart rate telemetry.',
    model_answer_md: 'MVPA requires at least 10 continuous minutes at >= 64% of maximum heart rate (220 - age), contributing toward the 150-minute weekly goal.',
    rubric: [
      { label: 'Mentions 220 - age and 64% max HR', points: 50, match: 'all', source: 'text', patterns: ['220', '64'] },
      { label: 'Mentions >= 10 continuous minutes & 150 min/week', points: 50, match: 'all', source: 'text', patterns: ['10', '150'] },
    ],
  },
];
