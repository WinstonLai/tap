// Deterministic Mulberry32 PRNG synthetic data generator anchored on Singapore Healthy 365 (HPB).
// Produces relational CSV files + candidate-safe DATA_DICTIONARY.md + admin-only anomaly ground truth.

import {
  BADGE_CATALOG,
  DATASET_DAYS_MAX,
  DATASET_DAYS_MIN,
  DATASET_USER_COUNT_MAX,
  DATASET_USER_COUNT_MIN,
  HEALTHPOINTS_REWARDS,
  HEALTHY365_MODULES,
  isHealthy365ModuleId,
  isValidIsoDate,
  SINGAPORE_MEALS,
  SINGAPORE_PLANNING_AREAS,
  TRACKER_MODELS,
  tablesForModules,
  type AnomalySpec,
  type DatasetSpec,
  type Healthy365ModuleId,
} from './healthy365Domain.ts';

export interface SynthesizedFile {
  filename: string;
  content: string;
  rowCount: number;
  description: string;
}

export interface AnomalyGroundTruth {
  table: string;
  code: string;
  injectedCount: number;
  sampleIds: string[];
  description: string;
}

export interface SynthesizedDataset {
  files: SynthesizedFile[];
  sampleDataManifest: { filename: string; rows: number; description: string }[];
  anomalyManifest: AnomalyGroundTruth[];
}

/** Deterministic PRNG (Mulberry32). */
function createRng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CSV_SPECIAL_RE = /[",\r\n]/;
const MS_PER_DAY = 86_400_000;
const PAD2 = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

function csvEscape(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  const s = String(val);
  if (CSV_SPECIAL_RE.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function toCsv(headers: string[], rows: unknown[][]): string {
  const lines = new Array<string>(rows.length + 1);
  lines[0] = headers.join(',');
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.length === 0) {
      lines[i + 1] = '';
      continue;
    }
    let line = csvEscape(r[0]);
    for (let c = 1; c < r.length; c++) {
      line += `,${csvEscape(r[c])}`;
    }
    lines[i + 1] = line;
  }
  return `${lines.join('\n')}\n`;
}

function pad2(n: number): string {
  return n >= 0 && n < 60 && Number.isInteger(n) ? PAD2[n] : String(n).padStart(2, '0');
}

function padN(n: number, len: number): string {
  return String(n).padStart(len, '0');
}

const KNOWN_DOMAIN_ANOMALIES = new Set<string>(
  Object.values(HEALTHY365_MODULES).flatMap((m) => m.anomalyTypes.map((a) => `${a.table}:${a.code}`)),
);

function anomalyRate(
  anomalies: AnomalySpec[],
  hasRecognizedDomainOverride: boolean,
  table: string,
  code: string,
  fallback = 0.03,
): number {
  const found = anomalies.find((a) => a && typeof a === 'object' && a.table === table && a.code === code);
  if (found) return Math.min(0.15, Math.max(0.005, Number(found.rate) || fallback));
  // Only suppress defaults when the spec explicitly requested at least one recognized non-`users` domain anomaly.
  // Prevents hallucinated or `users`-only codes from silently zeroing out all activity/wellness anomalies.
  return hasRecognizedDomainOverride ? 0 : fallback;
}

function buildDataDictionary(modules: Healthy365ModuleId[], title: string): string {
  const uniqueMods = [...new Set(modules.filter(isHealthy365ModuleId))];
  const tables = tablesForModules(uniqueMods);
  const rules = uniqueMods.flatMap((m) => HEALTHY365_MODULES[m]?.hpbRules ?? []);

  const sections = [
    `# ${title} — Sample Data Dictionary`,
    '',
    'This dataset models realistic Singapore Healthy 365 activity, nutrition, goal, and rewards data.',
    'All timestamps are intended to represent Singapore Time (`UTC+08:00`) unless otherwise observed during data profiling.',
    '',
    '## Key Healthy 365 Domain Rules',
    ...rules.map((r) => `- ${r}`),
    '',
    '## Tables & Schemas',
  ];

  for (const t of tables) {
    sections.push('', `### \`${t.filename}\``, '', t.description, '', '| Column | Type | Description |', '| :--- | :--- | :--- |');
    for (const c of t.columns) {
      sections.push(`| \`${c.name}\` | ${c.type} | ${c.description} |`);
    }
  }
  return `${sections.join('\n')}\n`;
}

export function synthesizeHealthy365Dataset(
  spec: DatasetSpec,
  seed: number,
  assessmentTitle = 'Healthy 365 Assessment',
): SynthesizedDataset {
  const rng = createRng(Number.isFinite(seed) ? Math.trunc(seed) : 2026);
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];
  const randInt = (min: number, max: number) => min + Math.floor(rng() * (max - min + 1));

  const userCount = Math.min(DATASET_USER_COUNT_MAX, Math.max(DATASET_USER_COUNT_MIN, Number(spec.user_count) || 200));
  const days = Math.min(DATASET_DAYS_MAX, Math.max(DATASET_DAYS_MIN, Number(spec.days) || 28));
  const startDate = typeof spec.start_date === 'string' && isValidIsoDate(spec.start_date) ? spec.start_date : '2026-10-01';
  const startEpochMs = Date.parse(`${startDate}T00:00:00Z`);
  const dateCache = new Map<number, string>([[0, startDate]]);
  const dayFromStart = (offset: number): string => {
    let iso = dateCache.get(offset);
    if (iso === undefined) {
      iso = new Date(startEpochMs + offset * MS_PER_DAY).toISOString().slice(0, 10);
      dateCache.set(offset, iso);
    }
    return iso;
  };
  const anomalies = Array.isArray(spec?.anomalies)
    ? spec.anomalies.filter((a): a is AnomalySpec => Boolean(a && typeof a === 'object'))
    : [];
  const hasRecognizedDomainOverride = anomalies.some(
    (a) => a.table !== 'users' && KNOWN_DOMAIN_ANOMALIES.has(`${a.table}:${a.code}`),
  );
  const rateFor = (table: string, code: string, fallback = 0.03) =>
    anomalyRate(anomalies, hasRecognizedDomainOverride, table, code, fallback);
  const rawModules = Array.isArray(spec?.modules) ? spec.modules.filter(isHealthy365ModuleId) : [];
  const mods = new Set(rawModules);

  const files: SynthesizedFile[] = [];
  const manifest: AnomalyGroundTruth[] = [];

  const recordAnomaly = (table: string, code: string, description: string, sampleIds: string[], count: number) => {
    if (count > 0) {
      manifest.push({ table, code, description, injectedCount: count, sampleIds: sampleIds.slice(0, 6) });
    }
  };

  // -------------------------------------------------------------------------
  // 1. Core users.csv (always generated)
  // -------------------------------------------------------------------------
  interface UserRec {
    userId: string;
    age: number;
    maxHr: number;
    device: string;
    joinedDate: string;
  }
  const users: UserRec[] = [];
  const userRows: unknown[][] = [];
  const badAgeIds: string[] = [];
  const casingIds: string[] = [];

  for (let i = 1; i <= userCount; i++) {
    const userId = `H365-${padN(i, 4)}`;
    let age = randInt(20, 68);
    const gender = rng() < 0.49 ? 'F' : rng() < 0.98 ? 'M' : 'Other';
    let area = pick(SINGAPORE_PLANNING_AREAS);
    const device = pick(TRACKER_MODELS);
    const enrolled = rng() < 0.62;
    const joinedDate = dayFromStart(-randInt(15, 720));

    // Inject small realistic demographic dirtiness (~2%)
    let ageCell: number | string = age;
    if (rng() < 0.02) {
      ageCell = rng() < 0.5 ? '' : rng() < 0.5 ? 5 : 132;
      badAgeIds.push(userId);
    }
    if (rng() < 0.025) {
      area = rng() < 0.5 ? area.toUpperCase() : ` ${area.toLowerCase()} `;
      casingIds.push(userId);
    }

    users.push({ userId, age, maxHr: 220 - age, device, joinedDate });
    userRows.push([userId, ageCell, gender, area, device, enrolled, joinedDate]);
  }
  recordAnomaly('users', 'invalid_or_missing_age', 'Blank or out-of-range age (<13 or >110) affecting 220-age max HR calc.', badAgeIds, badAgeIds.length);
  recordAnomaly('users', 'inconsistent_planning_area', 'Mixed casing or leading/trailing spaces in planning_area.', casingIds, casingIds.length);

  files.push({
    filename: 'users.csv',
    content: toCsv(
      ['user_id', 'age', 'gender', 'planning_area', 'primary_device', 'healthier_sg_enrolled', 'joined_date'],
      userRows,
    ),
    rowCount: userRows.length,
    description: 'Registered Healthy 365 participants, demographics, paired wearable/app, and Healthier SG enrolment.',
  });

  // -------------------------------------------------------------------------
  // 2. heart_rate_telemetry.csv (MVPA sessions + minute-level BPM)
  // -------------------------------------------------------------------------
  if (mods.has('heart_rate_mvpa')) {
    const hrRows: unknown[][] = [];
    const impossibleBpmIds: string[] = [];
    const dupHrIds: string[] = [];
    const utcDriftIds: string[] = [];
    const impossibleRate = rateFor('heart_rate_telemetry', 'impossible_bpm', 0.025);
    const dupRate = rateFor('heart_rate_telemetry', 'duplicate_hr_sync', 0.03);
    const driftRate = rateFor('heart_rate_telemetry', 'utc_sgt_drift', 0.025);

    let readingSeq = 1;
    // Generate ~160 workout sessions (6 to 22 mins each) -> ~2,200 minute-level rows
    const sessionCount = Math.min(200, Math.max(90, Math.round(userCount * 0.7)));
    for (let s = 0; s < sessionCount; s++) {
      const u = pick(users);
      const dayOffset = randInt(0, days - 1);
      const dateStr = dayFromStart(dayOffset);
      const startHour = pick([6, 7, 17, 18, 19, 20]);
      const startMin = randInt(0, 35);
      // Mix of <10 min short bouts (6-9 mins, shouldn't qualify for MVPA!) and qualifying 10-22 min bouts
      const boutLen = rng() < 0.3 ? randInt(6, 9) : randInt(10, 22);
      const isQualifyingIntensity = rng() < 0.78;
      const workoutMode = rng() < 0.72;
      const useUtcDrift = rng() < driftRate;

      for (let m = 0; m < boutLen; m++) {
        const totalMins = startHour * 60 + startMin + m;
        const hh = Math.floor(totalMins / 60) % 24;
        const mm = totalMins % 60;
        const readingId = `HR-${padN(readingSeq++, 6)}`;
        const tzSuffix = useUtcDrift ? 'Z' : '+08:00';
        const ts = `${dateStr}T${pad2(hh)}:${pad2(mm)}:00${tzSuffix}`;
        if (useUtcDrift) utcDriftIds.push(readingId);

        const baseBpm = isQualifyingIntensity
          ? Math.round(u.maxHr * (0.65 + rng() * 0.22)) // Moderate to Vigorous (65-87%)
          : Math.round(u.maxHr * (0.50 + rng() * 0.12)); // Light (50-62%)
        let bpm = baseBpm;

        if (rng() < impossibleRate) {
          bpm = rng() < 0.5 ? randInt(0, 22) : randInt(240, 285);
          impossibleBpmIds.push(readingId);
        }

        hrRows.push([readingId, u.userId, ts, bpm, workoutMode, u.device]);

        if (rng() < dupRate) {
          const altDevice = u.device === 'Axtro Fit 4' ? 'Apple Health' : 'Axtro Fit 4';
          const dupId = `HR-${padN(readingSeq++, 6)}`;
          // Derive duplicate BPM from clean baseBpm so impossible_bpm counts stay exact
          const dupBpm = Math.max(40, Math.min(220, baseBpm + randInt(-2, 2)));
          hrRows.push([dupId, u.userId, ts, dupBpm, workoutMode, altDevice]);
          dupHrIds.push(dupId);
          if (useUtcDrift) utcDriftIds.push(dupId);
        }
      }
    }

    recordAnomaly('heart_rate_telemetry', 'impossible_bpm', 'BPM <= 25 or BPM > 235 sensor spikes/dropouts.', impossibleBpmIds, impossibleBpmIds.length);
    recordAnomaly('heart_rate_telemetry', 'duplicate_hr_sync', 'Same user & timestamp synced from two trackers.', dupHrIds, dupHrIds.length);
    recordAnomaly('heart_rate_telemetry', 'utc_sgt_drift', 'Workout session timestamps recorded with Z (UTC) instead of +08:00.', utcDriftIds, utcDriftIds.length);

    files.push({
      filename: 'heart_rate_telemetry.csv',
      content: toCsv(
        ['reading_id', 'user_id', 'recorded_at_sgt', 'bpm', 'workout_mode', 'device_source'],
        hrRows,
      ),
      rowCount: hrRows.length,
      description: 'Minute-level wearable heart rate readings synced from HPB trackers and connected fitness apps.',
    });
  }

  // -------------------------------------------------------------------------
  // 3. daily_steps.csv
  // -------------------------------------------------------------------------
  if (mods.has('steps_nsc')) {
    const stepRows: unknown[][] = [];
    const overlapIds: string[] = [];
    const extremeIds: string[] = [];
    const lateIds: string[] = [];
    const overlapRate = rateFor('daily_steps', 'multi_device_overlap', 0.045);
    const extremeRate = rateFor('daily_steps', 'extreme_or_negative_steps', 0.02);
    const lateRate = rateFor('daily_steps', 'late_arriving_sync', 0.05);

    let seq = 1;
    const activeUsers = users.slice(0, Math.min(users.length, 140));
    for (const u of activeUsers) {
      for (let d = 0; d < days; d++) {
        if (rng() < 0.25) continue; // natural non-sync days
        const actDate = dayFromStart(d);
        const baseSteps = randInt(2200, 14500);
        let steps = baseSteps;
        let dist = Math.round(steps * 0.00074 * 100) / 100;
        const stepId = `STP-${padN(seq++, 6)}`;

        let syncLagDays = 0;
        if (rng() < lateRate) {
          syncLagDays = randInt(4, 9);
          lateIds.push(stepId);
        }
        const syncDate = syncLagDays === 0 ? actDate : dayFromStart(d + syncLagDays);
        const baseSyncTs = `${actDate}T${pad2(randInt(7, 23))}:${pad2(randInt(0, 59))}:00+08:00`;
        const syncTs = syncLagDays > 0
          ? `${syncDate}T${pad2(randInt(7, 23))}:${pad2(randInt(0, 59))}:00+08:00`
          : baseSyncTs;

        if (rng() < extremeRate) {
          steps = rng() < 0.5 ? -randInt(100, 1500) : randInt(135000, 220000);
          dist = Math.round(Math.abs(steps) * 0.00074 * 100) / 100;
          extremeIds.push(stepId);
        }

        stepRows.push([stepId, u.userId, actDate, steps, dist, syncTs, u.device]);

        if (rng() < overlapRate) {
          const dupId = `STP-${padN(seq++, 6)}`;
          const altDevice = u.device === 'Apple Health' ? 'Axtro Fit 4' : 'Apple Health';
          const altSteps = Math.max(0, baseSteps + randInt(-650, 650));
          stepRows.push([
            dupId,
            u.userId,
            actDate,
            altSteps,
            Math.round(altSteps * 0.00074 * 100) / 100,
            baseSyncTs,
            altDevice,
          ]);
          overlapIds.push(dupId);
        }
      }
    }

    recordAnomaly('daily_steps', 'multi_device_overlap', 'Duplicate daily step rows for the same user_id & activity_date from different trackers.', overlapIds, overlapIds.length);
    recordAnomaly('daily_steps', 'extreme_or_negative_steps', 'Negative step counts or extreme spikes > 120,000 steps/day.', extremeIds, extremeIds.length);
    recordAnomaly('daily_steps', 'late_arriving_sync', 'Tracker sync_timestamp_sgt arriving 4-9 days after activity_date.', lateIds, lateIds.length);

    files.push({
      filename: 'daily_steps.csv',
      content: toCsv(
        ['step_log_id', 'user_id', 'activity_date', 'step_count', 'distance_km', 'sync_timestamp_sgt', 'device_source'],
        stepRows,
      ),
      rowCount: stepRows.length,
      description: 'Daily step sync records from HPB trackers and connected third-party apps.',
    });
  }

  // -------------------------------------------------------------------------
  // 4. meal_logs.csv (Singapore meals, Nutri-Grade, HCS QR scans)
  // -------------------------------------------------------------------------
  if (mods.has('meal_logging_edsh')) {
    const mealRows: unknown[][] = [];
    const dupQrIds: string[] = [];
    const nullCalIds: string[] = [];
    const badGradeIds: string[] = [];
    const dupQrRate = rateFor('meal_logs', 'duplicate_qr_scan', 0.04);
    const nullCalRate = rateFor('meal_logs', 'null_calories', 0.03);
    const badGradeRate = rateFor('meal_logs', 'invalid_nutri_grade', 0.025);

    let seq = 1;
    const mealCount = Math.min(2400, Math.max(1000, userCount * 8));
    for (let i = 0; i < mealCount; i++) {
      const u = pick(users);
      const dish = pick(SINGAPORE_MEALS);
      const d = randInt(0, days - 1);
      const dateStr = dayFromStart(d);
      const hourByPeriod = { breakfast: randInt(7, 9), lunch: randInt(12, 13), dinner: randInt(18, 20), snack: randInt(14, 16) };
      const hh = hourByPeriod[dish.period];
      const mm = randInt(0, 58);
      const ss = randInt(0, 40);
      const ts = `${dateStr}T${pad2(hh)}:${pad2(mm)}:${pad2(ss)}+08:00`;
      const mealId = `ML-${padN(seq++, 6)}`;

      const baseCalories = Math.max(0, dish.calories + randInt(-30, 40));
      let calories: number | string = baseCalories;
      if (rng() < nullCalRate) {
        calories = rng() < 0.7 ? '' : -randInt(50, 250);
        nullCalIds.push(mealId);
      }

      let nutriGrade: string = dish.nutriGrade;
      if (nutriGrade && rng() < badGradeRate) {
        nutriGrade = rng() < 0.5 ? 'E' : nutriGrade.toLowerCase();
        badGradeIds.push(mealId);
      }

      const qrCode = dish.hcs && rng() < 0.65 ? `EDSH-QR-${padN(randInt(100000, 999999), 6)}` : '';
      mealRows.push([
        mealId, u.userId, ts, dish.period, dish.name, calories, dish.sugar, dish.sodium, nutriGrade, dish.hcs, qrCode,
      ]);

      if (qrCode && rng() < dupQrRate) {
        const dupId = `ML-${padN(seq++, 6)}`;
        const dupTs = `${dateStr}T${pad2(hh)}:${pad2(mm)}:${pad2(Math.min(59, ss + randInt(5, 18)))}+08:00`;
        mealRows.push([
          dupId, u.userId, dupTs, dish.period, dish.name, baseCalories, dish.sugar, dish.sodium, dish.nutriGrade, dish.hcs, qrCode,
        ]);
        dupQrIds.push(dupId);
      }
    }

    recordAnomaly('meal_logs', 'duplicate_qr_scan', 'Identical partner_qr_code scanned multiple times within 60 seconds.', dupQrIds, dupQrIds.length);
    recordAnomaly('meal_logs', 'null_calories', 'Blank or negative calories_kcal for logged dishes.', nullCalIds, nullCalIds.length);
    recordAnomaly('meal_logs', 'invalid_nutri_grade', 'Non-standard Nutri-Grade codes (e.g. "E" or lowercase).', badGradeIds, badGradeIds.length);

    files.push({
      filename: 'meal_logs.csv',
      content: toCsv(
        ['meal_log_id', 'user_id', 'logged_at_sgt', 'meal_period', 'food_item', 'calories_kcal', 'sugar_g', 'sodium_mg', 'nutri_grade', 'is_hcs', 'partner_qr_code'],
        mealRows,
      ),
      rowCount: mealRows.length,
      description: 'Logged Singapore meals & beverages with nutrition metrics, Nutri-Grade, and EDSH partner QR scans.',
    });
  }

  // -------------------------------------------------------------------------
  // 5. user_goals.csv
  // -------------------------------------------------------------------------
  if (mods.has('goals_challenges')) {
    const goalRows: unknown[][] = [];
    const invertedIds: string[] = [];
    const overlapGoalIds: string[] = [];
    const nonPosIds: string[] = [];
    const invRate = rateFor('user_goals', 'inverted_goal_dates', 0.03);
    const ovRate = rateFor('user_goals', 'overlapping_active_goals', 0.04);
    const npRate = rateFor('user_goals', 'non_positive_target', 0.025);

    const templates = [
      { type: 'daily_steps', targets: [5000, 7500, 10000], challenge: 'National Steps Challenge' },
      { type: 'weekly_mvpa_mins', targets: [150, 180, 210], challenge: 'National Steps Challenge' },
      { type: 'sleep_hours', targets: [7, 7.5, 8], challenge: 'Sleep Challenge' },
      { type: 'hcs_meals_weekly', targets: [5, 7, 10], challenge: 'Eat Drink Shop Healthy' },
    ];

    let seq = 1;
    for (const u of users) {
      const count = randInt(1, 3);
      // Sample distinct goal templates without replacement so only intentional ovRate rows overlap
      const shuffled = [...templates];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      for (let g = 0; g < count; g++) {
        const tpl = shuffled[g];
        const goalId = `GL-${padN(seq++, 5)}`;
        let target = pick(tpl.targets);
        const startOffset = -randInt(0, 14);
        const endSpan = randInt(28, 90);
        const gStart = dayFromStart(startOffset);
        const baseEnd = dayFromStart(startOffset + endSpan);
        let gEnd = baseEnd;
        const status = rng() < 0.78 ? 'active' : rng() < 0.92 ? 'completed' : 'cancelled';

        let isInverted = false;
        if (rng() < invRate) {
          gEnd = dayFromStart(startOffset - randInt(5, 20));
          invertedIds.push(goalId);
          isInverted = true;
        }
        if (rng() < npRate) {
          target = rng() < 0.5 ? 0 : -target;
          nonPosIds.push(goalId);
        }

        goalRows.push([goalId, u.userId, tpl.type, target, tpl.challenge, gStart, gEnd, status]);

        if (status === 'active' && !isInverted && rng() < ovRate) {
          const ovId = `GL-${padN(seq++, 5)}`;
          goalRows.push([
            ovId,
            u.userId,
            tpl.type,
            pick(tpl.targets),
            'Personal Goal',
            dayFromStart(startOffset + 5),
            dayFromStart(startOffset + endSpan + 15),
            'active',
          ]);
          overlapGoalIds.push(ovId);
        }
      }
    }

    recordAnomaly('user_goals', 'inverted_goal_dates', 'Goal end_date earlier than start_date.', invertedIds, invertedIds.length);
    recordAnomaly('user_goals', 'overlapping_active_goals', 'Overlapping active goals for the same user_id & goal_type.', overlapGoalIds, overlapGoalIds.length);
    recordAnomaly('user_goals', 'non_positive_target', 'Zero or negative target_value.', nonPosIds, nonPosIds.length);

    files.push({
      filename: 'user_goals.csv',
      content: toCsv(
        ['goal_id', 'user_id', 'goal_type', 'target_value', 'challenge_name', 'start_date', 'end_date', 'status'],
        goalRows,
      ),
      rowCount: goalRows.length,
      description: 'Personalised daily/weekly wellness targets and HPB national challenge enrolments.',
    });
  }

  // -------------------------------------------------------------------------
  // 6. badge_awards.csv & healthpoints_ledger.csv
  // -------------------------------------------------------------------------
  if (mods.has('badges_healthpoints')) {
    const badgeRows: unknown[][] = [];
    const orphanBadgeIds: string[] = [];
    const orphanRate = rateFor('badge_awards', 'orphaned_badge_user', 0.03);

    let bSeq = 1;
    for (const u of users) {
      const unlocks = randInt(0, 3);
      for (let k = 0; k < unlocks; k++) {
        const badge = pick(BADGE_CATALOG);
        const awardId = `BDG-${padN(bSeq++, 5)}`;
        const ts = `${dayFromStart(randInt(0, days - 1))}T${pad2(randInt(8, 22))}:${pad2(randInt(0, 59))}:00+08:00`;
        badgeRows.push([awardId, u.userId, badge.code, badge.name, ts, badge.criteria]);
      }
    }
    // Inject orphaned badge rows
    const orphanCount = Math.max(0, Math.round(badgeRows.length * orphanRate));
    for (let o = 0; o < orphanCount; o++) {
      const badge = pick(BADGE_CATALOG);
      const awardId = `BDG-${padN(bSeq++, 5)}`;
      const fakeUser = `H365-${9000 + o}`;
      const ts = `${dayFromStart(randInt(0, days - 1))}T12:00:00+08:00`;
      badgeRows.push([awardId, fakeUser, badge.code, badge.name, ts, badge.criteria]);
      orphanBadgeIds.push(awardId);
    }
    recordAnomaly('badge_awards', 'orphaned_badge_user', 'Badge awards referencing non-existent user_id values.', orphanBadgeIds, orphanBadgeIds.length);

    files.push({
      filename: 'badge_awards.csv',
      content: toCsv(
        ['award_id', 'user_id', 'badge_code', 'badge_name', 'awarded_at_sgt', 'criteria_value'],
        badgeRows,
      ),
      rowCount: badgeRows.length,
      description: 'Non-redeemable digital milestone badges stored in participants\' Healthy 365 badge albums.',
    });

    // Healthpoints ledger
    const hpRows: unknown[][] = [];
    const dupCreditIds: string[] = [];
    const negBalIds: string[] = [];
    const dupCreditRate = rateFor('healthpoints_ledger', 'duplicate_points_credit', 0.035);
    const negBalRate = rateFor('healthpoints_ledger', 'negative_balance_redeem', 0.025);

    const earnSources = [
      { source: 'daily_steps_tier', pts: 40 },
      { source: 'mvpa_weekly', pts: 150 },
      { source: 'hcs_qr_scan', pts: 30 },
      { source: 'meal_log', pts: 20 },
    ];
    const bonusTs = `${startDate}T08:00:00+08:00`;
    // Always stamp redemptions after the latest possible earn timestamp (22:59:00+08:00) on the final day
    const redeemTs = `${dayFromStart(days - 1)}T23:30:00+08:00`;
    let tSeq = 1;
    for (const u of users) {
      let balance = 0;
      // ~45% of participants carry a prior quarterly challenge milestone bonus so valid redemptions (>=750 pts) occur realistically
      if (rng() < 0.45) {
        const bonusTxnId = `HP-${padN(tSeq++, 6)}`;
        const bonusRefId = `EVT-${padN(tSeq, 6)}`;
        const bonusPts = rng() < 0.35 ? 1000 : 500;
        balance += bonusPts;
        hpRows.push([bonusTxnId, u.userId, bonusTs, 'earn', 'mvpa_weekly', bonusPts, bonusRefId]);
      }

      const events = randInt(5, 14);
      for (let e = 0; e < events; e++) {
        const src = pick(earnSources);
        const txnId = `HP-${padN(tSeq++, 6)}`;
        const refId = `EVT-${padN(tSeq, 6)}`;
        const ts = `${dayFromStart(randInt(0, days - 1))}T${pad2(randInt(7, 22))}:${pad2(randInt(0, 59))}:00+08:00`;
        balance += src.pts;
        hpRows.push([txnId, u.userId, ts, 'earn', src.source, src.pts, refId]);

        if (rng() < dupCreditRate) {
          const dupId = `HP-${padN(tSeq++, 6)}`;
          hpRows.push([dupId, u.userId, ts, 'earn', src.source, src.pts, refId]);
          dupCreditIds.push(dupId);
        }
      }

      if (rng() < 0.35) {
        const reward = pick(HEALTHPOINTS_REWARDS);
        const txnId = `HP-${padN(tSeq++, 6)}`;
        if (balance >= reward.cost) {
          balance -= reward.cost;
          hpRows.push([txnId, u.userId, redeemTs, 'redeem', reward.name, -reward.cost, `RDM-${padN(tSeq, 5)}`]);
        } else if (rng() < negBalRate * 4) {
          // Over-redemption or inverted sign bug
          const pts = rng() < 0.5 ? -reward.cost : reward.cost;
          hpRows.push([txnId, u.userId, redeemTs, 'redeem', reward.name, pts, `RDM-${padN(tSeq, 5)}`]);
          negBalIds.push(txnId);
        }
      }
    }

    recordAnomaly('healthpoints_ledger', 'duplicate_points_credit', 'Duplicate earn transactions sharing the same reference_event_id & user_id.', dupCreditIds, dupCreditIds.length);
    recordAnomaly('healthpoints_ledger', 'negative_balance_redeem', 'Redemptions exceeding earned balance or carrying positive points_delta.', negBalIds, negBalIds.length);

    files.push({
      filename: 'healthpoints_ledger.csv',
      content: toCsv(
        ['txn_id', 'user_id', 'txn_timestamp_sgt', 'txn_type', 'source_or_reward', 'points_delta', 'reference_event_id'],
        hpRows,
      ),
      rowCount: hpRows.length,
      description: 'Healthpoints earn and redemption ledger (HPB eVouchers, Credit$, SimplyGo eVouchers, donations).',
    });
  }

  // -------------------------------------------------------------------------
  // 7. sleep_logs.csv
  // -------------------------------------------------------------------------
  if (mods.has('sleep_wellness')) {
    const sleepRows: unknown[][] = [];
    const stageMismatchIds: string[] = [];
    const midnightInvIds: string[] = [];
    const stageRate = rateFor('sleep_logs', 'sleep_stage_mismatch', 0.04);
    const invRate = rateFor('sleep_logs', 'sleep_end_before_start', 0.03);

    let seq = 1;
    const sleepUsers = users.slice(0, Math.min(users.length, 120));
    for (const u of sleepUsers) {
      for (let d = 0; d < Math.min(days, 21); d++) {
        if (rng() < 0.35) continue;
        const sleepId = `SLP-${padN(seq++, 6)}`;
        const nightDate = dayFromStart(d);
        const startHour = pick([22, 23, 0]);
        const startMin = randInt(0, 55);
        const durMins = randInt(310, 510);
        const deep = Math.round(durMins * (0.16 + rng() * 0.08));
        const rem = Math.round(durMins * (0.18 + rng() * 0.08));
        const awake = randInt(10, 35);
        let light = Math.max(30, durMins - deep - rem - awake);

        const nextNightDate = dayFromStart(d + 1);
        const actualStartDate = startHour === 0 ? nextNightDate : nightDate;
        const startIso = `${actualStartDate}T${pad2(startHour)}:${pad2(startMin)}:00+08:00`;

        const wakeTotal = startHour * 60 + startMin + durMins;
        const crossesMidnight = startHour >= 22 && wakeTotal >= 1440;
        const wakeDate = crossesMidnight ? nextNightDate : actualStartDate;
        const wakeH = Math.floor((wakeTotal % 1440) / 60);
        const wakeM = wakeTotal % 60;
        let endIso = `${wakeDate}T${pad2(wakeH)}:${pad2(wakeM)}:00+08:00`;

        if (crossesMidnight && rng() < invRate) {
          // Recorded on start date instead of next day -> end < start
          endIso = `${nightDate}T${pad2(wakeH)}:${pad2(wakeM)}:00+08:00`;
          midnightInvIds.push(sleepId);
        }
        if (rng() < stageRate) {
          light += randInt(25, 75);
          stageMismatchIds.push(sleepId);
        }

        sleepRows.push([sleepId, u.userId, startIso, endIso, durMins, deep, light, rem, awake]);
      }
    }

    recordAnomaly('sleep_logs', 'sleep_stage_mismatch', 'Sum of deep+light+rem+awake does not match duration_mins.', stageMismatchIds, stageMismatchIds.length);
    recordAnomaly('sleep_logs', 'sleep_end_before_start', 'Midnight-spanning sessions where sleep_end_sgt was stamped on the start date.', midnightInvIds, midnightInvIds.length);

    files.push({
      filename: 'sleep_logs.csv',
      content: toCsv(
        ['sleep_id', 'user_id', 'sleep_start_sgt', 'sleep_end_sgt', 'duration_mins', 'deep_mins', 'light_mins', 'rem_mins', 'awake_mins'],
        sleepRows,
      ),
      rowCount: sleepRows.length,
      description: 'Nightly wearable sleep sessions and sleep stage breakdowns (HPB 7+ hour target).',
    });
  }

  // Candidate-safe Data Dictionary (NEVER includes anomalyManifest!)
  const dictMd = buildDataDictionary(rawModules, assessmentTitle);
  files.push({
    filename: 'DATA_DICTIONARY.md',
    content: dictMd,
    rowCount: 0,
    description: 'Table schemas, column definitions, and Healthy 365 business rules.',
  });

  const sampleDataManifest = files
    .filter((f) => f.filename.endsWith('.csv'))
    .map((f) => ({ filename: f.filename, rows: f.rowCount, description: f.description }));

  return { files, sampleDataManifest, anomalyManifest: manifest };
}
