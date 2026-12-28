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
npm run typecheck      # tsc -p tsconfig.json && tsc -p tsconfig.edge.json
npm test               # vitest run (portal + Healthy 365 AI/data synthesis tests)
npm run build          # tsc -p tsconfig.json && tsc -p tsconfig.edge.json && vite build (injects CSP + self-hosts Excalidraw fonts)
npm run ai:generate -- --cycle "2026-Q3" --preset nsc_mvpa --seed 42 --dry-run-mock
                       # CLI variation generator (offline mock or live Gemini/OpenAI/Anthropic via .env.cli)
npm run seed:generate -- private/variations/<slug>/assessment_content.mjs
                       # Validates rubric sums (=100) & regexes, writes gitignored supabase/seed/<slug>_*.sql
```

- `tsconfig.json` type-checks the SPA, `vite-plugins/`, and shared pure-Web modules under `supabase/functions/_shared/` (excluding `*.test.ts` and Deno entrypoints). `tsconfig.edge.json` (with `types/deno-edge.d.ts`) type-checks `supabase/functions/admin-candidates`, `supabase/functions/ai-generate-assessment`, `serveAdminJson.ts`, and `_shared/`. Both `npm run typecheck` and `npm run build` run both configs.
- `src/lib/scoring/exportDocx.test.ts` and `supabase/functions/_shared/ai/aiEngine.test.ts` unzip generated `.docx` / `.zip` archives with `jszip` to verify real binary output.

## Confidentiality: The Most Important Constraint

Free GitHub Pages requires a **public** repository. Assessment content and secrets must **never** reach git:

- `private/`, `supabase/seed/`, `.env.local`, `.env.cli`, and `HPB_Interview_Materials/` are gitignored. Never commit real questions, model answers, rubrics, generated CSVs/ZIPs, or ground-truth anomaly manifests.
- `private.example/` documents the local content format only.
- Never place `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY` in `src/` or any `VITE_*` variable. AI provider keys belong strictly in **Supabase Edge Function secrets** (for the in-portal AI Studio) or local `.env.cli` (for CLI runs).
- `answer_key`, `marks`, and `assessment_generation_logs` (which contains exact planted CSV anomaly ground truths) are **admin-only** via Postgres RLS. Never expose `anomaly_manifest` in `assessments.sample_data_files` or `DATA_DICTIONARY.md`.

## Architecture

### Roles & Routing
- `src/lib/auth.tsx` resolves roles from `admins` vs `candidates` (`'loading' | 'admin' | 'candidate' | 'none' | 'error'`). Lookup errors produce `'error'` (retry UI), never `'none'`. Tab-focus token refreshes preserve the resolved user/role without unmounting active pages, and `signOut()` clears `h365_pending_*` autosave keys for shared-browser safety.
- `src/routes/RouteGuards.tsx` (wired in `src/App.tsx`) defines `RequireAdmin`, `RequireCandidate`, and `LoginRoute` to handle UI redirects (scheduled → `ScheduledGatePage`, submitted → `/submitted`, reopened → `/`, disabled/expired → blocked), verifying both scheduled start (`seconds_until_start` RPC) and expiry (server RLS check on `assessments`) against the server clock while Postgres RLS/RPCs enforce all access server-side.

### Multi-Variation Database & Storage Isolation
- Migrations: `supabase/migrations/001_schema_rls_and_storage.sql`, `002_timer_and_submission_rpcs.sql`, and `003_answer_limits_and_integrity_triggers.sql` (all idempotent; apply in order in the Supabase SQL Editor). Rollback-wrapped RLS/RPC smoke tests live in `supabase/tests/rls_rpc_smoke.sql`.
- `assessments` holds each recruitment-cycle variation (`status`: `draft | published | archived`). Archiving a `published` variation immediately locks out all assigned unsubmitted candidates (`candidate_has_access()` requires `a.status = 'published'`); restoring to `published` re-enables access.
- `questions` and `answer_key` are keyed by `(assessment_id, id)`.
- `candidates` references `assessments(id)` (`ON DELETE RESTRICT`) and has `unique (id, assessment_id)`.
- `answers` and `marks` enforce compound FKs `(candidate_id, assessment_id) -> candidates(id, assessment_id)` and `(assessment_id, question_id) -> questions(assessment_id, id)`, making cross-variation answer writes impossible at the database level.
- Storage policy `assessment_data_read` restricts candidates to only the exact `sample_data_path` of their own assigned `published` assessment while `candidate_has_access()` holds.
- Schema, RPCs & integrity triggers: `001_schema_rls_and_storage.sql` defines all enums, tables (including `answers.created_at`), indexes, `assessments.slug` format validation (`^[a-z0-9][a-z0-9_-]{0,120}$` to block storage path traversal), RLS helper predicates (`is_admin`, `candidate_assessment_id`, `candidate_has_access`, `candidate_can_edit`) with `anon`/`PUBLIC` execute revoked, RLS policies, table grants, and `assessment-data` Storage policies. `002_timer_and_submission_rpcs.sql` defines all server-authoritative lifecycle RPCs (`_bank_active_time`, `heartbeat`, `pause_timer`, `submit_assessment`, `seconds_until_start`, and the admin-only `admin_close_submission(p_candidate_id)` which clamps `submitted_at` to `least(now(), access_expires_at)` and banks active time up to expiry so expired in-progress candidates can be scored and ranked). `003_answer_limits_and_integrity_triggers.sql` enforces per-row size & inline-PNG checks, non-negative marks, server-side stripping of deprecated derived columns (`rich_text_html`, `rich_text_plain`, `diagram_png`) via `answers_clear_deprecated_derived` plus legacy row cleanup, the 15 MB per-candidate total stored answers cap, server-stamped `candidates.started_at`, immutable `answers.created_at` (`answers_server_created_at`, leaving pre-migration rows `NULL` so historical answers fall back cleanly to `updated_at`), `answers.updated_at`, `assessments.updated_at`, and delete protection on questions with existing answers/marks.

### Shared Cross-Runtime Modules (`supabase/functions/_shared/`)
**Important**: Pure-Web modules under `supabase/functions/_shared/` (`_shared/ai/`, `_shared/candidates/`, `_shared/cors.ts`, `_shared/zipArchive.ts` — everything except Deno-only `serveAdminJson.ts`) are imported by **three** runtimes:
1. Deno Edge Functions (`supabase/functions/ai-generate-assessment/index.ts` + `actions.ts`, `supabase/functions/admin-candidates/index.ts`)
2. Node 24 CLI (`scripts/generate-variation.ts`, `scripts/generate-seed.mjs`)
3. React SPA (`src/pages/admin/AssessmentsPage.tsx`, `AssessmentDetailPage.tsx`, `src/lib/scoring/marking.ts`) & Vitest

Therefore, keep all shared modules **pure TypeScript using Web standard APIs only** (`fetch`, `Uint8Array`, `TextEncoder`, `CompressionStream`) — zero Node-only (`node:fs`, `node:path`) or browser-only (`window`, `document`) imports!

- **Domain modules** (`ai/healthy365Domain.ts`): `heart_rate_mvpa` (`220 - age`, >=10 continuous mins at >=64% max HR, 150 min/week), `steps_nsc` (5k/7.5k/10k tiers, multi-tracker syncs), `meal_logging_edsh` (SG dishes, Nutri-Grade A–D, HCS QR scans), `goals_challenges`, `badges_healthpoints` (non-redeemable badge album vs redeemable Healthpoints ledger), `sleep_wellness` (7+ hrs), plus shared `DATA_BUCKET`, `normalizeDatabricksEdition`, and `randomVariationSeed`.
- **LLM client & Edge secrets** (`ai/llmClient.ts`, `ai/assessmentPrompts.ts`, `cors.ts`): `gemini` (default `gemini-3.6-flash` with fallback cascade), `openai` (`gpt-4.1-mini`), `anthropic` (`claude-sonnet-5-5`) via standard `fetch`. Model overrides use `GEMINI_MODEL` / `OPENAI_MODEL` / `ANTHROPIC_MODEL` (or `AI_MODEL` for the default `AI_PROVIDER`). `ai-generate-assessment` enforces a shared 120 s overall LLM deadline for `generate_variation` (110 s for `regenerate_question`) across fallbacks and repair passes (inside Supabase's 150 s Edge Function limit) and returns HTTP `504` on timeout. Both Edge Functions support comma-separated `ALLOWED_ORIGIN` CORS configuration (defaulting to `*` with a startup warning if unset).
- **Validation** (`ai/assessmentValidator.ts`): enforces `sum(max_score) === 100`, rubric sums match `max_score`, ReDoS-safe regexes (blocking exponential/polynomial backtracking, backreferences, control chars, >240 chars), and self-checks (`model_answer_md >= 85%`, off-topic probe `<= 20%`).
- **Deterministic synthesis** (`ai/healthy365DataGenerator.ts`, `zipArchive.ts`): Mulberry32 PRNG produces relational Healthy 365 CSVs + candidate-safe `DATA_DICTIONARY.md` + admin-only `anomalyManifest`, packaged into a `deflate-raw` ZIP.
- **Candidate admin handler** (`candidates/adminCandidatesHandler.ts`): pure-TS handler shared by `admin-candidates` and its Vitest suite.

### Candidate Workspace, Timer & Autosave
- **Active-time timer** (`src/lib/autosave/useActiveTimer.ts` + `timerSync.ts`): 30s heartbeat while tab visible & active within 5 min; `pause_timer()` on hide/idle/Save & exit/SPA unmount; stops local 1s visual tick while offline or heartbeats fail; server banks gaps `<= 90s`. Use `elapsedSeconds(started_at, submitted_at)` as the tamper-resistant wall-clock cross-check.
- **Autosave** (`src/lib/autosave/useAutosave.ts`, `answerLimits.ts`, `answerRecovery.ts`, `saveErrors.ts`): debounced single-row upserts with separate `code`, `rich_text`, and `diagram` channels so an oversized diagram cannot block text saves. Mirrors unsynced patches to `safeStorage` per `${questionId}:${channel}` key (isolating quota pressure), advances sibling-channel `baseServerUpdatedAt` on save, and recovers them via `shouldApplyRecovered`. Permanent save errors (`isPermanentSaveError`) block submit until fixed.
- **Workspace & Editors** (`src/pages/candidate/CandidateWorkspacePage.tsx` + `hooks/` & `components/`): `RichTextEditor` (Tiptap + contextual table row/column/delete controls via `src/lib/richtext/tiptapExtensions.ts`), `CodeEditor` (CodeMirror 6 SQL/PySpark with no-runtime notice; `src/lib/candidateInstructions.ts` appends Databricks Free Edition testing guidance to `intro_md`), lazy `DiagramEditor` + `src/components/diagram/*` (Excalidraw with fullscreen Escape preservation and renamed ERD table label sync via `src/lib/diagram/erdShapes.ts`).

### Marking, Reviewer Safety & Exports
- **Never trust candidate-written derived fields**: The client no longer writes `diagram_png`, `rich_text_html`, or `rich_text_plain` (and `003_answer_limits_and_integrity_triggers.sql` strips them server-side on every write). `src/lib/scoring/marking.ts` derives plain text iteratively from `rich_text_json` with depth/node/char caps (`MAX_TIPTAP_DEPTH = 40`, `MAX_SCAN_NODES = 10_000`, `MAX_SCAN_CHARS = 20_000`), scans diagram text only on `diagram_plus_text` questions, ignores deleted / `opacity <= 5` / `fontSize <= 1` / transparent / zero-sized / unbacked white-on-white diagram labels (reading rendered `el.text`, never `originalText`), and flags `code` rubric items that only matched via prose notes fallback (`matchedViaFallback: true`) so reviewers see a `"matched in notes, not code"` badge in `CandidateReviewPage` (`RubricChecklist`) and `.docx` exports. `CandidateReviewPage` renders rich text from `rich_text_json` (`src/lib/richtext/answerHtml.ts`, depth/node-capped and mark-deduplicated before DOMPurify) and re-renders diagrams from `diagram_scene` (`src/lib/diagram/diagramSnapshot.ts`).
- **Ranking, Batch Scoring & Exports**: `src/lib/scoring/batchAutoScore.ts` runs bounded chunked auto-scoring across submitted candidates. `src/lib/scoring/candidateRanking.ts` applies competition ranking to **submitted candidates with complete numeric marks** within a single variation only (suppressing ranks when `isCrossVariation` is true, and excluding partial or comment-only marks), tie-breaks on tamper-resistant server `elapsed` time first, emits UTF-8 BOM CSV with formula-injection neutralization for leading `= + - @ |` (including after leading C0 control chars/spaces) and `\t \r \n` (`src/lib/scoring/csv.ts`), and generates per-candidate and summary `.docx` reports client-side (`src/lib/scoring/exportDocx.ts`).

## Gotchas & Conventions

- **PostgREST 1000-row cap**: Always read full admin tables through `fetchAllRows` (`src/lib/paginate.ts`) with a deterministic `.order(...)`.
- **Edge Function errors**: Always surface errors via `errorMessage()` (`src/lib/supabase.ts`), which extracts JSON bodies from `error.context`.
- **Login errors**: Map **only** `"Invalid login credentials"` to `"Incorrect email or password."` so config/network errors remain visible.
- **Excalidraw unmount**: Excalidraw swaps in an empty scene during unmount before parent cleanup runs. `DiagramEditor` persists only from its latest `onChange` snapshot and registers with `src/lib/diagram/diagramFlush.ts`; never read `api.getSceneElements()` during unmount.
- **Storage & error safety**: Always use `safeStorage` (`src/lib/safeStorage.ts`) instead of raw `localStorage`. Keep `ErrorBoundary` wrapping `<App />` in `src/main.tsx`.
- **Production CSP (`vite-plugins/cspPlugin.ts`)**: Injected on `vite build` only. Because AI calls run inside Supabase Edge Functions and Excalidraw fonts are self-hosted (`vite-plugins/excalidrawFontsPlugin.ts`), `connect-src` only allows `'self'` and `VITE_SUPABASE_URL`. Keep `public/frame-guard.js` and `public/theme-init.js` external (CSP forbids inline scripts).
- **Dark theme (`src/index.css`)**: Uses semantic surfaces (`bg-surface`, `bg-surface-raised`) and `.dark` palette remapping. Avoid hardcoded `bg-white` on cards/inputs; keep 600/700 text hues paired with explicit `dark:` variants.
- **Dependency overrides**: `package.json` `overrides` pin patched versions under Excalidraw and `@tailwindcss/typography`. Do **not** run `npm audit fix --force` (it downgrades Excalidraw). 4 upstream `low` advisories in `katex` (Excalidraw → mermaid) are accepted; CI runs `npm audit --omit=dev --audit-level=high` with SHA-pinned GitHub Actions.
- **CI & Deploy split**: `.github/workflows/ci.yml` runs `typecheck`, `test`, and `npm audit --omit=dev --audit-level=high` on PRs to `main` (all GitHub Actions SHA-pinned). `.github/workflows/deploy.yml` deploys only the static frontend on pushes to `main`. SQL migrations (`supabase/migrations/*.sql`) and Edge Functions (`supabase functions deploy admin-candidates` / `ai-generate-assessment`) must be applied to Supabase manually.
