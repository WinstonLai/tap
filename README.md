# Healthy 365 Tech Assessment Portal

Online technical assessment portal for **HPB CDOO Data Engineering** recruitment cycles. Built on the same static React SPA (GitHub Pages) + Supabase free-tier architecture as [`Tech_Assessment_Portal`](https://github.com/WinstonLai/Tech_Assessment_Portal), extended with **multi-batch variation management** and an **AI-powered Healthy 365 assessment & sample-data generator**.

## Key Features

### Candidate Portal
- **Issued Accounts & Scheduled Access**: Email/password sign-in (self-signup disabled), optional scheduled start time and expiry windows verified against the server clock (`ScheduledGatePage` & Postgres RLS).
- **Per-Variation Isolation**: Each candidate sees only the questions, instructions, and Healthy 365 sample dataset `.zip` belonging to their assigned recruitment-cycle variation (enforced by Postgres RLS, compound foreign keys, and Storage object policies).
- **Rich Editors**:
  - **Rich Text** (Tiptap with formatting & contextual table row/column controls)
  - **Code Editor** (CodeMirror 6 with SQL & PySpark syntax highlighting + optional notes; no in-browser runtime — instructions guide candidates to test code in Databricks Free Edition)
  - **Diagram Canvas** (lazy-loaded Excalidraw with self-hosted fonts & ERD table templates for ERD & Star Schema questions)
- **Offline-Safe Autosave & Active-Time Timer**: Debounced per-row saves with per-question/channel `localStorage` recovery, separate diagram/text channels, 30s server-validated heartbeat (`<=90s` gap) with offline visual-tick drift protection, `pause_timer()` on tab hide/idle/Save & exit/navigation, and server-stamped Elapsed time.

### Admin Portal & Healthy 365 AI Studio
- **AI Variation Generator (In-Portal Studio + Local CLI)**:
  - Provider-agnostic LLM integration supporting **Google Gemini** (default), **OpenAI**, and **Anthropic Claude** via server-side Supabase Edge Function secrets (zero API keys in the frontend bundle).
  - Anchored on **Singapore's Healthy 365 app** (HPB):
    - **Heart Rate & MVPA**: `max_hr = 220 - age`, Moderate/Vigorous zones (`>= 64%`), `>= 10` continuous minutes toward the 150 min/week target.
    - **Steps & National Steps Challenge**: 5,000 / 7,500 / 10,000 daily tiers, multi-tracker reconciliation (`Axtro Fit 4`, `Tempo 5C`, `Apple Health`, `Garmin`, `Fitbit`, `Samsung Health`, `Polar`, `Huawei`).
    - **Meal Logging & Eat, Drink, Shop Healthy**: local Singapore dishes, Nutri-Grade (A–D), Healthier Choice Symbol (HCS) QR scans.
    - **Goals & Challenges**, **Sleep Tracking** (7+ hours), and **Badges (virtual album) vs Healthpoints Rewards** (`HPB eVoucher`, `HPB Credit$`, `SimplyGo eVoucher`, donations).
  - **Two-Stage Hybrid Pipeline**: LLM authors a **5–20 question** (default 13) / 100-mark assessment, model answers, regex rubrics, and dataset anomaly spec → automated validator checks marks=100, regex safety, and self-scores every model answer (`>=85%`) vs off-topic (`<=20%`) → deterministic seeded generator synthesizes realistic relational CSVs + `DATA_DICTIONARY.md` into `sample_data.zip` and records exact planted anomaly ground truths in an admin-only table.
- **Candidate & Batch Management**: Filter candidates by recruitment cycle/variation, issue one-time passwords + copyable Singapore-time (`Asia/Singapore`) invitation emails, disable/reopen/rotate passwords, close out expired in-progress candidates (`admin_close_submission`) for scoring and ranking, bulk auto-score submitted candidates, review side-by-side with safe re-rendered answers/diagrams (including flags when `code` rubric items only matched prose notes), override scores, and export per-candidate Word reports (`.docx`) and batch Summary CSV / Word rankings.
- **Variation Archive Semantics**: Archiving a `published` variation immediately blocks access for all assigned unsubmitted candidates (RLS requires `status = 'published'`); restoring it back to `published` re-enables access within their existing access windows.

---

## Confidentiality & Public Repo Safety

Because free GitHub Pages requires a public repository, **no real assessment content or API keys are ever committed**:
- `private/`, `supabase/seed/`, `HPB_Interview_Materials/`, and `.env.*` (`.env.local`, `.env.cli`; only `.env.example` is tracked) are gitignored.
- AI provider API keys live exclusively in **Supabase Edge Function secrets** (for the AI Studio) or local `.env.cli` (gitignored, for CLI generation).
- `answer_key`, `marks`, and `assessment_generation_logs` (which holds planted CSV anomaly ground truths) are strictly admin-only via Postgres RLS.

---

## One-Time Setup

### 1. Supabase Project
1. Create a free project at [supabase.com](https://supabase.com).
2. **Authentication → Sign In / Providers → Email**: keep Email enabled; turn OFF **Allow new users to sign up** and **Confirm email**.
3. **SQL Editor** — run in order:
   1. `supabase/migrations/001_init.sql`
   2. `supabase/migrations/002_hardening_triggers.sql`
   3. `supabase/migrations/003_audit_hardening.sql`
   4. `supabase/migrations/004_audit_hardening_v2.sql`
   5. `supabase/migrations/005_answer_timestamps.sql`
   *(Optional verification: run `supabase/tests/rls_rpc_smoke.sql` — wrapped in `BEGIN ... ROLLBACK` so no test rows persist.)*
4. Create your first admin user in **Authentication → Users → Add user** (tick Auto confirm), then run:
   ```sql
   insert into public.admins (user_id, email)
   select id, email from auth.users where email = 'you@example.com';
   ```

### 2. Deploy Edge Functions & AI Provider Secrets
```bash
supabase login
supabase link --project-ref <your-project-ref>

# Configure at least one AI provider key (Gemini is default)
supabase secrets set AI_PROVIDER=gemini GEMINI_API_KEY=<your-gemini-key>
# Optional alternatives & model overrides:
# supabase secrets set OPENAI_API_KEY=<your-openai-key>
# supabase secrets set ANTHROPIC_API_KEY=<your-anthropic-key>
# supabase secrets set GEMINI_MODEL=<model-id> OPENAI_MODEL=<model-id> ANTHROPIC_MODEL=<model-id>
# Or set AI_MODEL=<model-id> to override only the default AI_PROVIDER's model.

# Restrict Edge Function CORS in production (single origin or comma-separated list):
supabase secrets set ALLOWED_ORIGIN=https://<your-github-username>.github.io
# Example allowing both production and local Vite dev:
# supabase secrets set ALLOWED_ORIGIN=https://<your-github-username>.github.io,http://localhost:5173

supabase functions deploy admin-candidates
supabase functions deploy ai-generate-assessment
```
> **Note on Edge Function wall-clock limits**: Supabase Edge Functions enforce a 150 s wall-clock timeout. `ai-generate-assessment` enforces a shared 120 s internal LLM deadline across fallbacks and the Stage 2 repair pass (returning a readable HTTP `504` if exceeded) so Stage 3 ZIP synthesis and database writes always have headroom to complete. If `ALLOWED_ORIGIN` is unset, Edge Functions default to `*` and log a startup warning.

### 3. Local Development & CLI Variation Generation
Requires **Node.js 24** (pinned in `.node-version` and `package.json` `engines: ">=24 <25"`).
```bash
cp .env.example .env.local   # fill VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY
npm install
npm run dev                  # http://localhost:5173
npm run typecheck            # typecheck SPA + Deno Edge Functions (tsconfig.json & tsconfig.edge.json)
npm test                     # unit tests (portal + Healthy 365 AI & data engine)
npm run build                # typecheck + production build with CSP & self-hosted Excalidraw fonts
```

Generate a fresh Healthy 365 variation locally via CLI (outputs gitignored `private/variations/<slug>/` + `supabase/seed/<slug>_*.sql`):
```bash
# Offline smoke test (no API key needed)
npm run ai:generate -- --cycle "2026-Q3" --preset nsc_mvpa --seed 42 --dry-run-mock

# Live AI generation (set GEMINI_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY in .env.cli)
npm run ai:generate -- --cycle "2026-Q3" --preset edsh_points --provider gemini --seed 101
```

### 4. GitHub Pages Deployment
1. Add repository secrets `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` under **Settings → Secrets and variables → Actions**.
2. Set **Settings → Pages → Source** to **GitHub Actions**.
3. Pull requests to `main` run `.github/workflows/ci.yml` (typecheck, tests, and high-severity production audit). Pushing/merging to `main` runs `.github/workflows/deploy.yml` to test, build, and deploy the static frontend to GitHub Pages (SQL migrations and Edge Functions are applied to Supabase manually).

## Free-Tier Sizing & Security Notes
- Database cap trigger (`002_hardening_triggers.sql`) limits each candidate to **15 MB** total stored answers (~300 MB worst case for 20 candidates per batch on Supabase's 500 MB free DB). Unused derived columns (`rich_text_html`, `rich_text_plain`, `diagram_png`) are no longer written by the client, are cleared by `003_audit_hardening.sql`, and are stripped server-side on every write by `004_audit_hardening_v2.sql` (which also enforces safe `assessments.slug` formatting and revokes `anon`/`PUBLIC` execute on internal RLS helper predicates).
- Each variation's `sample_data.zip` is ~100–350 KB in Supabase Storage (1 GB free limit).
- Remember Supabase pauses free projects after 7 days of inactivity — restore in the dashboard before opening a recruitment round.
- **Keyword auto-scoring**: When a `code` rubric item has no code submitted, auto-scoring falls back to prose notes so candidates who pasted SQL into notes aren't zeroed out, and flags those hits as **“matched in notes, not code”** in the reviewer UI and Word exports so interviewers can verify and override.
- **Dependency advisories**: `npm audit --omit=dev` currently reports 4 upstream `low` advisories in `katex` (transitive via `@excalidraw/excalidraw` → `mermaid`). CI enforces `npm audit --omit=dev --audit-level=high`; do not run `npm audit fix --force`, which downgrades Excalidraw.
