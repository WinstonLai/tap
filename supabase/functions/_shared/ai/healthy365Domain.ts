// Shared Singapore Healthy 365 (HPB) domain catalog, schemas, business rules, and variation presets.
// Pure TypeScript with zero Node/browser-only imports so it runs in Deno Edge Functions, Node CLI, and React UI.

export type Healthy365ModuleId =
  | 'heart_rate_mvpa'
  | 'steps_nsc'
  | 'meal_logging_edsh'
  | 'goals_challenges'
  | 'badges_healthpoints'
  | 'sleep_wellness';

export type DifficultyLevel = 'intern' | 'junior' | 'mid';
export type AiProviderName = 'gemini' | 'openai' | 'anthropic';
export type AnswerType = 'rich_text' | 'code' | 'diagram_plus_text';

export interface ColumnDef {
  name: string;
  type: string;
  description: string;
}

export interface TableSchemaDef {
  filename: string;
  tableName: string;
  module: Healthy365ModuleId | 'core';
  description: string;
  columns: ColumnDef[];
}

export interface Healthy365ModuleDef {
  id: Healthy365ModuleId;
  label: string;
  shortLabel: string;
  summary: string;
  hpbRules: string[];
  tables: TableSchemaDef[];
  anomalyTypes: { table: string; code: string; label: string; description: string }[];
}

export interface VariationPreset {
  id: string;
  name: string;
  description: string;
  modules: Healthy365ModuleId[];
  defaultTheme: string;
}

export interface GeneratedRubricItem {
  id?: string;
  label: string;
  points: number;
  patterns: string[];
  match: 'any' | 'all';
  source: 'any' | 'text' | 'code' | 'diagram';
}

export interface GeneratedQuestion {
  id: string;
  section: string;
  title: string;
  answer_type: AnswerType;
  max_score: number;
  prompt_md: string;
  model_answer_md: string;
  rubric: GeneratedRubricItem[];
}

export interface AnomalySpec {
  table: string;
  code: string;
  rate: number; // 0.01 to 0.15
  notes?: string;
}

export interface DatasetSpec {
  user_count: number;
  days: number;
  start_date: string; // YYYY-MM-DD
  modules: Healthy365ModuleId[];
  anomalies: AnomalySpec[];
}

export interface GeneratedAssessmentPayload {
  assessment_info: {
    title: string;
    intro_md: string;
  };
  sections: Record<string, string>;
  questions: GeneratedQuestion[];
  dataset_spec: DatasetSpec;
}

export const CORE_USERS_TABLE: TableSchemaDef = {
  filename: 'users.csv',
  tableName: 'users',
  module: 'core',
  description: 'Registered Healthy 365 app participants, demographics, paired wearable/app source, and Healthier SG enrolment.',
  columns: [
    { name: 'user_id', type: 'string', description: 'Unique participant identifier (e.g. H365-0001)' },
    { name: 'age', type: 'integer', description: 'Age in years (used for max HR = 220 - age)' },
    { name: 'gender', type: 'string', description: 'M, F, or Other' },
    { name: 'planning_area', type: 'string', description: 'Singapore residential planning area (e.g. Tampines, Jurong West)' },
    { name: 'primary_device', type: 'string', description: 'HPB tracker (Axtro Fit 4, Tempo 5C) or 3rd-party app (Apple Health, Garmin Connect, Fitbit, Samsung Health, Polar Flow, Huawei Health)' },
    { name: 'healthier_sg_enrolled', type: 'boolean', description: 'Whether the user is enrolled in Healthier SG' },
    { name: 'joined_date', type: 'date', description: 'Date user registered on Healthy 365 (YYYY-MM-DD)' },
  ],
};

export const HEALTHY365_MODULES: Record<Healthy365ModuleId, Healthy365ModuleDef> = {
  heart_rate_mvpa: {
    id: 'heart_rate_mvpa',
    label: 'Heart Rate & MVPA Tracking',
    shortLabel: 'Heart Rate / MVPA',
    summary: 'Continuous wearable BPM telemetry, workout intensity zones, and HPB 10-minute continuous MVPA bout rules (150 min/week goal).',
    hpbRules: [
      'Maximum heart rate = 220 - age.',
      'Intensity zones: Light (57-63% max HR), Moderate (64-75% max HR), Vigorous (76-95% max HR).',
      'MVPA minutes only count when heart rate stays at >= 64% of max HR continuously for at least 10 minutes in a single session.',
      'HPB recommends >= 150 minutes of MVPA per week.',
    ],
    tables: [
      {
        filename: 'heart_rate_telemetry.csv',
        tableName: 'heart_rate_telemetry',
        module: 'heart_rate_mvpa',
        description: 'Minute-level wearable heart rate readings synced from HPB trackers or linked fitness apps.',
        columns: [
          { name: 'reading_id', type: 'string', description: 'Unique reading ID' },
          { name: 'user_id', type: 'string', description: 'Participant ID (FK -> users.user_id)' },
          { name: 'recorded_at_sgt', type: 'timestamp', description: 'Reading timestamp in Singapore Time (UTC+08:00, ISO-8601)' },
          { name: 'bpm', type: 'integer', description: 'Heart rate in beats per minute' },
          { name: 'workout_mode', type: 'boolean', description: 'Whether workout mode was active on the tracker' },
          { name: 'device_source', type: 'string', description: 'Device/app that emitted this reading' },
        ],
      },
    ],
    anomalyTypes: [
      { table: 'heart_rate_telemetry', code: 'impossible_bpm', label: 'Impossible BPM readings', description: 'BPM <= 25 or BPM > 235 (sensor spikes/dropouts).' },
      { table: 'heart_rate_telemetry', code: 'duplicate_hr_sync', label: 'Duplicate multi-tracker HR syncs', description: 'Same user & timestamp synced from two trackers.' },
      { table: 'heart_rate_telemetry', code: 'utc_sgt_drift', label: 'Timezone drift (UTC vs SGT)', description: 'Timestamps recorded with Z (UTC) instead of +08:00.' },
    ],
  },

  steps_nsc: {
    id: 'steps_nsc',
    label: 'Steps & National Steps Challenge',
    shortLabel: 'Steps / NSC',
    summary: 'Daily step syncs, 5,000 / 7,500 / 10,000 daily step tiers, multi-tracker sync overlaps, and delayed tracker syncing.',
    hpbRules: [
      'Healthy 365 encourages a baseline of >= 5,000 steps/day, with National Steps Challenge reward tiers at 5,000, 7,500, and 10,000 steps/day.',
      'Users may sync steps from an HPB tracker (Axtro Fit / Tempo) and a mobile app (Apple Health / Samsung Health / Fitbit) simultaneously.',
    ],
    tables: [
      {
        filename: 'daily_steps.csv',
        tableName: 'daily_steps',
        module: 'steps_nsc',
        description: 'Daily step count sync records across HPB trackers and connected third-party apps.',
        columns: [
          { name: 'step_log_id', type: 'string', description: 'Unique step sync event ID' },
          { name: 'user_id', type: 'string', description: 'Participant ID (FK -> users.user_id)' },
          { name: 'activity_date', type: 'date', description: 'Local SGT activity date (YYYY-MM-DD)' },
          { name: 'step_count', type: 'integer', description: 'Total steps reported for that date by the source' },
          { name: 'distance_km', type: 'decimal', description: 'Estimated distance walked/run in km' },
          { name: 'sync_timestamp_sgt', type: 'timestamp', description: 'Timestamp when tracker synced to Healthy 365' },
          { name: 'device_source', type: 'string', description: 'Reporting tracker or health app' },
        ],
      },
    ],
    anomalyTypes: [
      { table: 'daily_steps', code: 'multi_device_overlap', label: 'Multi-device step overlap', description: 'Multiple rows for the same user_id & activity_date from different sources.' },
      { table: 'daily_steps', code: 'extreme_or_negative_steps', label: 'Negative or extreme step spikes', description: 'Negative step counts or unrealistic > 120,000 steps/day.' },
      { table: 'daily_steps', code: 'late_arriving_sync', label: 'Late-arriving tracker syncs', description: 'sync_timestamp_sgt arrives 4-10 days after activity_date.' },
    ],
  },

  meal_logging_edsh: {
    id: 'meal_logging_edsh',
    label: 'Meal Logging & Eat, Drink, Shop Healthy',
    shortLabel: 'Meal Logs / EDSH',
    summary: 'Daily Singapore meal/beverage logging, Nutri-Grade ratings (A-D), calories/sugar/sodium, and Healthier Choice Symbol (HCS) QR scans.',
    hpbRules: [
      'Users log meals and drinks in Healthy 365 to track daily calories, sugar, and sodium.',
      'Healthier Choice Symbol (HCS) items and Nutri-Grade A/B beverages earn Healthpoints via partner QR scans under Eat, Drink, Shop Healthy.',
    ],
    tables: [
      {
        filename: 'meal_logs.csv',
        tableName: 'meal_logs',
        module: 'meal_logging_edsh',
        description: 'Participant-logged Singapore meals and beverages with nutrition metrics and HCS/Nutri-Grade tags.',
        columns: [
          { name: 'meal_log_id', type: 'string', description: 'Unique meal log ID' },
          { name: 'user_id', type: 'string', description: 'Participant ID (FK -> users.user_id)' },
          { name: 'logged_at_sgt', type: 'timestamp', description: 'Meal timestamp in SGT' },
          { name: 'meal_period', type: 'string', description: 'breakfast, lunch, dinner, or snack' },
          { name: 'food_item', type: 'string', description: 'Dish or beverage name (e.g. Chicken Rice, Yong Tau Foo, Kopi O Kosong)' },
          { name: 'calories_kcal', type: 'integer', description: 'Estimated calories (kcal)' },
          { name: 'sugar_g', type: 'decimal', description: 'Sugar content in grams' },
          { name: 'sodium_mg', type: 'integer', description: 'Sodium content in milligrams' },
          { name: 'nutri_grade', type: 'string', description: 'Singapore Nutri-Grade (A, B, C, D, or empty for non-beverages)' },
          { name: 'is_hcs', type: 'boolean', description: 'Whether item carries the Healthier Choice Symbol' },
          { name: 'partner_qr_code', type: 'string', description: 'Optional EDSH F&B/retail partner QR receipt code' },
        ],
      },
    ],
    anomalyTypes: [
      { table: 'meal_logs', code: 'duplicate_qr_scan', label: 'Duplicate HCS QR scans', description: 'Identical partner_qr_code scanned multiple times within 60 seconds.' },
      { table: 'meal_logs', code: 'null_calories', label: 'Missing/negative calories', description: 'Null or negative calories_kcal despite valid dish.' },
      { table: 'meal_logs', code: 'invalid_nutri_grade', label: 'Invalid Nutri-Grade codes', description: 'Unexpected values like E or lowercase strings.' },
    ],
  },

  goals_challenges: {
    id: 'goals_challenges',
    label: 'Goals & National Challenges',
    shortLabel: 'Goals & Challenges',
    summary: 'Personalised daily/weekly targets (steps, MVPA, sleep, HCS meals) and enrolment in national challenges.',
    hpbRules: [
      'Users set daily/weekly personal targets for steps (>=5,000), MVPA (150 mins/week), sleep (>=7 hrs), and healthier meals.',
      'Users enrol in HPB campaigns such as National Steps Challenge, Eat Drink Shop Healthy, and Sleep Challenge.',
    ],
    tables: [
      {
        filename: 'user_goals.csv',
        tableName: 'user_goals',
        module: 'goals_challenges',
        description: 'User-configured health goals and national challenge enrolments with active date windows.',
        columns: [
          { name: 'goal_id', type: 'string', description: 'Unique goal/enrolment ID' },
          { name: 'user_id', type: 'string', description: 'Participant ID (FK -> users.user_id)' },
          { name: 'goal_type', type: 'string', description: 'daily_steps, weekly_mvpa_mins, sleep_hours, or hcs_meals_weekly' },
          { name: 'target_value', type: 'decimal', description: 'Target threshold for the goal' },
          { name: 'challenge_name', type: 'string', description: 'Associated HPB challenge or Personal Goal' },
          { name: 'start_date', type: 'date', description: 'Goal effective start date (YYYY-MM-DD)' },
          { name: 'end_date', type: 'date', description: 'Goal effective end date (YYYY-MM-DD)' },
          { name: 'status', type: 'string', description: 'active, completed, or cancelled' },
        ],
      },
    ],
    anomalyTypes: [
      { table: 'user_goals', code: 'inverted_goal_dates', label: 'Inverted goal date windows', description: 'end_date earlier than start_date.' },
      { table: 'user_goals', code: 'overlapping_active_goals', label: 'Overlapping active goals', description: 'Two active rows for the same user_id & goal_type with overlapping dates.' },
      { table: 'user_goals', code: 'non_positive_target', label: 'Zero or negative targets', description: 'target_value <= 0.' },
    ],
  },

  badges_healthpoints: {
    id: 'badges_healthpoints',
    label: 'Badges & Healthpoints Rewards',
    shortLabel: 'Badges & Points',
    summary: 'Digital milestone badges (non-redeemable badge album) and Healthpoints earn/redemption ledger (HPB eVouchers, Credit$, SimplyGo, donations).',
    hpbRules: [
      'Badges are virtual milestone trophies stored in the badge album and CANNOT be converted into cash or vouchers.',
      'Healthpoints are earned from daily steps, MVPA, meal logging, and HCS scans, and redeemed for HPB eVouchers, HPB Credit$, SimplyGo eVouchers, or community donations.',
    ],
    tables: [
      {
        filename: 'badge_awards.csv',
        tableName: 'badge_awards',
        module: 'badges_healthpoints',
        description: 'Digital achievement badges unlocked by participants in their badge album.',
        columns: [
          { name: 'award_id', type: 'string', description: 'Unique badge award ID' },
          { name: 'user_id', type: 'string', description: 'Participant ID (FK -> users.user_id)' },
          { name: 'badge_code', type: 'string', description: 'Badge identifier (e.g. STREAK_5K_7D, MVPA_150_CLUB, HCS_EXPLORER, SLEEP_CHAMP)' },
          { name: 'badge_name', type: 'string', description: 'Display name in badge album' },
          { name: 'awarded_at_sgt', type: 'timestamp', description: 'Award timestamp in SGT' },
          { name: 'criteria_value', type: 'integer', description: 'Metric value achieved when unlocked' },
        ],
      },
      {
        filename: 'healthpoints_ledger.csv',
        tableName: 'healthpoints_ledger',
        module: 'badges_healthpoints',
        description: 'Transactional Healthpoints earn and reward redemption ledger.',
        columns: [
          { name: 'txn_id', type: 'string', description: 'Unique ledger transaction ID' },
          { name: 'user_id', type: 'string', description: 'Participant ID (FK -> users.user_id)' },
          { name: 'txn_timestamp_sgt', type: 'timestamp', description: 'Transaction timestamp in SGT' },
          { name: 'txn_type', type: 'string', description: 'earn or redeem' },
          { name: 'source_or_reward', type: 'string', description: 'Earn source (daily_steps_tier, mvpa_weekly, hcs_qr_scan, meal_log) or reward (HPB eVoucher, HPB Credit$, SimplyGo eVoucher, Community Donation)' },
          { name: 'points_delta', type: 'integer', description: 'Positive for earn, negative for redeem' },
          { name: 'reference_event_id', type: 'string', description: 'Source activity or voucher order reference' },
        ],
      },
    ],
    anomalyTypes: [
      { table: 'healthpoints_ledger', code: 'duplicate_points_credit', label: 'Duplicate Healthpoints credits', description: 'Two earn rows with the same reference_event_id & user_id.' },
      { table: 'badge_awards', code: 'orphaned_badge_user', label: 'Orphaned badge records', description: 'badge_awards referencing non-existent user_id.' },
      { table: 'healthpoints_ledger', code: 'negative_balance_redeem', label: 'Over-redemption / wrong sign', description: 'Redemption exceeding earned points or positive points_delta on redeem.' },
    ],
  },

  sleep_wellness: {
    id: 'sleep_wellness',
    label: 'Sleep Duration & Quality',
    shortLabel: 'Sleep Tracking',
    summary: 'Nightly sleep session logs (bedtime, wake time, sleep stages) measured against HPB recommended 7+ hours per night.',
    hpbRules: [
      'HPB recommends at least 7 hours (420 minutes) of quality sleep per night for adults.',
      'Overnight sleep sessions typically cross midnight (e.g., 23:15 SGT to 06:45 SGT next day).',
    ],
    tables: [
      {
        filename: 'sleep_logs.csv',
        tableName: 'sleep_logs',
        module: 'sleep_wellness',
        description: 'Wearable sleep tracking sessions with sleep stage breakdowns.',
        columns: [
          { name: 'sleep_id', type: 'string', description: 'Unique sleep session ID' },
          { name: 'user_id', type: 'string', description: 'Participant ID (FK -> users.user_id)' },
          { name: 'sleep_start_sgt', type: 'timestamp', description: 'Session start timestamp in SGT' },
          { name: 'sleep_end_sgt', type: 'timestamp', description: 'Session wake timestamp in SGT' },
          { name: 'duration_mins', type: 'integer', description: 'Total reported sleep duration in minutes' },
          { name: 'deep_mins', type: 'integer', description: 'Deep sleep minutes' },
          { name: 'light_mins', type: 'integer', description: 'Light sleep minutes' },
          { name: 'rem_mins', type: 'integer', description: 'REM sleep minutes' },
          { name: 'awake_mins', type: 'integer', description: 'Awake minutes during session' },
        ],
      },
    ],
    anomalyTypes: [
      { table: 'sleep_logs', code: 'sleep_stage_mismatch', label: 'Sleep stage sum mismatch', description: 'deep + light + rem + awake does not equal duration_mins.' },
      { table: 'sleep_logs', code: 'sleep_end_before_start', label: 'Midnight inversion bug', description: 'sleep_end_sgt recorded on same date as sleep_start_sgt (before start).' },
    ],
  },
};

export const VARIATION_PRESETS: VariationPreset[] = [
  {
    id: 'nsc_mvpa',
    name: 'National Steps Challenge & MVPA Pipeline',
    description: 'Focuses on wearable heart-rate MVPA bout detection (>=10 continuous mins at >=64% max HR), multi-tracker step reconciliation, and Healthpoints/badge awards.',
    modules: ['heart_rate_mvpa', 'steps_nsc', 'badges_healthpoints'],
    defaultTheme: 'National Steps Challenge & Continuous MVPA Heart-Rate Pipeline',
  },
  {
    id: 'edsh_points',
    name: 'Eat, Drink, Shop Healthy & Rewards Integrity',
    description: 'Focuses on Singapore meal logging, Nutri-Grade/HCS QR scan deduplication, personal nutrition goals, and Healthpoints ledger integrity.',
    modules: ['meal_logging_edsh', 'goals_challenges', 'badges_healthpoints'],
    defaultTheme: 'Eat, Drink, Shop Healthy Meal Analytics & Healthpoints Integrity',
  },
  {
    id: 'holistic_goals_sleep',
    name: 'Holistic Goals, Sleep & Streak Engine',
    description: 'Focuses on daily step streaks, overnight sleep quality (7+ hrs target), personal goal adherence, and badge album milestones.',
    modules: ['steps_nsc', 'sleep_wellness', 'goals_challenges', 'badges_healthpoints'],
    defaultTheme: 'Holistic Wellness Goals, Sleep Quality & Milestone Badge Engine',
  },
  {
    id: 'full_ecosystem',
    name: 'Full Healthy 365 Ecosystem & Healthier SG',
    description: 'End-to-end Healthy 365 warehouse covering heart rate/MVPA, steps, meals, sleep, goals, badges, and Healthpoints across Healthier SG cohorts.',
    modules: ['heart_rate_mvpa', 'steps_nsc', 'meal_logging_edsh', 'goals_challenges', 'badges_healthpoints', 'sleep_wellness'],
    defaultTheme: 'End-to-End Healthy 365 Data Platform & Multi-Tracker Reconciliation',
  },
];

export const SINGAPORE_PLANNING_AREAS = [
  'Tampines', 'Jurong West', 'Woodlands', 'Bedok', 'Sengkang', 'Punggol',
  'Hougang', 'Yishun', 'Choa Chu Kang', 'Ang Mo Kio', 'Toa Payoh',
  'Clementi', 'Bishan', 'Bukit Merah', 'Queenstown', 'Pasir Ris',
];

export const TRACKER_MODELS = [
  'Axtro Fit 4', 'Tempo 5C', 'Apple Health', 'Garmin Connect',
  'Fitbit', 'Samsung Health', 'Polar Flow', 'Huawei Health',
];

export const SINGAPORE_MEALS: {
  name: string;
  period: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  calories: number;
  sugar: number;
  sodium: number;
  nutriGrade: '' | 'A' | 'B' | 'C' | 'D';
  hcs: boolean;
}[] = [
  { name: 'Kaya Toast Set & Kopi O Kosong', period: 'breakfast', calories: 340, sugar: 8.5, sodium: 420, nutriGrade: 'A', hcs: true },
  { name: 'Oatmeal with Fresh Fruit & Teh C Siew Dai', period: 'breakfast', calories: 310, sugar: 9.2, sodium: 180, nutriGrade: 'B', hcs: true },
  { name: 'Economical Bee Hoon with Egg', period: 'breakfast', calories: 480, sugar: 5.0, sodium: 890, nutriGrade: '', hcs: false },
  { name: 'Sliced Fish Soup with Brown Rice', period: 'lunch', calories: 430, sugar: 2.5, sodium: 780, nutriGrade: '', hcs: true },
  { name: 'Yong Tau Foo (Clear Soup, 6 pcs)', period: 'lunch', calories: 460, sugar: 3.8, sodium: 920, nutriGrade: '', hcs: true },
  { name: 'Hainanese Chicken Rice (Roasted)', period: 'lunch', calories: 670, sugar: 4.5, sodium: 1290, nutriGrade: '', hcs: false },
  { name: 'Nasi Lemak with Fried Wing', period: 'lunch', calories: 740, sugar: 9.0, sodium: 1180, nutriGrade: '', hcs: false },
  { name: 'Thunder Tea Rice (Lei Cha)', period: 'dinner', calories: 490, sugar: 3.0, sodium: 690, nutriGrade: '', hcs: true },
  { name: 'Ban Mian (Clear Anchovy Broth)', period: 'dinner', calories: 520, sugar: 4.2, sodium: 1050, nutriGrade: '', hcs: true },
  { name: 'Cai Png (2 Veg, 1 Steamed Fish, Brown Rice)', period: 'dinner', calories: 540, sugar: 3.5, sodium: 840, nutriGrade: '', hcs: true },
  { name: 'Char Kway Teow', period: 'dinner', calories: 760, sugar: 11.0, sodium: 1460, nutriGrade: '', hcs: false },
  { name: 'Unsweetened Green Tea (HCS)', period: 'snack', calories: 0, sugar: 0.0, sodium: 15, nutriGrade: 'A', hcs: true },
  { name: 'Bubble Milk Tea (100% Sugar)', period: 'snack', calories: 410, sugar: 38.0, sodium: 120, nutriGrade: 'D', hcs: false },
  { name: 'Soya Bean Milk (Less Sugar)', period: 'snack', calories: 135, sugar: 7.5, sodium: 65, nutriGrade: 'B', hcs: true },
  { name: 'Iced Milo Kosong', period: 'snack', calories: 140, sugar: 8.0, sodium: 95, nutriGrade: 'B', hcs: true },
  { name: 'Teh Tarik (Regular)', period: 'snack', calories: 220, sugar: 22.5, sodium: 110, nutriGrade: 'C', hcs: false },
];

export const BADGE_CATALOG = [
  { code: 'STREAK_5K_7D', name: '7-Day 5K Steps Streak', criteria: 7 },
  { code: 'STEP_MASTER_10K', name: '10K Steps Champion', criteria: 10000 },
  { code: 'MVPA_150_CLUB', name: 'MVPA 150 Weekly Club', criteria: 150 },
  { code: 'HCS_EXPLORER', name: 'Healthier Choice Explorer', criteria: 10 },
  { code: 'SLEEP_CHAMP', name: '7-Hour Sleep Champion', criteria: 7 },
  { code: 'NSC_FINISHER', name: 'National Steps Challenge Finisher', criteria: 1 },
];

export const HEALTHPOINTS_REWARDS = [
  { name: 'HPB eVoucher ($5)', cost: 750 },
  { name: 'HPB Credit$ ($10)', cost: 1500 },
  { name: 'SimplyGo eVoucher ($5)', cost: 750 },
  { name: 'Community Donation ($5)', cost: 750 },
];

export const DATASET_USER_COUNT_MIN = 80;
export const DATASET_USER_COUNT_MAX = 500;
export const DATASET_DAYS_MIN = 14;
export const DATASET_DAYS_MAX = 45;

export const DATA_BUCKET = 'assessment-data';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const AI_PROVIDERS = ['gemini', 'openai', 'anthropic'] as const;

/** Replaces legacy "Databricks Community Edition" wording (any casing / inline whitespace) with "Databricks Free Edition". */
export function normalizeDatabricksEdition(text: string): string {
  return text.replace(/\bDatabricks\s+Community\s+Edition\b/gi, 'Databricks Free Edition');
}

/** Generates a 4-digit default seed (1000–9998) for variation & synthetic data runs. */
export function randomVariationSeed(): number {
  return Math.floor(1000 + Math.random() * 8999);
}

export function isAiProviderName(value: string): value is AiProviderName {
  return (AI_PROVIDERS as readonly string[]).includes(value);
}

export function normalizeDifficulty(raw: unknown): DifficultyLevel {
  const s = String(raw);
  return s === 'intern' || s === 'junior' || s === 'mid' ? s : 'intern';
}

export function clampQuestionCount(raw: unknown, fallback = 13): number {
  return Math.min(20, Math.max(5, Math.round(Number(raw)) || fallback));
}

export function isValidIsoDate(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}

export function isHealthy365ModuleId(id: string): id is Healthy365ModuleId {
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(HEALTHY365_MODULES, id);
}

export function tablesForModules(modules: Healthy365ModuleId[]): TableSchemaDef[] {
  const list: TableSchemaDef[] = [CORE_USERS_TABLE];
  const seen = new Set<Healthy365ModuleId>();
  for (const mod of modules) {
    if (!isHealthy365ModuleId(mod) || seen.has(mod)) continue;
    seen.add(mod);
    const def = HEALTHY365_MODULES[mod];
    if (def) list.push(...def.tables);
  }
  return list;
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'healthy365-variation';
}
