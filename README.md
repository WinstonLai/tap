# Healthy 365 Tech Assessment Portal

Online technical assessment portal for **HPB CDOO Data Engineering** recruitment cycles. Built on the same static React SPA (GitHub Pages) + Supabase free-tier architecture as [`Tech_Assessment_Portal`](https://github.com/WinstonLai/Tech_Assessment_Portal), extended with **multi-batch variation management** and an **AI-powered Healthy 365 assessment & sample-data generator**.

## Key Features

### Candidate Portal
- **Issued Accounts & Scheduled Access**: Email/password sign-in (self-signup disabled), optional scheduled start time enforced by Postgres RLS & server-clock countdown (`ScheduledGate`), and expiry windows.
- **Per-Variation Isolation**: Each candidate sees only the questions, instructions, and Healthy 365 sample dataset `.zip` belonging to their assigned recruitment-cycle variation (enforced by Postgres RLS, compound foreign keys, and Storage object policies).
- **Rich Editors**:
  - **Rich Text** (Tiptap with tables & formatting)
  - **Code Editor** (CodeMirror 6 with SQL & PySpark syntax highlighting + optional notes)
  - **Diagram Canvas** (lazy-loaded Excalidraw with self-hosted fonts for ERD & Star Schema questions)
- **Offline-Safe Autosave & Active-Time Timer**: Debounced per-row saves with localStorage recovery, separate diagram/text channels, 30s server-validated heartbeat (`<=90s` gap), `pause_timer()` on tab hide/idle/Save & exit, and server-stamped Elapsed time.

### Admin Portal & Healthy 365 AI Studio
- **AI Variation Generator (In-Portal Studio + Local CLI)**:
  - Provider-agnostic LLM integration supporting **Google Gemini** (default), **OpenAI**, and **Anthropic Claude** via server-side Supabase Edge Function secrets (zero API keys in the frontend bundle).
  - Anchored on **Singapore's Healthy 365 app** (HPB):
    - **Heart Rate & MVPA**: `max_hr = 220 - age`, Moderate/Vigorous zones (`>= 64%`), `>= 10` continuous minutes toward the 150 min/week target.
    - **Steps & National Steps Challenge**: 5,000 / 7,500 / 10,000 daily tiers, multi-tracker reconciliation (`Axtro Fit 4`, `Tempo 5C`, `Apple Health`, `Garmin`, `Fitbit`, `Samsung Health`, `Polar`, `Huawei`).
    - **Meal Logging & Eat, Drink, Shop Healthy**: local Singapore dishes, Nutri-Grade (A–D), Healthier Choice Symbol (HCS) QR scans.
    - **Goals & Challenges**, **Sleep Tracking** (7+ hours), and **Badges (virtual album) vs Healthpoints Rewards** (`HPB eVoucher`, `HPB Credit$`, `SimplyGo eVoucher`, donations).
  - **Two-Stage Hybrid Pipeline**: LLM authors the 13-question / 100-mark assessment, model answers, regex rubrics, and dataset anomaly spec → automated validator checks marks=100, regex safety, and self-scores every model answer (`>=85%`) vs off-topic (`<=20%`) → deterministic seeded generator synthesizes realistic relational CSVs + `DATA_DICTIONARY.md` into `sample_data.zip` and records exact planted anomaly ground truths in an admin-only table.
- **Candidate & Batch Management**: Filter candidates by recruitment cycle/variation, issue one-time passwords + copyable Singapore-time (`Asia/Singapore`) invitation emails, disable/reopen/rotate passwords, bulk auto-score submitted candidates, review side-by-side with safe re-rendered answers/diagrams, override scores, and export per-candidate Word reports (`.docx`) and batch Summary CSV / Word rankings.

---

## Confidentiality & Public Repo Safety

Because free GitHub Pages requires a public repository, **no real assessment content or API keys are ever committed**:
- `private/` and `supabase/seed/` are gitignored.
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
# Optional alternatives:
# supabase secrets set OPENAI_API_KEY=<your-openai-key>
# supabase secrets set ANTHROPIC_API_KEY=<your-anthropic-key>

supabase functions deploy admin-candidates
supabase functions deploy ai-generate-assessment
```

### 3. Local Development & CLI Variation Generation
```bash
cp .env.example .env.local   # fill VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY
npm install
npm run dev                  # http://localhost:5173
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
3. Push to `main` — `.github/workflows/deploy.yml` runs tests, builds, and deploys.

## Free-Tier Sizing Notes
- Database cap trigger (`002_hardening_triggers.sql`) limits each candidate to **15 MB** total stored answers (~300 MB worst case for 20 candidates per batch on Supabase's 500 MB free DB).
- Each variation's `sample_data.zip` is ~100–350 KB in Supabase Storage (1 GB free limit).
- Remember Supabase pauses free projects after 7 days of inactivity — restore in the dashboard before opening a recruitment round.
