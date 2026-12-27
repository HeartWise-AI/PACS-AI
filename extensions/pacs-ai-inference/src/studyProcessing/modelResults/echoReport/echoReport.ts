// Structured echo report: sections in standard echo order, measured SR values first, then AI
// estimates, and a conclusion listing only positive, actionable findings by structure.
//
// TypeScript port of pacs-ai-backend model-examples/PanEcho/utils/echo_report.py (the same
// module serves the PanEcho / EchoAlign HTML reports and CardioAgent's chat summary). Cut-offs,
// routing and wording live in echo_report_thresholds.json (versioned, with references): change
// them there, in every copy, never here. echoReport.parity.test.ts checks this port against the
// Python outputs of PanEcho 1.3.2 and earlier.
//
// It builds the report of the results of those releases again. A later result shows its own report
// (currentReport.ts), and this module grades only the SR values that the drawer adds to it.
import { isEchoSrDamaged } from '../echoSrContract';
import thresholds from './echo_report_thresholds.json';

export type Lang = 'en' | 'fr';
export type Bilingual = { en: string; fr: string };
type Rec = Record<string, unknown>;

export const ECHO_REPORT_SCHEMA = 'echo-structured-report/1';
export const MODEL_PANECHO = 'PanEcho';
export const MODEL_ECHOALIGN = 'EchoAlign';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type EchoReportConfig = any;
export const ECHO_REPORT_CONFIG: EchoReportConfig = thresholds;

function isRecord(value: unknown): value is Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): number | null {
  if (typeof value === 'boolean' || value === null || value === undefined) {
    return null;
  }
  const number =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value)
        : NaN;
  return Number.isFinite(number) ? number : null;
}

function probabilityOf(value: unknown): number | null {
  const number = finite(value);
  return number !== null && number >= 0 && number <= 1 ? number : null;
}

export function modelFamily(modelName: string | null | undefined): string | null {
  const name = (modelName ?? '').toLowerCase();
  if (name.startsWith('echoalign')) {
    return MODEL_ECHOALIGN;
  }
  if (name.startsWith('panecho')) {
    return MODEL_PANECHO;
  }
  return null;
}

export function normalizeSex(sex: unknown): 'male' | 'female' | null {
  const text = String(sex ?? '')
    .trim()
    .toLowerCase();
  if (['m', 'male', 'man', 'homme', 'h'].includes(text)) {
    return 'male';
  }
  if (['f', 'female', 'woman', 'femme'].includes(text)) {
    return 'female';
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Formatting (Python semantics: correctly rounded, exact binary ties to even)
// ---------------------------------------------------------------------------------------------

export function toFixedPy(value: number, digits: number): string {
  // Number.prototype.toFixed is correctly rounded except on exact binary ties, where it rounds
  // away from zero and Python rounds half to even. Detect a tie on the exact decimal expansion of
  // the double (toFixed(100) is exact for these magnitudes), never on value * 10 ** digits, which
  // can itself round (1.05 * 10 === 10.5 although 1.05 is below the tie).
  const exact = Math.abs(value).toFixed(100);
  const point = exact.indexOf('.');
  const rest = exact.slice(point + 1 + digits);
  let text = value.toFixed(digits);
  if (/^50*$/.test(rest)) {
    const truncated = Number(exact.slice(0, point + 1 + digits).replace(/\.$/, ''));
    const lastDigit = Number(exact.charAt(point + digits === point ? point - 1 : point + digits));
    const down = truncated.toFixed(digits);
    const up = (truncated + 10 ** -digits).toFixed(digits);
    text = `${value < 0 ? '-' : ''}${lastDigit % 2 === 0 ? down : up}`;
  }
  return text;
}

export function roundPy(value: number, digits: number): number {
  return Number(toFixedPy(value, digits));
}

export function formatNumber(value: number, digits: number, lang: Lang = 'en'): string {
  const text = toFixedPy(value, digits);
  return lang === 'fr' ? text.replace('.', ',') : text;
}

export function formatValue(
  value: number,
  unit: string | null | undefined,
  digits: number,
  lang: Lang = 'en'
): string {
  const u = (unit ?? '').trim();
  const text = formatNumber(value, digits, lang);
  return u ? `${text} ${u}` : text;
}

export function formatPercent(probability: number | null | undefined): string | null {
  if (probability === null || probability === undefined) {
    return null;
  }
  const pct = probability * 100;
  if (pct > 0 && pct < 1) {
    return '<1 %';
  }
  return `${roundPy(pct, 0).toFixed(0)} %`;
}

/** The decimals of a measured row (`_digits_for`). */
export function digitsFor(unit: string): number {
  if (['m/s', 'cm', 'cm2', 'cm²', 'm²'].includes(unit)) {
    return 2;
  }
  if (['%', 'mmHg', 'ml', 'mL', 'ms', '1/min'].includes(unit)) {
    return 0;
  }
  return 1;
}

export function unitDisplay(unit: unknown): string {
  const u = String(unit ?? '');
  const map: Record<string, string> = {
    cm2: 'cm²',
    ml: 'mL',
    'ml/m2': 'mL/m²',
    m2: 'm²',
    '(l/min)/m2': 'L/min/m²',
    'l/min': 'L/min',
  };
  return map[u] ?? u;
}

// ---------------------------------------------------------------------------------------------
// SR routing by Finding Site
// ---------------------------------------------------------------------------------------------

/** Section id of one echo-sr measurement, or null when it is not shown (patient data). */
export function routeSrMeasurement(
  entry: Rec,
  cfg: EchoReportConfig = ECHO_REPORT_CONFIG
): string | null {
  const routing = cfg.srRouting;
  const site = String(entry.site ?? '')
    .trim()
    .toLowerCase();
  const name = String(entry.measurement ?? '')
    .trim()
    .toLowerCase();
  for (const override of routing.measurementOverrides ?? []) {
    if (name.includes(override.contains) && (!override.site || override.site === site)) {
      return override.section;
    }
  }
  if (Object.prototype.hasOwnProperty.call(routing.sites, site)) {
    return routing.sites[site];
  }
  for (const pattern of routing.sitePatterns ?? []) {
    if (site.includes(pattern.contains)) {
      return pattern.section;
    }
  }
  if (!site || (routing.ignoredSites ?? []).includes(site)) {
    return null;
  }
  return 'other';
}

const GENERIC_NAMES = new Set([
  'peak velocity',
  'peak gradient',
  'mean gradient',
  'velocity time integral',
  'diameter',
  'cardiovascular orifice area',
  'cardiovascular orifice diameter',
  'pressure half-time',
  'deceleration time',
  'volume flow',
  'flow radius',
  'alias velocity',
  'stroke volume',
  'cardiac output',
  'cardiac index',
  'peak tissue velocity',
  'mean velocity',
  'peak instantaneous flow rate',
  'acceleration time',
  'deceleration slope',
  'acceleration slope',
  'ejection time',
  'stroke index',
  'area',
  'distance',
]);

function measurementLabel(entry: Rec): string {
  let label = String(entry.measurement ?? '');
  const qualifiers = ['method', 'flowDirection', 'cardiacPhase', 'mode', 'view']
    .filter(key => entry[key])
    .map(key => String(entry[key]));
  const site = String(entry.site ?? '');
  if (GENERIC_NAMES.has(label.toLowerCase()) && site) {
    label = `${site} ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
  }
  if (qualifiers.length) {
    label = `${label} (${qualifiers.join(', ')})`;
  }
  return label;
}

// ---------------------------------------------------------------------------------------------
// Measured metrics and rules
// ---------------------------------------------------------------------------------------------

export interface MetricValue {
  value: number;
  unit: string;
  label: Bilingual;
  digits: number;
  method?: string | null;
  derived?: boolean;
  from?: string;
}

function isRegurgitant(entry: Rec): boolean {
  return String(entry.flowDirection ?? '')
    .toLowerCase()
    .includes('regurg');
}

export function metricFromMeasurements(
  spec: Rec,
  measurements: Rec[]
): { value: number; method: unknown } | null {
  const sites = ((spec.site as string[]) ?? []).map(s => s.toLowerCase());
  const names = ((spec.measurement as string[]) ?? []).map(n => n.toLowerCase());
  const prefix = String(spec.measurementPrefix ?? '').toLowerCase();
  const found: Rec[] = [];
  for (const entry of measurements) {
    const site = String(entry.site ?? '').toLowerCase();
    const name = String(entry.measurement ?? '').toLowerCase();
    if (sites.length && !sites.includes(site)) continue;
    if (names.length && !names.includes(name)) continue;
    if (prefix && !name.startsWith(prefix)) continue;
    if (!names.length && !prefix) continue;
    if (spec.antegrade && isRegurgitant(entry)) continue;
    if (finite(entry.value) === null) continue;
    found.push(entry);
  }
  const phases = ((spec.cardiacPhase as string[]) ?? []).map(p => p.toLowerCase());
  let candidates = found;
  if (phases.length) {
    // The phase decides what an entry measures (RV S' is the systolic tissue velocity); SR order must not.
    const phased = found.filter(e => phases.includes(String(e.cardiacPhase ?? '').toLowerCase()));
    candidates = phased.length ? phased : found.filter(e => !e.cardiacPhase);
  }
  if (!candidates.length) {
    return null;
  }
  let chosen: Rec | null = null;
  for (const word of (spec.prefer as string[]) ?? []) {
    const matching = candidates.filter(e =>
      String(e.method ?? '')
        .toLowerCase()
        .includes(word)
    );
    if (matching.length) {
      chosen = matching[0];
      break;
    }
  }
  if (!chosen) {
    chosen = spec.max
      ? candidates.reduce(
          (best, e) => (Number(e.value) > Number(best.value) ? e : best),
          candidates[0]
        )
      : candidates[0];
  }
  return { value: Number(chosen.value), method: chosen.method };
}

/** Graded values read from an echo-sr-measurements result. */
export function measuredMetrics(
  measured: unknown,
  cfg: EchoReportConfig = ECHO_REPORT_CONFIG
): Record<string, MetricValue> {
  if (!isRecord(measured)) {
    return {};
  }
  const summary = isRecord(measured.summary) ? measured.summary : {};
  const measurements = Array.isArray(measured.measurements)
    ? measured.measurements.filter(isRecord)
    : [];
  const out: Record<string, MetricValue> = {};
  for (const [metric, spec] of Object.entries<Rec>(cfg.metrics)) {
    if (metric === 'comment') continue;
    let found: { value: number; method: unknown } | null = null;
    if (spec.summary) {
      const item = summary[spec.summary as string];
      if (isRecord(item) && finite(item.value) !== null) {
        found = { value: Number(item.value), method: item.method };
      }
    } else {
      found = metricFromMeasurements(spec, measurements);
    }
    if (!found) continue;
    let value = found.value * Number(spec.scale ?? 1.0);
    if (spec.abs) {
      value = Math.abs(value);
    }
    out[metric] = {
      value,
      unit: (spec.unit as string) ?? '',
      label: spec.label as Bilingual,
      digits: (spec.digits as number) ?? 1,
      method: (found.method as string) ?? null,
    };
  }
  for (const [metric, spec] of Object.entries<Rec>(cfg.derivedMetrics ?? {})) {
    if (metric === 'comment') continue;
    if (spec.prefer && out[spec.prefer as string]) {
      const base = out[spec.prefer as string];
      out[metric] = {
        ...base,
        label: spec.label as Bilingual,
        unit: spec.unit as string,
        digits: spec.digits as number,
      };
      continue;
    }
    if (spec.maxOf) {
      const parts = (spec.maxOf as string[]).filter(m => out[m]).map(m => [m, out[m]] as const);
      if (parts.length) {
        const [name, best] = parts.reduce((a, b) => (b[1].value > a[1].value ? b : a), parts[0]);
        out[metric] = {
          value: best.value,
          unit: spec.unit as string,
          label: best.label,
          digits: spec.digits as number,
          method: null,
          from: name,
        };
      }
      continue;
    }
    const num = out[(spec.numerator as string) ?? ''];
    const den = out[(spec.denominator as string) ?? ''];
    if (num && den && den.value > 0) {
      out[metric] = {
        value: num.value / den.value,
        unit: spec.unit as string,
        label: spec.label as Bilingual,
        digits: spec.digits as number,
        method: null,
        derived: true,
      };
    }
  }
  return out;
}

function cutsFor(rule: Rec, sex: string | null): number[] {
  const cuts = (rule.cuts ?? {}) as Record<string, number[]>;
  if (cuts.any) {
    return [...cuts.any];
  }
  return [...(cuts[sex ?? 'male'] ?? cuts.male ?? [])];
}

/** 0 when normal, else the 1-based level of the most severe cut crossed (value compared as displayed). */
export function gradeValue(
  rule: Rec,
  value: number,
  sex: string | null,
  digits?: number | null
): number {
  const v = digits === null || digits === undefined ? value : roundPy(value, digits);
  let level = 0;
  cutsFor(rule, sex).forEach((cut, index) => {
    const compare = rule.compare;
    const crossed =
      (compare === 'gt' && v > cut) ||
      (compare === 'ge' && v >= cut) ||
      (compare === 'lt' && v < cut) ||
      (compare === 'le' && v <= cut);
    if (crossed) {
      level = index + 1;
    }
  });
  return level;
}

function metricText(metric: MetricValue, lang: Lang): string {
  let text = `${metric.label[lang]} ${formatValue(metric.value, metric.unit, metric.digits ?? 1, lang)}`;
  if (metric.method) {
    text += ` (${metric.method})`;
  }
  return text;
}

function asValuesText(measured: Rec, lang: Lang): string {
  const summary = isRecord(measured.summary) ? measured.summary : {};
  const parts: string[] = [];
  const spec: [string, string, number, string][] = [
    ['avVmax', 'Vmax', 2, 'm/s'],
    ['avMeanGradient', lang === 'en' ? 'MG' : 'GM', 0, 'mmHg'],
    ['ava', lang === 'en' ? 'AVA' : 'SVA', 2, 'cm²'],
  ];
  for (const [key, label, digits, unit] of spec) {
    const item = summary[key];
    const value = isRecord(item) ? finite(item.value) : null;
    if (value !== null) {
      parts.push(`${label} ${formatValue(value, unit, digits, lang)}`);
    }
  }
  return parts.join(', ');
}

export interface MeasuredFinding {
  ruleId: string;
  concept: string;
  structure: string;
  ref?: string | null;
  positive: boolean;
  level: number;
  label: Bilingual | null;
  values: Bilingual;
  value?: number;
  unit?: string;
  discordantGrading?: boolean;
  gradeLabel?: { en: string | null; fr: string | null };
}

export function measuredFindings(
  measured: unknown,
  sex: string | null = null,
  cfg: EchoReportConfig = ECHO_REPORT_CONFIG
): MeasuredFinding[] {
  if (!isRecord(measured)) {
    return [];
  }
  const metrics = measuredMetrics(measured, cfg);
  const findings: MeasuredFinding[] = [];
  for (const rule of cfg.measuredRules as Rec[]) {
    const base = {
      ruleId: rule.id as string,
      concept: rule.concept as string,
      structure: rule.structure as string,
      ref: (rule.ref as string) ?? null,
    };
    const labels = rule.labels as Bilingual[];
    if (rule.metric === 'asGrading') {
      const grading = measured.asGrading;
      if (!isRecord(grading) || !grading.grade) continue;
      const grade = String(grading.grade);
      const level = ({ mild: 1, moderate: 2, severe: 3 } as Record<string, number>)[grade] ?? 0;
      const discordant = !!grading.discordant;
      const texts = {} as Bilingual;
      for (const lang of ['en', 'fr'] as Lang[]) {
        const parts: string[] = [];
        if (level) parts.push(labels[level - 1][lang]);
        if (discordant) parts.push((rule.discordantLabel as Bilingual)[lang]);
        texts[lang] = parts.join('; ');
      }
      findings.push({
        ...base,
        positive: !!(level || discordant),
        level,
        discordantGrading: discordant,
        label: texts,
        values: { en: asValuesText(measured, 'en'), fr: asValuesText(measured, 'fr') },
        gradeLabel: {
          en: (grading.label as string) ?? null,
          fr: ((grading.labelFr as string) || (grading.label as string)) ?? null,
        },
      });
      continue;
    }
    const metric = metrics[rule.metric as string];
    if (!metric) continue;
    const level = gradeValue(rule, metric.value, sex, metric.digits);
    findings.push({
      ...base,
      positive: level > 0,
      level,
      label: level ? labels[level - 1] : null,
      values: { en: metricText(metric, 'en'), fr: metricText(metric, 'fr') },
      value: metric.value,
      unit: metric.unit,
    });
  }
  return findings;
}

type Sex = 'male' | 'female';

export interface SexNeededValue {
  concept: string;
  values: Bilingual;
}

function valuesBySex(
  metrics: Record<string, MetricValue>,
  cfg: EchoReportConfig,
  isKept: (male: number, female: number) => boolean
): SexNeededValue[] {
  return (cfg.measuredRules as Rec[]).flatMap(rule => {
    const metric = metrics[rule.metric as string];
    const levelOf = (sex: Sex) => gradeValue(rule, metric.value, sex, metric.digits);
    return metric && isKept(levelOf('male'), levelOf('female'))
      ? [
          {
            concept: rule.concept as string,
            values: { en: metricText(metric, 'en'), fr: metricText(metric, 'fr') },
          },
        ]
      : [];
  });
}

/** Values that are normal at the male cut-offs and abnormal at the female ones. */
export const sexNeededValues = (
  metrics: Record<string, MetricValue>,
  cfg: EchoReportConfig = ECHO_REPORT_CONFIG
): SexNeededValue[] => valuesBySex(metrics, cfg, (male, female) => male === 0 && female > 0);

/** Values that are not graded the same for a man and for a woman. */
export const gradedBySex = (
  measured: unknown,
  cfg: EchoReportConfig = ECHO_REPORT_CONFIG
): SexNeededValue[] =>
  valuesBySex(measuredMetrics(measured, cfg), cfg, (male, female) => male !== female);

/**
 * The measured findings that hold for the sex given. Without it, a value whose cut-off depends on
 * the sex is not called normal, nor is another value of the same finding.
 */
export function readMeasured(
  measured: unknown,
  sex: string | null,
  cfg: EchoReportConfig = ECHO_REPORT_CONFIG
): { findings: MeasuredFinding[]; sexNeeded: SexNeededValue[] } {
  const sexNeeded = sex ? [] : sexNeededValues(measuredMetrics(measured, cfg), cfg);
  const findings = measuredFindings(measured, sex, cfg).filter(
    f => f.positive || !sexNeeded.some(value => value.concept === f.concept)
  );
  return { findings, sexNeeded };
}

// ---------------------------------------------------------------------------------------------
// AI findings and rows
// ---------------------------------------------------------------------------------------------

// The answers that say "not flagged". The thresholds file lists the positive ones only; any other
// answer is a damaged result, not a normal one.
const PANECHO_NEGATIVE_LABELS: Record<string, string> = {
  'Moderate or greater LV hypertrophy (increased wall thickness)': 'Normal or mildly increased',
  'Any level of LV hypertrophy (increased wall thickness)': 'Normal',
  'LV wall motion abnormalities': 'None',
  'Elevated LV outflow tract pressure': '0.0',
  'RV systolic function': 'Normal',
  'Right atrial (RA) size': 'Normal',
  'Elevated RA pressure': '0.0',
  'Bicuspid aortic valve': 'Normal',
  'Mitral valve stenosis': 'None',
  'Pericardial effusion': 'none_trace',
};
const ECHOALIGN_NEGATIVE_GRADES: Record<string, string[]> = {
  lv_enlargement_grade: ['normal'],
  lvh_grade: ['normal', 'borderline'],
  lv_systolic_dysfunction_grade: ['normal'],
  lv_diastolic_dysfunction_grade: ['normal', 'grade_i'],
  la_enlargement_grade: ['normal'],
  aortic_regurgitation_grade: ['normal', 'trace', 'mild'],
  mitral_regurgitation_grade: ['normal', 'trace', 'mild'],
  tricuspid_regurgitation_grade: ['normal', 'trace', 'mild'],
  pulmonary_hypertension_grade: ['normal', 'borderline', 'mild'],
};
const NO_AS_LABEL = 'No significant AS suspected';

function parseDiagnoses(value: unknown): Record<string, string> {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      return {};
    }
  }
  if (!isRecord(parsed)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(parsed)) {
    if (typeof item === 'string') {
      out[key] = item;
    } else if (typeof item === 'number' && Number.isFinite(item)) {
      out[key] = String(item);
    }
  }
  return out;
}

function panEchoParts(result: Rec) {
  const predictions = isRecord(result.predictions) ? result.predictions : {};
  const diagnoses = parseDiagnoses(result.diagnosis);
  const binaryRaw = isRecord(result.binaryProbabilities) ? result.binaryProbabilities : {};
  const binary: Record<string, number> = {};
  for (const [key, value] of Object.entries(binaryRaw)) {
    const n = probabilityOf(value);
    if (n !== null) binary[key] = n;
  }
  const screening = isRecord(result.asScreening) ? result.asScreening : null;
  return { predictions, diagnoses, binary, screening };
}

/** Something else is stored where an object belongs. */
const isNotRecord = (value: unknown): boolean => (value ?? null) !== null && !isRecord(value);

/** The keys of the stored diagnosis, readable or not; null when it cannot be read at all. */
function diagnosisKeys(value: unknown): string[] | null {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return isRecord(parsed) ? Object.keys(parsed) : null;
  } catch {
    return null;
  }
}

function echoAlignHeads(result: Rec): Record<string, Rec> {
  const predictions = isRecord(result.predictions) ? result.predictions : {};
  const { allHeads, keyHeads } = predictions;
  const heads = isRecord(allHeads) && Object.keys(allHeads).length ? allHeads : keyHeads;
  if (!isRecord(heads)) {
    return {};
  }
  const out: Record<string, Rec> = {};
  for (const [key, head] of Object.entries(heads)) {
    if (isRecord(head)) out[key] = head;
  }
  return out;
}

function ruleById(cfg: EchoReportConfig, id: string): Rec {
  const rule = (cfg.measuredRules as Rec[]).find(r => r.id === id);
  if (!rule) throw new Error(`unknown measured rule ${id}`);
  return rule;
}

function calibratedAsLabel(
  diagnoses: Record<string, string>,
  screening: Rec | null,
  labels: string[]
): string | null {
  const calibrated = screening ? screening.calibrated : null;
  const candidates = [...labels, NO_AS_LABEL].sort((a, b) => b.length - a.length);
  if (isRecord(calibrated) && candidates.includes(calibrated.label as string)) {
    return calibrated.label as string;
  }
  const text = diagnoses['Aortic valve stenosis'] ?? '';
  for (const label of candidates) {
    if (text.startsWith(`${label} (MHI-calibrated`)) {
      return label;
    }
  }
  return null;
}

/** The grades a percentage sums, and what the line calls them. */
type GradeSum = Partial<Bilingual> & { sumOf?: string[] };

/** `alsoNamed` of a rule: the class worse than a mild one, and from which probability it is named. */
type WorseClass = Bilingual & { class: string; minProbability: number };

export interface AiFinding {
  key: string;
  kind: string;
  concept: string;
  structure: string;
  positive: boolean;
  text: Bilingual | null;
  probability?: number | null;
  /** What the probability is of, when the line has to say it. */
  probabilityOf?: Partial<Bilingual>;
  /** The probability of the worse class that a mild line names too. */
  also?: Bilingual & { probability: number };
  threshold?: number | null;
  called?: string;
  calibrated?: boolean;
  value?: number;
  unit?: string;
  digits?: number;
  band?: number | null;
}

/**
 * Evaluated AI rules (positive or not) for one model result. An output that is there but cannot be
 * read is not evaluated: its key is added to `unreadable`.
 */
export function aiFindings(
  model: string,
  result: unknown,
  sex: string | null = null,
  cfg: EchoReportConfig = ECHO_REPORT_CONFIG,
  unreadable: string[] = []
): AiFinding[] {
  const family = modelFamily(model) ?? model;
  const rules = (cfg.aiRules[family] ?? []) as Rec[];
  const res = isRecord(result) ? result : {};
  const out: AiFinding[] = [];
  if (family === MODEL_PANECHO) {
    const { predictions, diagnoses, binary, screening } = panEchoParts(res);
    const named = diagnosisKeys(res.diagnosis);
    if (named === null && Object.keys(predictions).length > 0) {
      unreadable.push('diagnosis');
    }
    // These have a fallback: without this, a damaged one would be read as an absent one.
    for (const field of ['predictions', 'binaryProbabilities', 'asScreening']) {
      if (isNotRecord(res[field])) unreadable.push(field);
    }
    if (isNotRecord(screening?.calibrated)) {
      unreadable.push('asScreening');
    }
    for (const rule of rules) {
      const key = rule.key as string;
      const kind = rule.kind as string;
      const stored = key in predictions || !!named?.includes(key);
      const base = {
        key,
        kind,
        concept: rule.concept as string,
        structure: rule.structure as string,
      };
      if (kind === 'multiclass') {
        const called = diagnoses[key];
        const probs = predictions[key];
        const classes = rule.classes as string[];
        if (!classes.includes(called)) {
          if (stored) unreadable.push(key);
          continue;
        }
        const positiveMap = rule.positive as Record<string, Bilingual>;
        const positive = Object.prototype.hasOwnProperty.call(positiveMap, called);
        // Of the called class, the one the text names; never with the milder or worse classes.
        const probability =
          positive && Array.isArray(probs) && probs.length === classes.length
            ? probabilityOf(probs[classes.indexOf(called)])
            : null;
        const named = (rule.alsoNamed as Record<string, WorseClass> | undefined)?.[called];
        const worse =
          named && probability !== null
            ? probabilityOf((probs as unknown[])[classes.indexOf(named.class)])
            : null;
        out.push({
          ...base,
          positive,
          text: positive ? positiveMap[called] : null,
          probability,
          called,
          // Rounded so that the cut-off does not depend on the last bits of a softmax.
          ...(named && worse !== null && roundPy(worse, 6) >= named.minProbability
            ? { also: { probability: worse, en: named.en, fr: named.fr } }
            : {}),
        });
      } else if (kind === 'binary') {
        const called = diagnoses[key];
        if (called === undefined) {
          if (stored) unreadable.push(key);
          continue;
        }
        let probability: number | null = null;
        if (key in binary) {
          probability = rule.positiveIndex === 1 ? binary[key] : 1.0 - binary[key];
        }
        let positive = called === rule.positiveLabel;
        let threshold: number | undefined;
        if (
          rule.minProbability !== undefined &&
          rule.minProbability !== null &&
          probability !== null
        ) {
          // MHI site cut-off on P(positive class) (positiveIndex already applied); the model's own label uses
          // 0.5. Rounded to the 6 decimals of the stored binaryProbabilities, as the Python engine does.
          threshold = Number(rule.minProbability);
          positive = roundPy(probability, 6) >= threshold;
        }
        // The cut-off needs the probability when the result has one.
        const lostProbability =
          rule.minProbability !== undefined &&
          probability === null &&
          isRecord(res.binaryProbabilities) &&
          key in res.binaryProbabilities;
        const known = called === rule.positiveLabel || called === PANECHO_NEGATIVE_LABELS[key];
        if (!positive && (!known || lostProbability)) {
          unreadable.push(key);
          continue;
        }
        out.push({
          ...base,
          probability,
          called,
          ...(threshold !== undefined ? { threshold } : {}),
          positive,
          text: positive ? (rule.text as Bilingual) : null,
        });
      } else if (kind === 'regression') {
        const value = finite(predictions[key]);
        if (value === null) {
          if (stored) unreadable.push(key);
          continue;
        }
        const measuredRule = ruleById(cfg, rule.rule as string);
        const digits = (rule.digits as number) ?? 1;
        const level = gradeValue(measuredRule, value, sex, digits);
        out.push({
          ...base,
          positive: level > 0,
          text: level ? (measuredRule.labels as Bilingual[])[level - 1] : null,
          value,
          unit: (rule.unit as string) ?? '',
          digits,
          band: (rule.band as number) ?? null,
        });
      } else if (kind === 'asCalibrated') {
        const positiveLabels = rule.positiveLabels as string[];
        const label = calibratedAsLabel(diagnoses, screening, positiveLabels);
        if (label === null) {
          // A result without calibration has a screening score only: nothing to evaluate.
          const calibrated = isRecord(screening?.calibrated) && !!screening.calibrated.label;
          const damaged = named?.includes(key) && diagnoses[key] === undefined;
          if (calibrated || damaged || diagnoses[key]?.includes('MHI-calibrated')) {
            unreadable.push(key);
          }
          continue;
        }
        let probability = finite(screening?.pAny);
        const probs = predictions[key];
        if (probability === null && Array.isArray(probs) && probs.length === 3) {
          const parts = [probabilityOf(probs[0]), probabilityOf(probs[2])];
          probability =
            parts[0] === null || parts[1] === null ? null : Math.min(1.0, parts[0] + parts[1]);
        }
        const positive = positiveLabels.includes(label);
        out.push({
          ...base,
          positive,
          text: positive ? ((rule.text as Record<string, Bilingual>)[label] ?? null) : null,
          probability,
          called: label,
          calibrated: true,
        });
      }
    }
  } else if (family === MODEL_ECHOALIGN) {
    const heads = echoAlignHeads(res);
    const stored = isRecord(res.predictions) ? res.predictions : {};
    const all = stored.allHeads;
    const source = isRecord(all) && Object.keys(all).length ? all : stored.keyHeads;
    // Every release stores allHeads. The few key heads alone say nothing of the others.
    if (Object.keys(res).length > 0 && (!isRecord(all) || !Object.keys(all).length)) {
      unreadable.push('allHeads');
    }
    for (const rule of rules) {
      const head = heads[rule.key as string];
      if (!head) {
        if (isRecord(source) && (rule.key as string) in source) unreadable.push(rule.key as string);
        continue;
      }
      const kind = rule.kind as string;
      const base = {
        key: rule.key as string,
        kind,
        concept: rule.concept as string,
        structure: rule.structure as string,
      };
      if (
        kind === 'classification' &&
        head.type === 'classification' &&
        typeof head.called === 'boolean'
      ) {
        const positive = head.called === true;
        out.push({
          ...base,
          positive,
          text: positive ? (rule.text as Bilingual) : null,
          probability: finite(head.probability),
          threshold: finite(head.threshold),
        });
      } else if (kind === 'ordinal' && head.type === 'ordinal') {
        const grade = String(head.grade ?? '');
        const probs = isRecord(head.probabilities) ? head.probabilities : {};
        const positiveMap = rule.positive as Record<string, Bilingual>;
        const positive = Object.prototype.hasOwnProperty.call(positiveMap, grade);
        if (!positive && !ECHOALIGN_NEGATIVE_GRADES[base.key]?.includes(grade)) {
          unreadable.push(base.key);
          continue;
        }
        const graded = head.probabilities ?? null;
        if (graded !== null && !(isRecord(graded) && grade in graded)) {
          unreadable.push(base.key);
        }
        // The grade comes from the expected grade, so its own probability can be low beside a worse
        // one: the percentage is of several grades, and the line names them. No percentage without
        // both (thresholds before 2026-12-22.1 have none).
        const percentages = rule.percentages as Record<string, GradeSum | null> | undefined;
        const percentage: GradeSum = (positive && percentages?.[grade]) || {};
        const parts = (percentage.sumOf ?? []).map(g => finite(probs[g]));
        const probability = parts.length
          ? // Four rounded decimals can add up to a little more than 1.
            parts.reduce((sum, p) => (sum === null || p === null ? null : Math.min(1, sum + p)), 0)
          : null;
        out.push({
          ...base,
          positive,
          text: positive ? positiveMap[grade] : null,
          probability,
          probabilityOf: percentage,
          called: grade,
        });
      } else if (kind === 'regression' && head.type === 'regression') {
        const value = finite(head.value);
        if (value === null) {
          unreadable.push(base.key);
          continue;
        }
        const measuredRule = ruleById(cfg, rule.rule as string);
        const digits = (rule.digits as number) ?? 1;
        const level = gradeValue(measuredRule, value, sex, digits);
        out.push({
          ...base,
          positive: level > 0,
          text: level ? (measuredRule.labels as Bilingual[])[level - 1] : null,
          value,
          unit: (rule.unit as string) ?? '',
          digits,
          band: (rule.band as number) ?? null,
        });
      } else {
        unreadable.push(base.key);
      }
    }
  }
  return out;
}

function prettyClass(value: string): string {
  return value.split('|').join(' / ').split('_').join(' ');
}

export interface AiRow {
  key: string;
  section: string;
  label: Bilingual;
  display: string;
  value?: number;
  unit?: string;
  band?: number | null;
  probability?: number | null;
  threshold?: number | null;
  flagged?: boolean;
  /** What the row says beside its value (PanEcho 1.3.3 / EchoAlign 0.1.13). */
  detail?: Bilingual;
  displayFr?: string;
}

/** Display rows of every AI output, with their section (AS screening rows excluded). */
export function aiRows(
  model: string,
  result: unknown,
  cfg: EchoReportConfig = ECHO_REPORT_CONFIG
): AiRow[] {
  const family = modelFamily(model) ?? model;
  const res = isRecord(result) ? result : {};
  const rows: AiRow[] = [];
  if (family === MODEL_PANECHO) {
    const { predictions, diagnoses } = panEchoParts(res);
    for (const spec of cfg.aiDisplay.PanEcho as Rec[]) {
      const key = spec.key as string;
      if (!(key in predictions) && !(key in diagnoses)) continue;
      const row: AiRow = {
        key,
        section: spec.section as string,
        label: { en: spec.en as string, fr: spec.fr as string },
        display: '',
      };
      const number = typeof predictions[key] === 'number' ? finite(predictions[key]) : null;
      if (number !== null && spec.unit !== undefined && spec.unit !== null) {
        row.value = number;
        row.unit = (spec.unit as string) ?? '';
        row.band = (spec.band as number) ?? null;
        row.display = formatValue(number, spec.unit as string, 1);
      } else {
        row.display = prettyClass(diagnoses[key] ?? '') || '—';
      }
      rows.push(row);
    }
  } else if (family === MODEL_ECHOALIGN) {
    const heads = echoAlignHeads(res);
    for (const spec of cfg.aiDisplay.EchoAlign as Rec[]) {
      const head = heads[spec.key as string];
      if (!head) continue;
      const row: AiRow = {
        key: spec.key as string,
        section: spec.section as string,
        label: { en: spec.en as string, fr: spec.fr as string },
        display: '',
      };
      if (head.type === 'regression' && finite(head.value) !== null) {
        const number = Number(head.value);
        const unit = (spec.unit as string) ?? (head.unit as string) ?? '';
        row.value = number;
        row.unit = unit;
        row.band = (spec.band as number) ?? null;
        row.display = formatValue(number, unit, 1);
      } else if (head.type === 'ordinal') {
        row.display = prettyClass(String(head.grade || '—'));
      } else if (head.type === 'classification') {
        const called = head.called ? 'called' : 'not called';
        row.display = typeof head.called === 'boolean' ? called : '—';
        row.probability = finite(head.probability);
        row.threshold = finite(head.threshold);
      } else {
        continue;
      }
      rows.push(row);
    }
  }
  return rows;
}

export interface AsScreening {
  pSevere: number | null;
  pAny: number | null;
  vmax: number | null;
  vmaxUncorrected: number | null;
  vmaxBand: number | null;
  calibratedLabel: string | null;
  note?: Bilingual | null;
  grade?: string | null;
  pModerateOrSevere?: number | null;
  /** Absent when an earlier result does not say it. */
  moderateOrSevereCalled?: boolean;
  threshold?: number | null;
  /** What the peak velocity is, when it is not to be read as a measurement. */
  vmaxDetail?: Bilingual;
  /** An abnormal score that has no line in the conclusion. */
  flagged?: boolean;
}

/** AI aortic stenosis screening for the aortic valve subsection. */
export function asScreening(
  model: string,
  result: unknown,
  cfg: EchoReportConfig = ECHO_REPORT_CONFIG
): AsScreening | null {
  const family = modelFamily(model) ?? model;
  const res = isRecord(result) ? result : {};
  const band = (cfg.asScreening?.vmaxBand?.[family] as number) ?? null;
  if (family === MODEL_PANECHO) {
    const { predictions, diagnoses, screening } = panEchoParts(res);
    const probs = predictions['Aortic valve stenosis'];
    let pSevere: number | null = null;
    let pAny: number | null = null;
    if (Array.isArray(probs) && probs.length === 3) {
      pSevere = probabilityOf(probs[2]);
      const pMild = probabilityOf(probs[0]);
      pAny = pSevere === null || pMild === null ? null : Math.min(1.0, pMild + pSevere);
    }
    const vmax = finite(predictions['Aortic valve peak velocity']);
    const uncorrected = finite(predictions['Aortic valve peak velocity (uncorrected)']);
    const calibrated = calibratedAsLabel(diagnoses, screening, [
      'Significant AS likely, severe possible',
      'Significant AS likely',
    ]);
    if (pSevere === null && vmax === null && calibrated === null) {
      return null;
    }
    const note = screening && isRecord(screening.note) ? (screening.note as Bilingual) : null;
    return {
      pSevere,
      pAny,
      vmax,
      vmaxUncorrected: uncorrected,
      vmaxBand: band,
      calibratedLabel: calibrated,
      note,
    };
  }
  if (family === MODEL_ECHOALIGN) {
    const heads = echoAlignHeads(res);
    const grade = heads.aortic_stenosis_grade;
    const classifier = heads.aortic_stenosis_classification;
    const vmax = heads.transaortic_peak_velocity;
    let pSevere: number | null = null;
    let pAny: number | null = null;
    if (grade && isRecord(grade.probabilities)) {
      pSevere = finite(grade.probabilities.severe);
      const normal = finite(grade.probabilities.normal);
      pAny = normal === null ? null : Math.max(0.0, Math.min(1.0, 1.0 - normal));
    }
    const out: AsScreening = {
      pSevere,
      pAny,
      grade: typeof grade?.grade === 'string' && grade.grade ? grade.grade : null,
      vmax: vmax ? finite(vmax.value) : null,
      vmaxUncorrected: null,
      vmaxBand: band,
      calibratedLabel: null,
    };
    if (classifier) {
      out.pModerateOrSevere = finite(classifier.probability);
      if (typeof classifier.called === 'boolean') {
        out.moderateOrSevereCalled = classifier.called;
      }
      out.threshold = finite(classifier.threshold);
    }
    // An earlier result can have the grade alone.
    if (out.pSevere === null && out.pAny === null && out.vmax === null && !out.grade) {
      return null;
    }
    return out;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------------------------

/** Between a source and its value. Earlier French texts have no space before the colon. */
const colonOf = (cfg: EchoReportConfig, lang: Lang): string => cfg.valueColon?.[lang] ?? ': ';

function aiText(finding: Omit<AiFinding, 'positive'>, cfg: EchoReportConfig, lang: Lang): string {
  const strings = cfg.strings;
  const label = (finding.text as Bilingual)[lang];
  const ai = strings.aiEstimate[lang];
  if (finding.kind === 'regression') {
    let value = formatValue(finding.value as number, finding.unit, finding.digits ?? 1, lang);
    const band = finding.band;
    if (band !== null && band !== undefined) {
      value += ` ± ${formatNumber(band, band < 10 ? 1 : 0, lang)}`;
    }
    return `${label} (${ai}${colonOf(cfg, lang)}${value})`;
  }
  const pct = formatPercent(finding.probability);
  if (finding.calibrated) {
    const parts = [ai];
    if (pct) {
      parts.push((lang === 'en' ? 'P(any AS) ' : 'P(toute SA) ') + pct);
    }
    parts.push(lang === 'en' ? 'MHI-calibrated' : 'calibré ICM');
    return `${label} (${parts.join(', ')})`;
  }
  const parts = [ai];
  const named = finding.probabilityOf;
  if (pct && finding.also) {
    const [colon, stop] = lang === 'en' ? [':', ';'] : [' :', ' ;'];
    const { also } = finding;
    parts.push(`${pct}${stop} ${also[lang]}${colon} ${formatPercent(also.probability)}`);
  } else if (pct && !named) {
    parts.push(pct);
  } else if (pct && named?.[lang]) {
    // Never a sum that does not say what it is of.
    parts.push(`P(${named[lang]}) ${pct}`);
  }
  if (finding.threshold !== null && finding.threshold !== undefined) {
    parts.push(`${strings.threshold[lang]} ${formatPercent(finding.threshold)}`);
  }
  return `${label} (${parts.join(', ')})`;
}

/** An AI result that is highlighted in its row and has no line of its own (`aiHighlights`). */
export type HighlightFinding = Omit<AiFinding, 'positive'> & {
  /** The measured rule that, when positive, takes away its discordance note. */
  noNoteWith?: string;
};

export interface ConclusionItem {
  structure: string;
  concept: string;
  source: 'measured' | 'ai';
  text: Bilingual;
  level?: number;
  discordant?: boolean;
  ref?: string | null;
  probability?: number | null;
  /** Only on a mild line that names the worse class too (PanEcho 1.3.3). */
  moderateOrSevereProbability?: number;
  structureLabel: Bilingual;
  line: Bilingual;
}

/** The concept of the last item of a conclusion that does not name every highlighted row: a note, no finding. */
export const NOT_LISTED = 'abnormalNotRetained';

export interface SectionNote {
  structure: string;
  section: string;
  concept: string;
  text: Bilingual;
}

export function buildConclusion(
  measured: MeasuredFinding[],
  ai: AiFinding[],
  cfg: EchoReportConfig = ECHO_REPORT_CONFIG,
  highlights: HighlightFinding[] = []
): { items: ConclusionItem[]; notes: SectionNote[] } {
  const structures: Record<string, Rec> = {};
  const order: Record<string, number> = {};
  (cfg.structures as Rec[]).forEach((s, i) => {
    structures[s.id as string] = s;
    order[s.id as string] = i;
  });
  const byConceptMeasured: Record<string, MeasuredFinding[]> = {};
  for (const f of measured) (byConceptMeasured[f.concept] ??= []).push(f);
  const byConceptAi: Record<string, AiFinding[]> = {};
  for (const f of ai) (byConceptAi[f.concept] ??= []).push(f);
  const strings = cfg.strings;
  const positiveRules = measured.filter(f => f.positive).map(f => f.ruleId);
  const seen: string[] = [];
  for (const f of [...measured, ...ai]) {
    if (!seen.includes(f.concept)) seen.push(f.concept);
  }
  const items: Omit<ConclusionItem, 'structureLabel' | 'line'>[] = [];
  const notes: SectionNote[] = [];
  for (const concept of seen) {
    const m = byConceptMeasured[concept] ?? [];
    const a = byConceptAi[concept] ?? [];
    const aiPositive = a.find(f => f.positive) ?? null;
    const marked = highlights.filter(f => f.concept === concept);
    const isAiSilent = aiPositive === null && !marked.length;
    const mPositive = m.filter(f => f.positive);
    if (mPositive.length) {
      const top = mPositive.reduce((best, f) => (f.level > best.level ? f : best), mPositive[0]);
      const text = {} as Bilingual;
      for (const lang of ['en', 'fr'] as Lang[]) {
        const values = mPositive
          .map(f => f.values[lang])
          .filter(Boolean)
          .join('; ');
        let body = (top.label as Bilingual)[lang];
        if (values) body += ` (${strings.measured[lang]}${colonOf(cfg, lang)}${values})`;
        if (a.length && isAiSilent) body += ` (${strings.discordantAiNegative[lang]})`;
        text[lang] = body;
      }
      items.push({
        structure: top.structure,
        concept,
        source: 'measured',
        text,
        level: top.level,
        discordant: !!(a.length && isAiSilent),
        ref: top.ref ?? null,
      });
    } else if (m.length && !isAiSilent) {
      // By structure: a note is in the section of the rows it speaks of.
      const noted: Record<string, Omit<AiFinding, 'positive'>[]> = {};
      for (const finding of [
        ...(aiPositive ? [aiPositive] : []),
        ...marked.filter(f => !f.noNoteWith || !positiveRules.includes(f.noNoteWith)),
      ]) {
        (noted[finding.structure] ??= []).push(finding);
      }
      for (const [structure, found] of Object.entries(noted)) {
        const text = {} as Bilingual;
        for (const lang of ['en', 'fr'] as Lang[]) {
          const values = m
            .map(f => f.values[lang])
            .filter(Boolean)
            .join('; ');
          const said = found.map(f => aiText(f, cfg, lang)).join(lang === 'en' ? '; ' : ' ; ');
          text[lang] = (strings.discordantMeasuredNormal[lang] as string)
            .replace('{ai}', () => said)
            .replace('{measured}', () => values);
        }
        notes.push({ structure, section: structures[structure].section as string, concept, text });
      }
    } else if (!m.length && aiPositive) {
      items.push({
        structure: aiPositive.structure,
        concept,
        source: 'ai',
        text: { en: aiText(aiPositive, cfg, 'en'), fr: aiText(aiPositive, cfg, 'fr') },
        probability: aiPositive.probability ?? null,
        ...(aiPositive.also ? { moderateOrSevereProbability: aiPositive.also.probability } : {}),
      });
    }
  }
  // Stable sort, like Python's sorted().
  const sorted = items
    .map((item, index) => ({ item, index }))
    .sort((x, y) => {
      const ox = order[x.item.structure] ?? 99;
      const oy = order[y.item.structure] ?? 99;
      if (ox !== oy) return ox - oy;
      const sx = x.item.source === 'measured' ? 0 : 1;
      const sy = y.item.source === 'measured' ? 0 : 1;
      if (sx !== sy) return sx - sy;
      return x.index - y.index;
    })
    .map(({ item }) => {
      const s = (structures[item.structure] ?? {
        en: item.structure,
        fr: item.structure,
      }) as Bilingual;
      return {
        ...item,
        structureLabel: { en: s.en, fr: s.fr },
        line: { en: `${s.en} — ${item.text.en}`, fr: `${s.fr} — ${item.text.fr}` },
      } as ConclusionItem;
    });
  return { items: sorted, notes };
}

export interface MeasuredRow {
  label: string;
  labelFr?: string;
  site?: unknown;
  measurement?: unknown;
  value: number;
  unit: string;
  display: string;
  derived?: boolean;
}

/** What a measured row stores of its measurement since thresholds 2026-12-25.11. */
export const ROW_SOURCE = [
  'code',
  'method',
  'flowDirection',
  'cardiacPhase',
  'mode',
  'view',
  'summaryKeys',
];

/** The section of a graded value that has no Finding Site, or null. */
function sectionWithoutSite(entry: Rec, cfg: EchoReportConfig): string | null {
  const homes = cfg.srRouting.withoutSite as Record<string, string>;
  const key = Object.keys(homes).find(
    name =>
      name !== 'comment' &&
      (((entry.summaryKeys as string[]) ?? []).includes(name) ||
        (cfg.metrics[name] &&
          !cfg.metrics[name].summary &&
          metricFromMeasurements(cfg.metrics[name], [entry])))
  );
  return key ? homes[key] : null;
}

/** `hasSource`: the rows of the current reports, which say where they come from. */
export function measuredRows(
  measured: unknown,
  cfg: EchoReportConfig,
  hasSource = false
): Record<string, MeasuredRow[]> {
  const rows: Record<string, MeasuredRow[]> = {};
  if (!isRecord(measured)) {
    return rows;
  }
  const entries = Array.isArray(measured.measurements) ? measured.measurements : [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const section =
      routeSrMeasurement(entry, cfg) ?? (hasSource ? sectionWithoutSite(entry, cfg) : null);
    const value = finite(entry.value);
    if (section === null || value === null) continue;
    const unit = unitDisplay(entry.unit);
    (rows[section] ??= []).push({
      label: measurementLabel(entry),
      site: entry.site,
      measurement: entry.measurement,
      value,
      unit,
      display: formatValue(value, unit, digitsFor(unit)),
      ...(hasSource
        ? Object.fromEntries(
            ROW_SOURCE.filter(key =>
              Array.isArray(entry[key]) ? (entry[key] as unknown[]).length : entry[key]
            ).map(key => [key, entry[key]])
          )
        : {}),
    });
  }
  const area = entries
    .filter(isRecord)
    .find(entry => metricFromMeasurements(cfg.metrics.bsa, [entry]));
  const metrics = measuredMetrics(measured, cfg);
  for (const [metric, section] of [
    ['lavi', 'atria'],
    ['lvedvi', 'lv'],
  ] as const) {
    const item = metrics[metric];
    if (item && item.derived) {
      (rows[section] ??= []).push({
        label: `${item.label.en} (computed from the SR volume and BSA)`,
        labelFr: `${item.label.fr} (calculé à partir du volume et de la SC du SR)`,
        value: item.value,
        unit: item.unit,
        derived: true,
        display: formatValue(item.value, item.unit, item.digits),
        ...(hasSource && area
          ? { bodySurfaceArea: { value: area.value, unit: area.unit ?? null } }
          : {}),
      });
    }
  }
  return rows;
}

export interface ReportSection {
  id: string;
  title: Bilingual;
  group: string | null;
  measured: MeasuredRow[];
  ai: AiRow[];
  notes: Bilingual[];
  measuredGrade?: {
    en: string | null;
    fr: string | null;
    grade: string | null;
    discordant: boolean;
    basis: unknown;
    avaNote: unknown;
  };
  asScreening?: AsScreening;
}

export interface EchoStructuredReport {
  schema: string;
  thresholdsVersion: string;
  model: string | null;
  sex: 'male' | 'female' | null;
  sexUnknown: boolean;
  hasMeasured: boolean;
  sections: ReportSection[];
  conclusion: ConclusionItem[];
  noAbnormality: boolean;
  /** The sentence of a conclusion without a finding; null beside a finding. */
  noAbnormalityText: Bilingual | null;
  conclusionSources: ConclusionSources;
  aiSkipped: AiSkip | null;
  /** Set when the model stored a result whose report it could not build (see storedReport.ts). */
  notAssessed?: NotAssessed;
  /** Set when a part of the result is damaged: an AI output, or the stored report. */
  unreadable?: { ai: boolean; stored: boolean };
  /** What is missing from the report. */
  incompleteText?: Bilingual;
  /** Set when the sex is unknown and decides whether these measured values are normal. */
  sexNeeded?: SexNeededValue[];
  /** Whose cut-offs the model used, when they may not be those of this patient. */
  sexCutOffs?: Bilingual;
  /** The line of values that the male cut-offs call normal and that are abnormal for this patient, a woman. */
  sexFinding?: Bilingual;
}

// Why a conclusion does not say that nothing was found. The drawer takes them from StudyList.json.
export const CONCLUSION_NOTICES = {
  aiUnreadable: {
    en: 'Some AI results could not be read: this conclusion may be incomplete.',
    fr: "Certains résultats de l'IA n'ont pas pu être lus : cette conclusion peut être incomplète.",
  },
  storedUnreadable: {
    en: 'Some stored findings could not be read: this conclusion may be incomplete.',
    fr: "Certains résultats enregistrés n'ont pas pu être lus : cette conclusion peut être incomplète.",
  },
  sexNeeded: {
    en: 'Sex not available: sex-specific limits not applied ({{values}}).',
    fr: 'Sexe non disponible : limites selon le sexe non appliquées ({{values}}).',
  },
};

/** What the conclusion rests on: a measured value compared with a cut-off, an AI rule evaluated. */
export interface ConclusionSources {
  measured: boolean;
  ai: boolean;
}

export interface NotAssessed {
  text: Bilingual;
  /** AI findings the model listed and the viewer did not build itself. */
  aiFlagged: Bilingual[];
  /** False when some AI results could not be read. */
  complete: boolean;
}

export interface AiSkip {
  code: string;
  reason: Bilingual;
}

const UNKNOWN_SKIP: Bilingual = {
  en: 'for a reason that the viewer does not know',
  fr: 'pour une raison que le visualiseur ne connaît pas',
};

/** The skip code and reason when the AI model did not run on the study (EchoAlign skip results). */
export function aiSkip(result: unknown, cfg: EchoReportConfig = ECHO_REPORT_CONFIG): AiSkip | null {
  if (!isRecord(result)) {
    return null;
  }
  const preds = isRecord(result.predictions) ? result.predictions : {};
  // EchoAlign says it in `predictions`, PanEcho in `viewSelection`.
  const selected = isRecord(result.viewSelection) ? result.viewSelection.skipReason : null;
  const viewCode = typeof selected === 'string' ? selected.trim() : null;
  const code = preds.skipReason || result.skipReason || viewCode;
  if (!code) {
    return null;
  }
  const reasons = (cfg.strings.skipReasons ?? {}) as Record<string, Bilingual>;
  // A code that the viewer does not know is not repeated: it is text of the result.
  const reason = Object.prototype.hasOwnProperty.call(reasons, String(code))
    ? reasons[String(code)]
    : UNKNOWN_SKIP;
  return { code: String(code), reason: { en: reason.en, fr: reason.fr } };
}

const fill = (text: Bilingual, name: string, value: Bilingual): Bilingual => ({
  en: text.en.replace(name, value.en),
  fr: text.fr.replace(name, value.fr),
});

/** What the report says of measured values that are there and cannot be read, or null. */
export function measuredNotRead(
  measured: unknown,
  hasMeasured: boolean,
  cfg: EchoReportConfig
): Bilingual | null {
  const record = isRecord(measured) ? measured : null;
  const isDamaged =
    isEchoSrDamaged(measured) || record?.damaged === true || record?.notRead === true;
  // Set by the reader of the drawer: the values that no patient can have.
  const impossible = (record?.impossibleText ?? null) as Bilingual | null;
  const missing = isDamaged
    ? (cfg.strings[hasMeasured ? 'measuredPartlyNotRead' : 'measuredNotRead'] as Bilingual)
    : null;
  return missing && impossible
    ? { en: `${missing.en}; ${impossible.en}`, fr: `${missing.fr} ; ${impossible.fr}` }
    : (missing ?? impossible);
}

/** The sentence of a conclusion without a finding. It never names a source that did not contribute. */
export function noAbnormalityText(
  skip: AiSkip | null,
  sources: ConclusionSources,
  hasMeasured: boolean,
  cfg: EchoReportConfig
): Bilingual {
  const strings = cfg.strings as Record<string, Bilingual>;
  if (!skip) {
    if (sources.measured) {
      return strings[sources.ai ? 'noAbnormality' : 'noAbnormalityMeasuredOnly'];
    }
    return strings[sources.ai ? 'noAbnormalityAiOnly' : 'notAssessed'];
  }
  const withoutGrade = hasMeasured ? 'aiNotRunNotGraded' : 'aiNotRun';
  const text = strings[sources.measured ? 'aiNotRunMeasured' : withoutGrade];
  return {
    en: text.en.replace('{reason}', skip.reason.en),
    fr: text.fr.replace('{reason}', skip.reason.fr),
  };
}

/**
 * The sentence of a conclusion without a finding, or null when a part of the result that could
 * change it was not read: the notices then say what is missing. `notRead` names measured values that
 * were not read.
 */
export function silentConclusion(
  skip: AiSkip | null,
  sources: ConclusionSources,
  hasMeasured: boolean,
  doubtful: boolean,
  cfg: EchoReportConfig,
  notRead: Bilingual | null = null
): Bilingual | null {
  if (notRead && skip) {
    const text = fill(cfg.strings.aiNotRunMeasuredNotRead, '{reason}', skip.reason);
    return fill(text, '{missing}', notRead);
  }
  if (notRead && (sources.measured || sources.ai)) {
    return fill(cfg.strings.notAssessedReason, '{reason}', notRead);
  }
  return doubtful && (sources.measured || sources.ai)
    ? null
    : noAbnormalityText(skip, sources, hasMeasured, cfg);
}

/** The structured report for one echo AI result and the study's measured SR values. */
export function buildReport(
  model: string | null,
  result: unknown,
  measured: unknown = null,
  sex: unknown = null,
  cfg: EchoReportConfig = ECHO_REPORT_CONFIG
): EchoStructuredReport {
  const sexNorm = normalizeSex(sex);
  const family = modelFamily(model) ?? model ?? '';
  const res = isRecord(result) ? result : {};
  const skip = aiSkip(res, cfg);
  const { findings: mFindings, sexNeeded } = readMeasured(measured, sexNorm, cfg);
  const lost: string[] = [];
  const aFindings = family ? aiFindings(family, res, sexNorm, cfg, lost) : [];
  // A model that did not run has no output to lose.
  const aiUnreadable = !skip && lost.length > 0;
  const { items: conclusion, notes } = buildConclusion(mFindings, aFindings, cfg);
  const mRows = measuredRows(measured, cfg);
  const aRows = family ? aiRows(family, res, cfg) : [];
  const positiveAi = new Set(aFindings.filter(f => f.positive).map(f => f.key));
  const screening = family ? asScreening(family, res, cfg) : null;
  const grading = isRecord(measured) ? measured.asGrading : null;
  const sections: ReportSection[] = [];
  for (const section of cfg.sections as Rec[]) {
    const sid = section.id as string;
    const entry: ReportSection = {
      id: sid,
      title: { en: section.en as string, fr: section.fr as string },
      group: (section.group as string) ?? null,
      measured: mRows[sid] ?? [],
      ai: aRows
        .filter(row => row.section === sid)
        .map(row => ({ ...row, flagged: positiveAi.has(row.key) })),
      notes: notes.filter(n => n.section === sid).map(n => n.text),
    };
    if (sid === 'av') {
      if (isRecord(grading) && grading.label) {
        entry.measuredGrade = {
          en: (grading.label as string) ?? null,
          fr: ((grading.labelFr as string) || (grading.label as string)) ?? null,
          grade: (grading.grade as string) ?? null,
          discordant: !!grading.discordant,
          basis: grading.basis ?? null,
          avaNote: grading.avaNote ?? null,
        };
      }
      if (screening) {
        entry.asScreening = screening;
      }
    }
    if (
      entry.measured.length ||
      entry.ai.length ||
      entry.notes.length ||
      entry.measuredGrade ||
      entry.asScreening
    ) {
      sections.push(entry);
    }
  }
  const conclusionSources = { measured: mFindings.length > 0, ai: !skip && aFindings.length > 0 };
  // A measured value is shown or graded; an SR without a usable value is no measurement.
  const hasMeasured =
    mFindings.length > 0 ||
    Object.keys(mRows).length > 0 ||
    sections.some(section => section.measuredGrade);
  const notRead = measuredNotRead(measured, hasMeasured, cfg);
  const doubtful = aiUnreadable || sexNeeded.length > 0 || !!notRead;
  return {
    schema: ECHO_REPORT_SCHEMA,
    thresholdsVersion: cfg.version,
    model: family || null,
    sex: sexNorm,
    sexUnknown: sexNorm === null,
    hasMeasured,
    sections,
    conclusion,
    // A model that skipped the study assessed nothing: its silence is not a normal finding.
    noAbnormality:
      !conclusion.length &&
      !skip &&
      !doubtful &&
      (conclusionSources.measured || conclusionSources.ai),
    noAbnormalityText: conclusion.length
      ? null
      : silentConclusion(skip, conclusionSources, hasMeasured, doubtful, cfg, notRead),
    conclusionSources,
    aiSkipped: skip,
    ...(notRead ? { incompleteText: fill(cfg.strings.incomplete, '{reason}', notRead) } : {}),
    ...(aiUnreadable ? { unreadable: { ai: true, stored: false } } : {}),
    ...(sexNeeded.length ? { sexNeeded } : {}),
  };
}

/** The values of `sexNeeded`, as one text. */
export const sexNeededText = (values: SexNeededValue[], lang: Lang): string =>
  values.map(value => value.values[lang]).join('; ');

/** Whose cut-offs a stored report was graded with (`used`), beside the sex of the patient if it is known. */
export function sexCutOffsText(
  used: Sex,
  patient: Sex | null,
  values: SexNeededValue[]
): Bilingual {
  const isMale = used === 'male';
  const of = (lang: Lang) => sexNeededText(values, lang);
  const [isPlural, hasValues] = [values.length > 1, values.length > 0];
  const en = `${isMale ? 'Male' : 'Female'} cut-offs used`;
  const fr = `Seuils ${isMale ? 'masculins' : 'féminins'} utilisés`;
  const saidFr = `${of('fr')} ${isPlural ? 'seraient classés' : 'serait classé'} autrement.`;
  if (!patient) {
    return {
      en: `${en}: for a ${isMale ? 'woman' : 'man'}, ${of('en')} would be graded otherwise.`,
      fr: `${fr} : pour ${isMale ? 'une femme' : 'un homme'}, ${saidFr}`,
    };
  }
  return {
    en:
      `${en}, but this patient is a ${isMale ? 'woman' : 'man'}: ` +
      `${hasValues ? of('en') : 'no value'} would be graded otherwise.`,
    fr:
      `${fr}, mais ${isMale ? 'cette patiente est une femme' : 'ce patient est un homme'} : ` +
      (hasValues ? saidFr : 'aucune valeur ne serait classée autrement.'),
  };
}

/** The conclusion line of values that are normal with the male cut-offs of the model, and abnormal for this woman. */
export function sexFindingText(values: SexNeededValue[]): Bilingual {
  const [are, exceed] = values.length > 1 ? ['are', 'dépassent'] : ['is', 'dépasse'];
  return {
    en:
      'Male cut-offs were used but this patient is a woman: ' +
      `${sexNeededText(values, 'en')} ${are} above the female cut-off — not listed in the report`,
    fr:
      'Seuils masculins utilisés alors que cette patiente est une femme : ' +
      `${sexNeededText(values, 'fr')} ${exceed} le seuil féminin — non repris dans le rapport`,
  };
}

/** The "Incomplete report" line, unless the sentence without a finding gives the same reason. */
export function incompleteLine(report: EchoStructuredReport): Bilingual | null {
  const { incompleteText: text, noAbnormalityText: silent } = report;
  const isSaid = (lang: Lang): boolean => {
    const reason = text?.[lang].slice(text[lang].indexOf(':') + 1).trim();
    return !!reason && !!silent?.[lang].includes(reason);
  };
  return text && !(isSaid('en') && isSaid('fr')) ? text : null;
}

export function conclusionLines(report: EchoStructuredReport, lang: Lang = 'en'): string[] {
  const { notAssessed, noAbnormalityText: silent, unreadable, sexNeeded } = report;
  const incomplete = incompleteLine(report);
  return [
    ...(notAssessed ? [notAssessed.text[lang]] : []),
    ...(silent ? [silent[lang]] : []),
    ...(report.sexFinding ? [report.sexFinding[lang]] : []),
    ...report.conclusion.map(item => item.line[lang]),
    ...(notAssessed?.aiFlagged.map(line => line[lang]) ?? []),
    ...(incomplete ? [incomplete[lang]] : []),
    ...(unreadable?.ai || notAssessed?.complete === false
      ? [CONCLUSION_NOTICES.aiUnreadable[lang]]
      : []),
    ...(unreadable?.stored ? [CONCLUSION_NOTICES.storedUnreadable[lang]] : []),
    ...(sexNeeded?.length
      ? [CONCLUSION_NOTICES.sexNeeded[lang].replace('{{values}}', sexNeededText(sexNeeded, lang))]
      : []),
    ...(report.sexCutOffs ? [report.sexCutOffs[lang]] : []),
  ];
}

export function languageOf(language: string | null | undefined): Lang {
  return (language ?? '').toLowerCase().startsWith('fr') ? 'fr' : 'en';
}
