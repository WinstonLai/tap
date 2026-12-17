// Deterministic synthetic mock variation builder used ONLY for offline CLI `--dry-run-mock` smoke tests
// and automated unit tests (never contains real confidential exam content).

import {
  HEALTHY365_MODULES,
  isHealthy365ModuleId,
  tablesForModules,
  type DifficultyLevel,
  type GeneratedAssessmentPayload,
  type Healthy365ModuleId,
} from './healthy365Domain.ts';

export function buildMockVariationPayload(params: {
  cycleName: string;
  variationTheme: string;
  modules: Healthy365ModuleId[];
  difficulty: DifficultyLevel;
  seed: number;
}): GeneratedAssessmentPayload {
  const uniqueMods = [...new Set(params.modules.filter(isHealthy365ModuleId))];
  const mods = uniqueMods.length
    ? uniqueMods
    : (['heart_rate_mvpa', 'steps_nsc', 'badges_healthpoints'] as Healthy365ModuleId[]);
  const tables = tablesForModules(mods);
  const tableList = tables.map((t) => `- \`${t.filename}\`: ${t.description}`).join('\n');

  const anomalies = mods.flatMap((m) => {
    const def = HEALTHY365_MODULES[m];
    return (def?.anomalyTypes ?? []).slice(0, def?.tables.length > 1 ? 3 : 2).map((a) => ({
      table: a.table,
      code: a.code,
      rate: 0.035,
      notes: a.description,
    }));
  });

  return {
    assessment_info: {
      title: `Healthy 365 Assessment (${params.cycleName}) — ${params.variationTheme}`,
      intro_md: `## Overview\n\nWelcome to the **${params.cycleName}** technical assessment anchored on Singapore's **Healthy 365** digital health ecosystem (${params.difficulty} level, variation seed #${params.seed}).\n\n## Sample Dataset\n\nDownload the sample data ZIP to inspect the following CSV tables and \`DATA_DICTIONARY.md\`:\n\n${tableList}\n\n## Instructions\n\n- Answer all 13 questions across Sections A–D (100 marks total).\n- Use the code editor for SQL/PySpark questions and the diagram canvas for ERD/Star Schema questions.\n- The code editor in this web portal does not support runtime execution. You are encouraged to set up **Databricks Free Edition** to run and test your SQL/PySpark code, and only paste your confirmed code into this web portal.\n- Your answers autosave and only active time is tracked.`,
    },
    sections: {
      A: 'Section A: Data Exploration & Quality',
      B: 'Section B: Data Modelling & Warehousing',
      C: 'Section C: SQL & PySpark Engineering',
      D: 'Section D: Pipeline Architecture, Governance & PDPA',
    },
    questions: [
      {
        id: 'A1',
        section: 'A',
        title: 'Profile Healthy 365 dataset quality & anomalies',
        answer_type: 'rich_text',
        max_score: 8,
        prompt_md: 'Profile `users.csv` and the activity/wellness CSVs. Identify key data quality issues (e.g., duplicates, out-of-range values, timezone drift, missing demographics) and explain their downstream impact on HPB reporting.',
        model_answer_md: 'Key quality issues observed include: (1) missing or out-of-range `age` values in `users.csv`, which break the `220 - age` maximum heart rate calculation; (2) mixed casing and whitespace in `planning_area`; (3) duplicate multi-tracker sync events across `Axtro Fit 4` and `Apple Health` causing double-counted steps or heart rate readings; (4) impossible BPM spikes (>235) or negative/extreme step counts; and (5) timezone drift between UTC (`Z`) and SGT (`+08:00`) timestamps.',
        rubric: [
          { label: 'Identifies demographic/age or planning_area issues', points: 3, patterns: ['age', '220', 'planning_area'], match: 'any', source: 'text' },
          { label: 'Identifies duplicate multi-tracker/event records', points: 3, patterns: ['duplicat', 'multi[- ]?(tracker|device)', 'double[- ]?count'], match: 'any', source: 'text' },
          { label: 'Identifies outliers or timezone/SGT drift', points: 2, patterns: ['outlier|impossible|negative', 'timezone|utc|sgt|\\+08'], match: 'any', source: 'text' },
        ],
      },
      {
        id: 'A2',
        section: 'A',
        title: 'Multi-device reconciliation & deduplication rules',
        answer_type: 'rich_text',
        max_score: 7,
        prompt_md: 'Participants often pair both an HPB tracker (e.g. Axtro Fit 4 / Tempo 5C) and a third-party app (Apple Health / Fitbit). Design deterministic deduplication and survivorship rules for conflicting records.',
        model_answer_md: 'Apply a deterministic survivorship hierarchy: partition by `(user_id, activity_date)` or `(user_id, recorded_at_sgt)`, normalize all timestamps to `Asia/Singapore` (UTC+08:00), prioritize verified HPB tracker readings or the latest `sync_timestamp_sgt` with valid bounds, and log discarded duplicates into a quarantine/audit table for traceability.',
        rubric: [
          { label: 'Defines composite business key / partitioning', points: 3, patterns: ['user_id', 'partition|composite|business key|dedup'], match: 'all', source: 'text' },
          { label: 'Defines source priority / survivorship rule', points: 2, patterns: ['priorit|survivor|hierarchy|latest|sync_timestamp'], match: 'any', source: 'text' },
          { label: 'Mentions audit/quarantine or timezone normalization', points: 2, patterns: ['quarantine|audit|normaliz|sgt|utc'], match: 'any', source: 'text' },
        ],
      },
      {
        id: 'A3',
        section: 'A',
        title: 'Data quality validation rules in SQL or PySpark',
        answer_type: 'code',
        max_score: 7,
        prompt_md: 'Write a SQL or PySpark validation query that flags invalid `users.csv` rows (invalid `age`, unnormalized `planning_area`) and separates clean vs quarantined rows.',
        model_answer_md: '```sql\nSELECT\n  user_id,\n  age,\n  TRIM(INITCAP(planning_area)) AS clean_planning_area,\n  CASE\n    WHEN age IS NULL OR age < 13 OR age > 110 THEN \'INVALID_AGE\'\n    WHEN planning_area <> TRIM(planning_area) THEN \'WHITESPACE_AREA\'\n    ELSE \'VALID\'\n  END AS dq_status\nFROM users;\n```',
        rubric: [
          { label: 'Checks age null/bounds', points: 3, patterns: ['age\\s+is\\s+null|age\\s*<|age\\s*>|between'], match: 'any', source: 'code' },
          { label: 'Normalizes planning_area string', points: 2, patterns: ['trim|initcap|lower|upper'], match: 'any', source: 'code' },
          { label: 'Outputs explicit DQ flag/quarantine split', points: 2, patterns: ['case\\s+when|dq_status|quarantine|filter'], match: 'any', source: 'code' },
        ],
      },
      {
        id: 'B1',
        section: 'B',
        title: 'Operational ERD for Healthy 365 source domain',
        answer_type: 'diagram_plus_text',
        max_score: 10,
        prompt_md: 'Draw an Entity-Relationship Diagram (ERD) for the Healthy 365 tables in your dataset, showing primary keys (PK), foreign keys (FK), and cardinality (1:N). Explain your design decisions.',
        model_answer_md: 'The ERD centers on `users` (`PK: user_id`) with 1:N relationships to `heart_rate_telemetry` (`PK: reading_id`, `FK: user_id`), `daily_steps` (`PK: step_log_id`, `FK: user_id`), `badge_awards` (`PK: award_id`, `FK: user_id`), and `healthpoints_ledger` (`PK: txn_id`, `FK: user_id`). Optional reference entities `dim_device` and `dim_badge_catalog` normalize device metadata and badge definitions to enforce referential integrity.',
        rubric: [
          { label: 'Identifies users entity with PK user_id', points: 3, patterns: ['users', 'user_id', 'pk|primary key'], match: 'all', source: 'text' },
          { label: 'Models 1:N relationships & FKs to activity/rewards tables', points: 4, patterns: ['fk|foreign key', '1:n|one[- ]to[- ]many|cardinality'], match: 'any', source: 'text' },
          { label: 'Addresses normalization / referential integrity', points: 3, patterns: ['normaliz|referential|catalog|dim_|ledger|badge'], match: 'any', source: 'text' },
        ],
      },
      {
        id: 'B2',
        section: 'B',
        title: 'Analytical Star Schema for Healthy 365 reporting',
        answer_type: 'diagram_plus_text',
        max_score: 10,
        prompt_md: 'Design a dimensional Star Schema (fact and dimension tables) to support HPB weekly MVPA, National Steps Challenge tier attainment, and Healthpoints analytics by region and age band.',
        model_answer_md: 'Star schema with conformed dimensions `dim_user` (SCD Type 2 for age band, `planning_area`, `healthier_sg_enrolled`), `dim_date` (calendar & ISO week), `dim_device`, and `dim_reward_badge`. Fact tables at clear grains: `fact_daily_activity` (grain: 1 row per user per date with `step_count`, `mvpa_mins`, `met_5k_flag`) and `fact_healthpoints_txn` (grain: 1 row per ledger transaction with `points_delta`).',
        rubric: [
          { label: 'Defines conformed dimensions (dim_user, dim_date, dim_device)', points: 4, patterns: ['dim_user', 'dim_date'], match: 'all', source: 'text' },
          { label: 'Defines fact table(s) with explicit grain', points: 4, patterns: ['fact_', 'grain'], match: 'all', source: 'text' },
          { label: 'Handles slowly changing attributes (SCD)', points: 2, patterns: ['scd|slowly changing|surrogate'], match: 'any', source: 'text' },
        ],
      },
      {
        id: 'B3',
        section: 'B',
        title: 'Partitioning, clustering, and late-arriving data strategy',
        answer_type: 'rich_text',
        max_score: 6,
        prompt_md: 'Healthy 365 trackers often sync up to 7 days late. Recommend table partitioning, clustering keys, and idempotent backfill/merge patterns for the warehouse.',
        model_answer_md: 'Partition fact tables by `activity_date` (event time, not ingestion date) and cluster/Z-order by `user_id` and `planning_area`. Handle late-arriving syncs using an idempotent `MERGE` (upsert) over a rolling 14-day watermark window so backfilled tracker records overwrite stale aggregates without creating duplicates.',
        rubric: [
          { label: 'Partitions by event/activity date', points: 2, patterns: ['partition', 'activity_date|event[_ ]?time|date'], match: 'all', source: 'text' },
          { label: 'Uses clustering/Z-order for query pruning', points: 2, patterns: ['cluster|z-?order|sort key|prun'], match: 'any', source: 'text' },
          { label: 'Uses idempotent MERGE / rolling window for late syncs', points: 2, patterns: ['merge|upsert|idempoten|watermark|backfill'], match: 'any', source: 'text' },
        ],
      },
      {
        id: 'C1',
        section: 'C',
        title: 'Compute qualifying >=10-minute continuous MVPA bouts',
        answer_type: 'code',
        max_score: 10,
        prompt_md: 'Write SQL or PySpark to compute weekly MVPA minutes per user using HPB rules: `max_hr = 220 - age`, qualifying minute is `bpm >= 0.64 * max_hr` (after filtering invalid BPMs), and only continuous runs of >= 10 minutes count toward the 150 min/week goal.',
        model_answer_md: '```sql\nWITH valid_hr AS (\n  SELECT h.user_id, CAST(h.recorded_at_sgt AS TIMESTAMP) AS ts, h.bpm, (220 - u.age) AS max_hr\n  FROM heart_rate_telemetry h\n  JOIN users u ON u.user_id = h.user_id\n  WHERE u.age BETWEEN 13 AND 110 AND h.bpm BETWEEN 30 AND 230\n),\nqualifying AS (\n  SELECT user_id, ts,\n         CASE WHEN bpm >= 0.64 * max_hr THEN 1 ELSE 0 END AS is_mvpa,\n         LAG(ts) OVER (PARTITION BY user_id ORDER BY ts) AS prev_ts\n  FROM valid_hr\n  WHERE bpm >= 0.64 * max_hr\n),\nislands AS (\n  SELECT user_id, ts,\n         SUM(CASE WHEN prev_ts IS NULL OR EXTRACT(EPOCH FROM (ts - prev_ts)) > 60 THEN 1 ELSE 0 END)\n           OVER (PARTITION BY user_id ORDER BY ts) AS bout_id\n  FROM qualifying\n),\nbouts AS (\n  SELECT user_id, DATE_TRUNC(\'week\', MIN(ts)) AS week_start, COUNT(*) AS bout_mins\n  FROM islands\n  GROUP BY user_id, bout_id\n  HAVING COUNT(*) >= 10\n)\nSELECT user_id, week_start, SUM(bout_mins) AS weekly_mvpa_mins,\n       SUM(bout_mins) >= 150 AS met_150_goal\nFROM bouts\nGROUP BY user_id, week_start;\n```',
        rubric: [
          { label: 'Computes 220 - age and 0.64 threshold', points: 3, patterns: ['220\\s*-\\s*.*age', '0\\.64|64'], match: 'all', source: 'code' },
          { label: 'Uses gaps-and-islands / LAG window for continuous bouts', points: 4, patterns: ['lag\\s*\\(|row_number\\s*\\(|over\\s*\\('], match: 'any', source: 'code' },
          { label: 'Filters >= 10 continuous minutes and checks 150 min weekly goal', points: 3, patterns: ['>=\\s*10', '150'], match: 'all', source: 'code' },
        ],
      },
      {
        id: 'C2',
        section: 'C',
        title: 'Deduplicate multi-device daily steps & compute 7-day 5K streaks',
        answer_type: 'code',
        max_score: 9,
        prompt_md: 'Write SQL or PySpark to deduplicate `daily_steps.csv` per `(user_id, activity_date)`, filter invalid counts, and identify users achieving a 7-consecutive-day streak of >= 5,000 steps.',
        model_answer_md: '```sql\nWITH dedup AS (\n  SELECT user_id, activity_date, step_count,\n         ROW_NUMBER() OVER (PARTITION BY user_id, activity_date ORDER BY sync_timestamp_sgt DESC, step_count DESC) AS rn\n  FROM daily_steps\n  WHERE step_count BETWEEN 0 AND 100000\n),\nhit_5k AS (\n  SELECT user_id, activity_date,\n         activity_date - (ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY activity_date))::int AS grp\n  FROM dedup\n  WHERE rn = 1 AND step_count >= 5000\n)\nSELECT user_id, MIN(activity_date) AS streak_start, MAX(activity_date) AS streak_end, COUNT(*) AS streak_days\nFROM hit_5k\nGROUP BY user_id, grp\nHAVING COUNT(*) >= 7;\n```',
        rubric: [
          { label: 'Deduplicates per (user_id, activity_date)', points: 3, patterns: ['row_number|distinct on|group by', 'activity_date'], match: 'all', source: 'code' },
          { label: 'Filters invalid step counts & >= 5000 threshold', points: 3, patterns: ['5000', 'between|>=\\s*0|<=\\s*100000'], match: 'all', source: 'code' },
          { label: 'Detects >= 7 consecutive days streak', points: 3, patterns: ['>=\\s*7', 'having|filter'], match: 'all', source: 'code' },
        ],
      },
      {
        id: 'C3',
        section: 'C',
        title: 'Reconcile Healthpoints ledger & flag anomalies',
        answer_type: 'code',
        max_score: 8,
        prompt_md: 'Write SQL or PySpark on `healthpoints_ledger.csv` to deduplicate repeated earn credits by `(user_id, reference_event_id)`, detect redemptions with wrong signs or negative running balances, and output each user\'s net Healthpoints balance.',
        model_answer_md: '```sql\nWITH clean_ledger AS (\n  SELECT txn_id, user_id, txn_timestamp_sgt, txn_type,\n         CASE WHEN txn_type = \'redeem\' AND points_delta > 0 THEN -points_delta ELSE points_delta END AS norm_delta,\n         ROW_NUMBER() OVER (PARTITION BY user_id, txn_type, reference_event_id ORDER BY txn_timestamp_sgt) AS rn\n  FROM healthpoints_ledger\n),\nrunning AS (\n  SELECT *, SUM(norm_delta) OVER (PARTITION BY user_id ORDER BY txn_timestamp_sgt, txn_id) AS running_balance\n  FROM clean_ledger\n  WHERE rn = 1\n)\nSELECT user_id, SUM(norm_delta) AS net_points,\n       BOOL_OR(running_balance < 0) AS had_negative_balance\nFROM running\nGROUP BY user_id;\n```',
        rubric: [
          { label: 'Deduplicates by reference_event_id', points: 3, patterns: ['reference_event_id', 'row_number|distinct'], match: 'all', source: 'code' },
          { label: 'Checks redeem sign and running balance', points: 3, patterns: ['redeem', 'over\\s*\\(|running_balance'], match: 'all', source: 'code' },
          { label: 'Computes net Healthpoints per user', points: 2, patterns: ['sum\\s*\\(', 'group by'], match: 'all', source: 'code' },
        ],
      },
      {
        id: 'C4',
        section: 'C',
        title: 'Planning-area cohort engagement summary in PySpark or SQL',
        answer_type: 'code',
        max_score: 7,
        prompt_md: 'Write a PySpark (or SQL) aggregation computing weekly participation rate, average daily steps, and badge unlock count per normalized `planning_area` and `healthier_sg_enrolled` cohort.',
        model_answer_md: '```python\nfrom pyspark.sql import functions as F\n\nclean_users = users_df.withColumn("area", F.initcap(F.trim(F.col("planning_area"))))\njoined = (\n    clean_users\n    .join(daily_steps_df.filter((F.col("step_count") >= 0) & (F.col("step_count") <= 100000)), "user_id", "left")\n    .join(badge_awards_df.groupBy("user_id").agg(F.count("award_id").alias("badge_cnt")), "user_id", "left")\n)\nsummary = joined.groupBy("area", "healthier_sg_enrolled").agg(\n    F.countDistinct("user_id").alias("total_users"),\n    F.avg("step_count").alias("avg_steps"),\n    F.coalesce(F.sum("badge_cnt"), F.lit(0)).alias("total_badges"),\n)\n```',
        rubric: [
          { label: 'Normalizes planning_area before grouping', points: 2, patterns: ['trim|initcap|lower|upper'], match: 'any', source: 'code' },
          { label: 'Joins users with activity and badge data cleanly', points: 3, patterns: ['join', 'healthier_sg_enrolled'], match: 'all', source: 'code' },
          { label: 'Aggregates avg steps and distinct users/badges', points: 2, patterns: ['avg\\s*\\(|mean\\s*\\(', 'count'], match: 'all', source: 'code' },
        ],
      },
      {
        id: 'D1',
        section: 'D',
        title: 'Incremental Medallion (Bronze/Silver/Gold) pipeline design',
        answer_type: 'rich_text',
        max_score: 7,
        prompt_md: 'Design a daily + near-real-time Medallion pipeline (Bronze → Silver → Gold) ingesting wearable syncs and Healthpoints events for Healthy 365. Include orchestration, idempotency, and dead-letter handling.',
        model_answer_md: 'Bronze ingests raw immutable JSON/CSV sync payloads partitioned by ingestion date with schema-on-read. Silver applies deduplication, UTC-to-SGT timezone normalization, range validation, and routes invalid records to a dead-letter / quarantine table with alert metrics. Gold materializes idempotent `MERGE` star-schema marts for NSC, MVPA, and Healthpoints, orchestrated via Airflow/Dagster with automated data-quality gates (Great Expectations / dbt tests) and retryable backfills.',
        rubric: [
          { label: 'Defines Bronze, Silver, Gold responsibilities', points: 3, patterns: ['bronze', 'silver', 'gold'], match: 'all', source: 'text' },
          { label: 'Includes dead-letter / quarantine & DQ gates', points: 2, patterns: ['dead[- ]?letter|quarantine|dbt|great expectations|data quality'], match: 'any', source: 'text' },
          { label: 'Covers orchestration & idempotency/backfills', points: 2, patterns: ['idempoten|airflow|dagster|orchestrat|backfill|merge'], match: 'any', source: 'text' },
        ],
      },
      {
        id: 'D2',
        section: 'D',
        title: 'Singapore PDPA, health-data privacy & RBAC governance',
        answer_type: 'rich_text',
        max_score: 6,
        prompt_md: 'Healthy 365 processes sensitive health telemetry for Singapore residents. Explain how you protect PII under Singapore PDPA across staging, analytics, and intern/analyst access.',
        model_answer_md: 'Under Singapore PDPA, separate direct identifiers into a restricted PII vault and replace `user_id` with salted pseudonymized surrogate keys in Silver/Gold analytics layers. Enforce encryption at rest (KMS) and in transit (TLS), least-privilege RBAC / row-level security (RLS) with column masking, consent-aware data retention & deletion workflows, and full audit logging of queries on sensitive health telemetry.',
        rubric: [
          { label: 'Addresses PDPA & pseudonymization/tokenization', points: 2, patterns: ['pdpa', 'pseudonym|anonym|tokeniz|hash|mask'], match: 'any', source: 'text' },
          { label: 'Enforces RBAC / RLS & encryption', points: 2, patterns: ['rbac|row[- ]level|rls|least[- ]privilege|encrypt'], match: 'any', source: 'text' },
          { label: 'Covers retention, consent, or audit logging', points: 2, patterns: ['retention|consent|audit|delet'], match: 'any', source: 'text' },
        ],
      },
      {
        id: 'D3',
        section: 'D',
        title: 'Observability, SLAs & anomaly alerting for reward pipelines',
        answer_type: 'rich_text',
        max_score: 5,
        prompt_md: 'A sudden bug duplicates Healthpoints credits or drops Axtro Fit step syncs by 40%. What observability checks, SLAs, and incident response steps would you put in place?',
        model_answer_md: 'Monitor pipeline freshness SLAs, row-count / volume anomaly thresholds (e.g. >20% drop by `device_source`), duplicate key rate on `reference_event_id`, and Healthpoints net-issuance guardrails. Configure circuit breakers that halt downstream voucher credit payouts on breach, trigger PagerDuty/Slack alerts with lineage impact, and run an idempotent reconciliation replay once patched.',
        rubric: [
          { label: 'Defines freshness, volume & duplicate metrics', points: 2, patterns: ['freshness|sla|volume|row[- ]count|anomaly'], match: 'any', source: 'text' },
          { label: 'Uses circuit breaker / payout guardrails', points: 2, patterns: ['circuit[- ]breaker|halt|guardrail|alert|threshold'], match: 'any', source: 'text' },
          { label: 'Includes reconciliation / replay recovery', points: 1, patterns: ['reconcil|replay|rollback|lineage'], match: 'any', source: 'text' },
        ],
      },
    ],
    dataset_spec: {
      user_count: 240,
      days: 28,
      start_date: '2026-10-01',
      modules: mods,
      anomalies,
    },
  };
}
