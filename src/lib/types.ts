import type { JSONContent } from '@tiptap/react';
import type { Healthy365ModuleId } from '../../supabase/functions/_shared/ai/healthy365Domain';

export type AnswerType = 'rich_text' | 'code' | 'diagram_plus_text';
export type CandidateStatus = 'not_started' | 'in_progress' | 'submitted';
export type AssessmentStatus = 'draft' | 'published' | 'archived';
export type CodeLanguage = 'sql' | 'pyspark';

export interface SampleDataFile {
  filename: string;
  rows: number;
  description: string;
}

export interface Assessment {
  id: string;
  slug: string;
  cycle_name: string;
  title: string;
  intro_md: string;
  domain_modules: Healthy365ModuleId[];
  sample_data_path: string | null;
  sample_data_files: SampleDataFile[];
  status: AssessmentStatus;
  total_marks: number;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AnomalyEntry {
  table: string;
  code: string;
  injectedCount: number;
  sampleIds: string[];
  description: string;
}

export interface GenerationLog {
  id: string;
  assessment_id: string;
  provider: string;
  model: string;
  variation_theme: string;
  difficulty: string;
  seed: number;
  dataset_spec: Record<string, unknown>;
  anomaly_manifest: AnomalyEntry[];
  validation_report: Record<string, unknown>;
  created_at: string;
}

export interface Question {
  assessment_id: string;
  id: string;
  section: string;
  section_title: string;
  sort_order: number;
  title: string;
  prompt_md: string;
  answer_type: AnswerType;
  max_score: number;
}

export interface Candidate {
  id: string;
  assessment_id: string;
  email: string;
  full_name: string | null;
  access_starts_at?: string | null;
  access_expires_at: string;
  is_active: boolean;
  status: CandidateStatus;
  started_at: string | null;
  submitted_at: string | null;
  active_seconds: number;
  last_heartbeat_at: string | null;
  password_issued_at: string | null;
  created_at: string;
}

export interface DiagramScene {
  elements: readonly Record<string, unknown>[];
  appState?: Record<string, unknown>;
  files?: Record<string, unknown>;
}

export interface Answer {
  candidate_id: string;
  assessment_id: string;
  question_id: string;
  rich_text_json: JSONContent | null;
  rich_text_html: string | null;
  rich_text_plain: string | null;
  code: string | null;
  code_language: CodeLanguage;
  diagram_scene: DiagramScene | null;
  diagram_png: string | null;
  created_at?: string | null;
  updated_at: string;
}

export type AnswerPatch = Partial<
  Omit<Answer, 'candidate_id' | 'assessment_id' | 'question_id' | 'created_at' | 'updated_at'>
>;

export interface RubricItem {
  id: string;
  label: string;
  points: number;
  patterns: string[];
  match: 'any' | 'all';
  source: 'any' | 'text' | 'code' | 'diagram';
}

export interface AnswerKey {
  assessment_id: string;
  question_id: string;
  model_answer_md: string;
  rubric: RubricItem[];
}

export interface RubricHit {
  id: string;
  label: string;
  points: number;
  matched: boolean;
  /** True when a `code`-sourced rubric item only matched via prose notes fallback because no code was entered. */
  matchedViaFallback?: boolean;
}

export interface Mark {
  candidate_id: string;
  assessment_id: string;
  question_id: string;
  auto_score: number | null;
  rubric_hits: RubricHit[] | null;
  final_score: number | null;
  reviewer_comment: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
}
