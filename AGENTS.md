# AGENTS.md

Guidance for AI coding agents working in this repository (**Healthy 365 Tech Assessment Portal**).

## What This Project Is

An online technical assessment portal for **HPB CDOO Data Engineering** recruitment cycles, inspired by `Tech_Assessment_Portal` and extended with **multi-batch/variation isolation** and a **provider-agnostic AI + deterministic synthetic data generator** anchored on Singapore's **Healthy 365** app.

- **Frontend**: Static React 18 SPA (Vite 8, TypeScript, Tailwind CSS v4, HashRouter) deployed to GitHub Pages.
- **Backend**: Supabase free tier — Postgres + Row-Level Security (RLS) + security-definer RPCs, Auth, Storage (`assessment-data` bucket), and two Deno Edge Functions (`admin-candidates`, `ai-generate-assessment`). There is no separate app server: every authorization rule is enforced in Postgres RLS/RPCs or inside the Edge Functions.

## Commands

Node is pinned to **24** in `.node-version` (`package.json` `engines`: `>=24 <25`).

```bash
npm run dev            # Vite dev server (requires .env.local with VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY)
npm run typecheck      # tsc -p tsconfig.json
npm test               # vitest run (portal + Healthy 365 AI/data synthesis tests)
npm run build          # tsc -p tsconfig.json && vite build (injects CSP + self-hosts Excalidraw fonts)
npm run ai:generate -- --cycle "2026-Q3" --preset nsc_mvpa --seed 42 --dry-run-mock
                       # CLI variation generator (offline mock or live Gemini/OpenAI/Anthropic via .env.cli)
npm run seed:generate -- private/variations/<slug>/assessment_content.mjs
                       # Validates rubric sums (=100) & regexes, writes gitignored supabase/seed/<slug>_*.sql
```

- `tsconfig.json` excludes `*.test.ts` and the Deno Edge Function entrypoints (`supabase/functions/admin-candidates`, `supabase/functions/ai-generate-assessment`), while **including** `supabase/functions/_shared/ai` so shared AI/data code is strictly type-checked.
- `src/lib/exportDocx.test.ts` and `supabase/functions/_shared/ai/aiEngine.test.ts` unzip generated `.docx` / `.zip` archives with `jszip` to verify real binary output.

## Confidentiality: The Most Important Constraint

Free GitHub Pages requires a **public** repository. Assessment content and secrets must **never** reach git:

- `private/`, `supabase/seed/`, `.env.local`, `.env.cli`, and `HPB_Interview_Materials/` are gitignored. Never commit real questions, model answers, rubrics, generated CSVs/ZIPs, or ground-truth anomaly manifests.
- `private.example/` documents the local content format only.
- Never place `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY` in `src/` or any `VITE_*` variable. AI provider keys belong strictly in **Supabase Edge Function secrets** (for the in-portal AI Studio) or local `.env.cli` (for CLI runs).
- `answer_key`, `marks`, and `assessment_generation_logs` (which contains exact planted CSV anomaly ground truths) are **admin-only** via Postgres RLS. Never expose `anomaly_manifest` in `assessments.sample_data_files` or `DATA_DICTIONARY.md`.

## Architecture

### Roles & Routing
- `src/lib/auth.tsx` resolves roles from `admins` vs `candidates` (`'loading' | 'admin' | 'candidate' | 'none' | 'error'`). Lookup errors produce `'error'` (retry UI), never `'none'`.
- `src/App.tsx` guards (`RequireAdmin`, `RequireCandidate`) handle UI redirects (scheduled → `ScheduledGate`, submitted → `/submitted`, reopened → `/`, disabled/expired → blocked), while Postgres RLS/RPCs enforce all access server-side.

### Multi-Variation Database & Storage Isolation
- Migrations: `supabase/migrations/001_init.sql` and `002_hardening_triggers.sql` (both idempotent; apply in order).
- `assessments` holds each recruitment-cycle variation (`status`: `draft | published | archived`).
- `questions` and `answer_key` are keyed by `(assessment_id, id)`.
- `candidates` references `assessments(id)` (`ON DELETE RESTRICT`) and has `unique (id, assessment_id)`.
- `answers` and `marks` enforce compound FKs `(candidate_id, assessment_id) -> candidates(id, assessment_id)` and `(assessment_id, question_id) -> questions(assessment_id, id)`, making cross-variation answer writes impossible at the database level.
- Storage policy `assessment_data_read` restricts candidates to only the exact `sample_data_path` of their own assigned `published` assessment while `candidate_has_access()` holds.
- Hardening triggers in `002_hardening_triggers.sql`: per-row size & inline-PNG checks, server-stamped `candidates.started_at` on first answer write, server-stamped `answers.updated_at`, 15 MB per-candidate total stored answers cap (sized so ~20 candidates fit comfortably inside Supabase's 500 MB free DB), and delete protection on questions with existing answers/marks.

### Shared Healthy 365 AI & Synthetic Data Engine (`supabase/functions/_shared/ai/`)
**Important**: Files under `supabase/functions/_shared/ai/` are imported by **three** runtimes:
1. Deno Edge Function (`supabase/functions/ai-generate-assessment/index.ts`)
2. Node 24 CLI (`scripts/generate-variation.ts`)
3. React SPA (`src/pages/admin/AssessmentsPage.tsx`, `AssessmentDetailPage.tsx`) & Vitest

Therefore, keep everything in `supabase/functions/_shared/ai/` **pure TypeScript using Web standard APIs only** (`fetch`, `Uint8Array`, `TextEncoder`, `CompressionStream`) — zero Node-only (`node:fs`, `node:path`) or browser-only (`window`, `document`) imports!

- **Domain modules** (`healthy365Domain.ts`): `heart_rate_mvpa` (`220 - age`, >=10 continuous mins at >=64% max HR, 150 min/week), `steps_nsc` (5k/7.5k/10k tiers, multi-tracker syncs), `meal_logging_edsh` (SG dishes, Nutri-Grade A–D, HCS QR scans), `goals_challenges`, `badges_healthpoints` (non-redeemable badge album vs redeemable Healthpoints ledger), `sleep_wellness` (7+ hrs).
- **LLM providers** (`llmProviders.ts`): `gemini` (default), `openai`, `anthropic` via standard `fetch`.
- **Validation** (`validator.ts`): enforces `sum(max_score) === 100`, rubric sums match `max_score`, ReDoS-safe regexes, and self-checks (`model_answer_md >= 85%`, off-topic probe `<= 20%`).
- **Deterministic synthesis** (`healthy365DataGen.ts`, `zipBuilder.ts`): Mulberry32 PRNG produces relational Healthy 365 CSVs + candidate-safe `DATA_DICTIONARY.md` + admin-only `anomalyManifest`, packaged into a `deflate-raw` ZIP.

### Candidate Workspace, Timer & Autosave
- **Active-time timer** (`src/lib/useActiveTimer.ts`): 30s heartbeat while tab visible & active within 5 min; `pause_timer()` on hide/idle/Save & exit; server banks gaps `<= 90s`. Use `elapsedSeconds(started_at, submitted_at)` as the tamper-resistant wall-clock cross-check.
- **Autosave** (`src/lib/useAutosave.ts`): debounced single-row upserts with separate `main` (text/code) and `diagram` channels so an oversized diagram cannot block text saves. Mirrors unsynced patches to `safeStorage` and recovers them via `shouldApplyRecovered`. Permanent save errors (`isPermanentSaveError`) block submit until fixed.
- **Editors**: `RichTextEditor` (Tiptap + tables), `CodeEditor` (CodeMirror 6 SQL/PySpark), lazy `DiagramEditor` (Excalidraw).

### Marking, Reviewer Safety & Exports
- **Never trust candidate-written derived fields**: `src/lib/marking.ts` derives plain text iteratively from `rich_text_json` (ignoring `rich_text_plain`), ignores deleted and `opacity === 0` diagram labels, and caps scans at `MAX_SCAN_CHARS = 20_000`. `ReviewPage` renders rich text from `rich_text_json` (`renderAnswerHtml`) and re-renders diagrams from `diagram_scene` (`renderSceneToPng`).
- **Ranking & Exports**: `src/lib/summary.ts` applies competition ranking to **submitted & marked** candidates only; `src/lib/csv.ts` emits UTF-8 BOM and prefixes `= + - @` cells against formula injection; `src/lib/exportDocx.ts` generates per-candidate and summary `.docx` reports client-side.

## Gotchas & Conventions

- **PostgREST 1000-row cap**: Always read full admin tables through `fetchAllRows` (`src/lib/paginate.ts`) with a deterministic `.order(...)`.
- **Edge Function errors**: Always surface errors via `errorMessage()` (`src/lib/supabase.ts`), which extracts JSON bodies from `error.context`.
- **Login errors**: Map **only** `"Invalid login credentials"` to `"Incorrect email or password."` so config/network errors remain visible.
- **Excalidraw unmount**: Excalidraw swaps in an empty scene during unmount before parent cleanup runs. `DiagramEditor` persists only from its latest `onChange` snapshot and registers with `src/lib/diagramFlush.ts`; never read `api.getSceneElements()` during unmount.
- **Storage & error safety**: Always use `safeStorage` (`src/lib/safeStorage.ts`) instead of raw `localStorage`. Keep `ErrorBoundary` wrapping `<App />` in `src/main.tsx`.
- **Production CSP (`csp.ts`)**: Injected on `vite build` only. Because AI calls run inside Supabase Edge Functions and Excalidraw fonts are self-hosted (`excalidrawFonts.ts`), `connect-src` only allows `'self'` and `VITE_SUPABASE_URL`. Keep `public/frame-guard.js` and `public/theme-init.js` external (CSP forbids inline scripts).
- **Dark theme (`src/index.css`)**: Uses semantic surfaces (`bg-surface`, `bg-surface-raised`) and `.dark` palette remapping. Avoid hardcoded `bg-white` on cards/inputs; keep 600/700 text hues paired with explicit `dark:` variants.
- **Dependency overrides**: `package.json` `overrides` pin patched versions under Excalidraw and `@tailwindcss/typography`. Do **not** run `npm audit fix --force` (it downgrades Excalidraw).
- **Deploy split**: `.github/workflows/deploy.yml` deploys only the static frontend. SQL migrations (`supabase/migrations/*.sql`) and Edge Functions (`supabase functions deploy admin-candidates` / `ai-generate-assessment`) must be applied to Supabase manually.
