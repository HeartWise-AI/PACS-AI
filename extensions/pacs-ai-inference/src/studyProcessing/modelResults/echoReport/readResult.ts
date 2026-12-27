// Reads the outputs of PanEcho and EchoAlign, and the measured values of the study, the way `read_inputs` in
// echo_report.py does: each fact comes from its most primary number (the probabilities of an output, the measurements of
// the SR), and every other field that says the same must agree with it. What does not agree, or cannot be true, is left
// out and named: no sentence of a normal exam may then be said.
//
// The results of the current versions are read in full (`isWhole`): every output has to be there. The earlier ones are
// checked for what they have.
import {
  MODEL_ECHOALIGN,
  MODEL_PANECHO,
  aiSkip,
  digitsFor,
  metricFromMeasurements,
  roundPy,
  routeSrMeasurement,
  toFixedPy,
  unitDisplay,
  type AiSkip,
  type Bilingual,
  type EchoReportConfig,
  type Lang,
  type MeasuredRow,
} from './echoReport';

type Rec = Record<string, unknown>;
export type Family = 'PanEcho' | 'EchoAlign';

export interface ImpossibleValue {
  source: 'measured' | 'ai';
  quantity: string | null;
  name: Bilingual;
  value: number;
  unit: string;
  code?: string;
  site?: string;
  flowDirection?: string;
}

/** With the name, the value and the unit, all that `verdictOf` reads. */
const VALUE_SOURCE = ['code', 'site', 'flowDirection'] as const;

const isRecord = (value: unknown): value is Rec =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const isText = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const isAbsent = (value: unknown): value is null | undefined =>
  value === null || value === undefined;
const isChance = (value: unknown): value is number => isNumber(value) && value >= 0 && value <= 1;
const has = (value: Rec, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

/** Equal at every depth. The numbers of a report are calculated again: their last bits do not count. */
export function isSame(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') {
    return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a));
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => isSame(item, b[index]))
    );
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every(key => has(b, key) && isSame(a[key], b[key]))
    );
  }
  return a === b;
}

/**
 * Whether a line is one of a report ("Left ventricle — ..."), without a word of a normal exam. The findings of the
 * thresholds files have no such word.
 */
export function isFindingLine(line: Bilingual, cfg: EchoReportConfig): boolean {
  return (
    !reassures(line, cfg) &&
    (['en', 'fr'] as const).every(
      lang =>
        (cfg.structures as Bilingual[]).some(name => line[lang].startsWith(`${name[lang]} — `)) &&
        !/\bnormal/i.test(line[lang])
    )
  );
}

/** Whether a text, or a text in an object, says in any wording that there is no abnormality. */
export function reassures(value: unknown, cfg: EchoReportConfig): boolean {
  if (typeof value === 'string') {
    const text = value.toLowerCase().replace(/’/g, "'").split(/\s+/).join(' ');
    return (cfg.strings.reassuring as string[]).some(words => text.includes(words));
  }
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.values(value).some(item => reassures(item, cfg))
  );
}

// ---------------------------------------------------------------------------------------------
// Values that cannot be true
// ---------------------------------------------------------------------------------------------

function isPossible(quantity: string, value: number, cfg: EchoReportConfig): boolean {
  const { min, max, abs } = cfg.plausibleRanges.quantities[quantity];
  const size = abs ? Math.abs(value) : value;
  return min <= size && size <= max;
}

/** `entry`: of a measurement without a range of its own, whose code, site and flow the report gives too. */
export function impossibleValue(
  source: 'measured' | 'ai',
  quantity: string | null,
  value: number,
  unit: unknown,
  cfg: EchoReportConfig,
  name = '',
  entry: Rec = {}
): ImpossibleValue {
  const known = (quantity && cfg.plausibleRanges.quantities[quantity]) || { en: name, fr: name };
  return {
    source,
    quantity,
    name: { en: known.en, fr: known.fr },
    value,
    unit: unitDisplay(unit),
    ...Object.fromEntries(VALUE_SOURCE.filter(key => entry[key]).map(key => [key, entry[key]])),
  };
}

/** A number with four significant digits, as `:.4g` in Python: a tie goes to the even digit, not away from zero. */
export function fourDigits(value: number): string {
  let rounded = value.toExponential(3);
  const [exact, exponent] = value.toExponential(30).split('e');
  const tie = /^(-?\d\.\d\d[02468])50*$/.exec(exact);
  if (tie) {
    rounded = `${tie[1]}e${exponent}`;
  }
  const [digits, power] = rounded.split('e');
  const at = Number(power);
  if (value !== 0 && (at < -4 || at >= 4)) {
    return `${digits.replace(/\.?0+$/, '')}e${power[0]}${power.slice(1).padStart(2, '0')}`;
  }
  const text = Number(rounded).toPrecision(4);
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
}

/** "impossible value left out: ..." or "... not verified: ...": the first three by name, and how many more. */
export function namedValues(
  words: 'impossible' | 'uncertain',
  values: ImpossibleValue[],
  cfg: EchoReportConfig
): Bilingual {
  // Up to 2026-12-25.12 the French text changed the points of the names and units too.
  const isBefore = !cfg.plausibleRanges.sign || 'canBeNegative' in cfg.plausibleRanges.sign;
  const french = (text: string) => text.replace(/\./g, ',');
  const text = (lang: Lang) => {
    const named = values.slice(0, 3).map(item => {
      const number = fourDigits(item.value);
      const said = `${item.name[lang]} ${lang === 'fr' ? french(number) : number} ${item.unit}`;
      return lang === 'fr' && isBefore ? french(said.trim()) : said.trim();
    });
    const more = values.length > 3 ? [`+${values.length - 3}`] : [];
    return cfg.strings[words][lang].replace('{values}', () => [...named, ...more].join(', '));
  };
  return { en: text('en'), fr: text('fr') };
}

// ---------------------------------------------------------------------------------------------
// The outputs of the models
// ---------------------------------------------------------------------------------------------

export interface AiReading {
  /** The result with the outputs that were read, in the shape of the stored one. */
  result: Rec;
  skip: AiSkip | null;
  /** What was not read: the outputs, or a part of the result ("predictions", "skipReason", ...). */
  unread: string[];
  impossible: ImpossibleValue[];
}

interface Reader {
  cfg: EchoReportConfig;
  isWhole: boolean;
  unread: string[];
  impossible: ImpossibleValue[];
}

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

function distribution(values: unknown, size: number, tolerance: number): number[] | null {
  return Array.isArray(values) &&
    values.length === size &&
    values.every(isChance) &&
    Math.abs(sum(values) - 1) <= tolerance
    ? values
    : null;
}

const roundsTo = (claim: unknown, value: unknown, digits: number): boolean =>
  isNumber(claim) &&
  isNumber(value) &&
  Math.abs(claim - value) <= 0.5 * 10 ** -digits * (1 + 1e-6) + 1e-9;

function estimate(family: Family, key: string, value: unknown, reader: Reader): number | null {
  if (!isNumber(value)) {
    return null;
  }
  const { cfg } = reader;
  const quantity = cfg.plausibleRanges.ai[family][key];
  // The models have a lower limit than a measurement for some values.
  const most = cfg.plausibleRanges.aiMax?.[quantity] ?? Infinity;
  if (value >= 0 && value <= most && isPossible(quantity, value, cfg)) {
    return value;
  }
  const { unit } = cfg.plausibleRanges.quantities[quantity];
  reader.impossible.push(impossibleValue('ai', quantity, value, unit, cfg));
  return null;
}

const VMAX = 'Aortic valve peak velocity';
const VMAX_RAW = 'Aortic valve peak velocity (uncorrected)';
const NO_AS = 'No significant AS suspected';
const AS_TEXT =
  /^(?:(.+) \(MHI-calibrated screening, not a diagnosis\)|Screening score, not a diagnosis): P\(severe AS\) (\d\.\d\d), P\(any AS\) (\d\.\d\d)$/;

/** (probabilities, screening) of the stenosis output of PanEcho, or null. */
function readStenosis(
  rule: Rec,
  result: Rec,
  label: unknown,
  stored: unknown,
  { cfg, isWhole }: Reader
): { chances: number[]; screening: Rec } | null {
  const chances = distribution(stored, 3, 1e-3);
  if (chances && label === undefined && !isWhole) {
    return { chances, screening: {} };
  }
  if (!chances || typeof label !== 'string') {
    return null;
  }
  const any = Math.min(1, chances[0] + chances[2]);
  const screening = result.asScreening ?? null;
  const text = AS_TEXT.exec(label);
  if (!text) {
    // Up to 1.1.1: the most probable class. Its "Severe" and "Mild|Moderate" have no line in this report.
    const isNone =
      label === 'None' && screening === null && chances[1] >= Math.max(...chances) - 1e-6;
    return isNone ? { chances, screening: {} } : null;
  }
  if (!roundsTo(Number(text[2]), chances[2], 2) || !roundsTo(Number(text[3]), any, 2)) {
    return null;
  }
  const claim = text[1] ?? null;
  const [severePossible, likely] = rule.positiveLabels as string[];
  let called: string | null = null;
  if (claim) {
    if (chances[0] + chances[2] < (rule.anyThreshold as number)) {
      called = NO_AS;
    } else {
      const isSevere = claim === severePossible && chances[2] >= (rule.severeThreshold as number);
      called = isSevere ? severePossible : likely;
    }
  }
  if (called !== claim) {
    return null;
  }
  const { notes } = cfg.asScreening;
  const read: Rec = { note: { ...notes[called ? 'PanEcho' : 'PanEchoUncalibrated'] } };
  if (called) {
    read.calibrated = { label: called };
  }
  if (screening === null) {
    return { chances, screening: read };
  }
  if (!isRecord(screening)) {
    return null;
  }
  const copies: [string, number][] = [
    ['pSevere', chances[2]],
    ['pAny', any],
    ['pMildModerate', chances[0]],
    ['pNone', chances[1]],
  ];
  const isLeftOut = (copy: unknown) => !isWhole && copy === undefined;
  if (
    !copies.every(([key, value]) => isLeftOut(screening[key]) || roundsTo(screening[key], value, 4))
  ) {
    return null;
  }
  const { calibrated } = screening;
  const isAgreed = called
    ? isRecord(calibrated) &&
      calibrated.label === called &&
      ['anyThreshold', 'severeThreshold'].every(
        key => isLeftOut(calibrated[key]) || roundsTo(calibrated[key], rule[key], 9)
      )
    : isAbsent(calibrated);
  return isAgreed ? { chances, screening: { ...read, pAny: screening.pAny } } : null;
}

/** The peak velocity of PanEcho and, from 1.1.3, the output it is corrected from. */
function readPeakVelocity(
  rule: Rec,
  predictions: Rec,
  labels: Rec,
  screening: unknown,
  isCalibrated: boolean,
  reader: Reader
): Rec | null {
  const value = estimate(MODEL_PANECHO, VMAX, predictions[VMAX], reader);
  const raw = estimate(MODEL_PANECHO, VMAX_RAW, predictions[VMAX_RAW], reader);
  if (!reader.isWhole && !has(labels, VMAX)) {
    // An earlier result may have the numbers alone.
    const isRead = value !== null && (raw !== null || !has(predictions, VMAX_RAW));
    return isRead ? { [VMAX]: value, ...(raw === null ? {} : { [VMAX_RAW]: raw }) } : null;
  }
  if (
    value === null ||
    (raw === null) === isCalibrated ||
    (raw === null && has(predictions, VMAX_RAW))
  ) {
    return null;
  }
  let texts: string[];
  if (raw !== null) {
    const line = rule.vmaxMap as Record<'slope' | 'intercept' | 'min' | 'max', number>;
    const corrected = Math.min(line.max, Math.max(line.min, line.slope * raw + line.intercept));
    if (Math.abs(corrected - value) > 1e-6) {
      return null;
    }
    texts = [`AI estimate, MHI-calibrated; uncorrected ${toFixedPy(raw, 1)} m/s`];
  } else {
    const isNormal = value <= (rule.vmaxNormalMax as number);
    texts = ['AI estimate, under-estimates severe AS', ...(isNormal ? ['Normal'] : [])];
  }
  if (!texts.some(text => labels[VMAX] === `${toFixedPy(value, 1)} m/s (${text})`)) {
    return null;
  }
  if (isRecord(screening)) {
    const copy = screening.avVmaxEstimate;
    const isCopy =
      isRecord(copy) &&
      roundsTo(copy.value, value, 2) &&
      (raw === null ? isAbsent(copy.uncorrected) : roundsTo(copy.uncorrected, raw, 2));
    if (!isCopy) {
      return null;
    }
  }
  return { [VMAX]: value, ...(raw === null ? {} : { [VMAX_RAW]: raw }) };
}

interface NumberWords {
  unit: string;
  words: { word: string; min?: number; max?: number; betweenClasses?: boolean }[];
}

/** The class that PanEcho writes beside a number: the first whose range has it. */
export const classOfNumber = (value: number, { words }: NumberWords) =>
  words.find(({ min = -Infinity, max = Infinity }) => min <= value && value <= max);

/** Whether the text of a number ("61.0 % (Normal)") gives this number and its class. */
function saysNumber(label: unknown, value: number, words: NumberWords): boolean {
  const text =
    typeof label === 'string' ? /^(-?\d+\.\d)(?: ([^()]+?))?(?: \((.+)\))?$/.exec(label) : null;
  return (
    !!text &&
    text[1] === toFixedPy(value, 1) &&
    (text[2] === undefined || text[2] === words.unit) &&
    (text[3] === undefined || text[3] === classOfNumber(value, words)?.word)
  );
}

function readLabels(value: unknown): Rec | null {
  try {
    const labels = typeof value === 'string' ? JSON.parse(value) : value;
    return isRecord(labels) ? labels : null;
  } catch {
    return null;
  }
}

function readPanEcho(result: Rec, reader: Reader): Rec {
  const { cfg, isWhole, unread } = reader;
  const parts = {
    predictions: isRecord(result.predictions) ? result.predictions : null,
    diagnosis: readLabels(result.diagnosis),
  };
  Object.entries(parts).forEach(([name, part]) => part || unread.push(name));
  const predictions = parts.predictions ?? {};
  const labels = parts.diagnosis ?? {};
  // Up to 1.1.3 the label of a yes/no output is all there is.
  const isEarlier =
    isAbsent(result.binaryProbabilities) &&
    !['structuredReport', 'reportNotAssessed', 'viewSelection'].some(key => has(result, key));
  const stored = isRecord(result.binaryProbabilities) ? result.binaryProbabilities : {};
  const values: Rec = {};
  const names: Rec = {};
  const binary: Rec = {};
  let screening: Rec | null = null;
  const numbers = (cfg.aiDisplay.PanEcho as Rec[])
    .filter(spec => !isAbsent(spec.unit))
    .map(spec => spec.key as string);
  const isExpected = (key: string) => isWhole || has(predictions, key) || has(labels, key);
  for (const rule of cfg.aiRules.PanEcho as Rec[]) {
    const key = rule.key as string;
    const label = labels[key];
    if (rule.kind === 'regression') {
      if (!numbers.includes(key)) {
        numbers.push(key);
      }
    } else if (!isExpected(key)) {
      continue;
    } else if (rule.kind === 'multiclass') {
      const classes = rule.classes as string[];
      const chances = distribution(predictions[key], classes.length, 1e-3);
      const chance = chances?.[classes.indexOf(label as string)];
      if (!chances || chance === undefined || chance < Math.max(...chances) - 1e-6) {
        // An earlier result may have the class alone.
        if (isWhole || has(predictions, key) || !classes.includes(label as string)) {
          unread.push(key);
        }
        continue;
      }
      values[key] = chances;
      names[key] = label;
    } else if (rule.kind === 'binary') {
      const answers = rule.labels as string[];
      const chance = isChance(stored[key]) ? stored[key] : null;
      const isAgreed =
        chance !== null &&
        (label === answers[chance > 0.5 ? 1 : 0] || Math.abs(chance - 0.5) <= 1e-6);
      const isLabelOnly = isEarlier || (!isWhole && !has(stored, key));
      if (!answers.includes(label as string) || !(isLabelOnly || isAgreed)) {
        unread.push(key);
        continue;
      }
      names[key] = label;
      if (chance !== null) {
        binary[key] = chance;
      }
    } else if (rule.kind === 'asCalibrated') {
      const read = readStenosis(rule, result, label, predictions[key], reader);
      if (read) {
        values[key] = read.chances;
        screening = read.screening;
      } else {
        unread.push(key);
      }
    }
    if (rule.kind === 'asCalibrated' && isExpected(VMAX)) {
      const isCalibrated = typeof label === 'string' && label.includes('(MHI-calibrated');
      const read = readPeakVelocity(
        rule,
        predictions,
        labels,
        result.asScreening,
        isCalibrated,
        reader
      );
      if (!read) {
        unread.push(VMAX);
      }
      Object.assign(values, read ?? {});
    }
  }
  for (const key of numbers.filter(isExpected)) {
    const number = estimate(MODEL_PANECHO, key, predictions[key], reader);
    const isSaid = !isWhole && !has(labels, key);
    if (number === null || !(isSaid || saysNumber(labels[key], number, cfg.numberTexts[key]))) {
      unread.push(key);
    } else {
      values[key] = number;
    }
  }
  return {
    predictions: values,
    diagnosis: names,
    binaryProbabilities: binary,
    asScreening: screening && Object.keys(screening).length ? screening : null,
  };
}

const HALF = 0.5e-4; // EchoAlign stores its probabilities and thresholds with 4 decimals

interface HeadSpec {
  key: string;
  kind: 'ordinal' | 'regression' | 'classification';
  unit?: string;
  threshold?: number;
  grades?: string[];
  cuts?: number[];
}

/** The number of cuts that the expected grade can reach: it was calculated before the rounding. */
function isGradeOf(index: number, chances: number[], mean: number | null, cuts: number[]): boolean {
  const expected = sum(chances.map((chance, at) => at * chance));
  const slack = HALF * sum(chances.map((_chance, at) => at)) + 1e-9;
  if (mean !== null && Math.abs(expected - mean) > slack + 0.5e-3) {
    return false;
  }
  const low = Math.max(expected - slack, mean === null ? -Infinity : mean - 0.5e-3 - 1e-9);
  const high = Math.min(expected + slack, mean === null ? Infinity : mean + 0.5e-3 + 1e-9);
  const reached = (value: number) => cuts.filter(cut => cut <= value).length;
  return reached(low) <= index && index <= reached(high);
}

/** One EchoAlign output, or null when one of its fields contradicts its probabilities. */
function readHead(head: unknown, spec: HeadSpec, reader: Reader): Rec | null {
  const { isWhole } = reader;
  const { kind } = spec;
  if (!isRecord(head) || head.type !== kind) {
    return null;
  }
  if (kind === 'regression') {
    const value = estimate(MODEL_ECHOALIGN, spec.key, head.value, reader);
    const isUnit = isAbsent(head.unit)
      ? !isWhole
      : typeof head.unit === 'string' && unitName(head.unit) === unitName(spec.unit);
    return value !== null && isUnit ? { type: kind, value, unit: head.unit ?? spec.unit } : null;
  }
  if (kind === 'classification') {
    const { called, probability, threshold } = head;
    // The cut of the release; an earlier result is read with the one it has.
    const cut = isWhole ? (spec.threshold as number) : threshold;
    if (typeof called !== 'boolean') {
      return null;
    }
    if (!isWhole && isAbsent(probability) && isAbsent(threshold)) {
      return { type: kind, called };
    }
    if (!isChance(probability) || !isChance(threshold) || !roundsTo(threshold, cut, 4)) {
      return null;
    }
    const isPossibleCall = called
      ? probability + HALF >= (cut as number)
      : probability - HALF < (cut as number);
    return isPossibleCall ? { type: kind, called, probability, threshold } : null;
  }
  const grades = spec.grades as string[];
  const { probabilities, gradeIndex, expectedGrade, grade } = head;
  const index = grades.indexOf(grade as string);
  if (index < 0) {
    return null;
  }
  if (!isWhole) {
    const isPart = (value: unknown, isRight: boolean) => isAbsent(value) || isRight;
    if (
      !isPart(gradeIndex, gradeIndex === index) ||
      !isPart(expectedGrade, isNumber(expectedGrade)) ||
      !isPart(
        probabilities,
        isRecord(probabilities) && Object.values(probabilities).every(isChance)
      )
    ) {
      return null;
    }
    const isFull = isRecord(probabilities) && grades.every(name => has(probabilities, name));
    if (!isFull) {
      return { type: kind, grade };
    }
  }
  if (!isRecord(probabilities) || Object.keys(probabilities).length !== grades.length) {
    return null;
  }
  const chances = distribution(
    grades.map(name => probabilities[name]),
    grades.length,
    HALF * grades.length + 1e-9
  );
  const mean = isNumber(expectedGrade) ? expectedGrade : null;
  if (!chances || (isWhole && (mean === null || gradeIndex !== index))) {
    return null;
  }
  return isGradeOf(index, chances, mean, spec.cuts as number[])
    ? { type: kind, grade, gradeIndex: index, expectedGrade: mean, probabilities }
    : null;
}

const HEAD_VMAX = 'transaortic_peak_velocity';
// The other outputs of EchoAlign, the same in every release: calls that no part of the report uses.
const NOT_USED = [
  'aortic_regurgitation',
  'av_leaflet_degeneration',
  'heart_failure',
  'la_enlargement',
  'lv_diastolic_dysfunction',
  'lv_enlargement',
  'lv_systolic_dysfunction',
  'lvh',
  'mitraclip',
  'mitral_calcification',
  'mitral_regurgitation_classification',
  'mitral_valve_thickening',
  'pericardial_fat_pad',
  'pulmonary_hypertension',
  'study_quality',
  'tricuspid_regurgitation_classification',
];

/** The EchoAlign outputs that the report uses. Every release stores them all. */
function headSpecs(cfg: EchoReportConfig): HeadSpec[] {
  const { grades, cuts } = cfg.asScreening;
  const specs = new Map<string, HeadSpec>();
  for (const spec of [
    ...cfg.aiDisplay.EchoAlign,
    ...cfg.aiRules.EchoAlign,
    { key: 'aortic_stenosis_grade', grades, cuts },
    { key: HEAD_VMAX, unit: 'm/s' },
  ]) {
    const kind = spec.grades ? 'ordinal' : spec.unit ? 'regression' : 'classification';
    specs.set(spec.key, { ...spec, kind });
  }
  return [...specs.values()];
}

// Where predictions.summary repeats an output: its path there, the output, and the path in the output.
const SUMMARY_COPIES: [string[], string, string[]][] = [
  [
    ['aorticStenosis', 'moderateOrSevereProbability'],
    'aortic_stenosis_classification',
    ['probability'],
  ],
  [['aorticStenosis', 'moderateOrSevereCalled'], 'aortic_stenosis_classification', ['called']],
  [['aorticStenosis', 'grade'], 'aortic_stenosis_grade', ['grade']],
  [['aorticStenosis', 'gradeProbabilities'], 'aortic_stenosis_grade', ['probabilities']],
  [['aorticStenosis', 'severeProbability'], 'aortic_stenosis_grade', ['probabilities', 'severe']],
  [['aorticStenosis', 'avPeakVelocity'], HEAD_VMAX, ['value']],
  [['aorticStenosis', 'meanGradient'], 'transaortic_mean_gradient', ['value']],
  [['aorticStenosis', 'peakGradient'], 'transaortic_peak_gradient', ['value']],
  [['ejectionFraction'], 'ejection_fraction', ['value']],
  [['regurgitation', 'aortic_regurgitation'], 'aortic_regurgitation_grade', ['grade']],
  [['regurgitation', 'mitral_regurgitation'], 'mitral_regurgitation_grade', ['grade']],
  [['regurgitation', 'tricuspid_regurgitation'], 'tricuspid_regurgitation_grade', ['grade']],
];
const RESEARCH_PREFIX = '[Research use only] ';
const ECHOALIGN_TEXT =
  /^(?:\[Research use only\] )?AS grade (\S+) \(P severe (\S+), P moderate or severe (\S+)\); AV Vmax estimate (\S+) m\/s; MG estimate (\S+) mmHg; LVEF (\S+)%$/;
const TEXT_COPIES: [string, string[], number | null][] = [
  ['aortic_stenosis_grade', ['grade'], null],
  ['aortic_stenosis_grade', ['probabilities', 'severe'], 2],
  ['aortic_stenosis_classification', ['probability'], 2],
  [HEAD_VMAX, ['value'], 2],
  ['transaortic_mean_gradient', ['value'], 0],
  ['ejection_fraction', ['value'], 0],
];
const ABSENT = Symbol('absent');
/** What a copy of an output can say that is not a normal exam. */
const isAbnormalClaim = (claim: unknown): boolean =>
  claim === true || claim === 'moderate' || claim === 'severe';

function at(value: unknown, path: string[]): unknown {
  let found = value;
  for (const key of path) {
    if (!isRecord(found)) {
      return null;
    }
    if (!has(found, key)) {
      return ABSENT;
    }
    found = found[key];
  }
  return found;
}

function readEchoAlign(result: Rec, reader: Reader): Rec {
  const { cfg, isWhole, unread } = reader;
  const predictions = isRecord(result.predictions) ? result.predictions : {};
  const stored = isRecord(predictions.allHeads) ? predictions.allHeads : {};
  const specs = headSpecs(cfg).filter(({ key }) => isWhole || has(stored, key));
  const heads = new Map(specs.map(spec => [spec.key, readHead(stored[spec.key], spec, reader)]));
  const wrong = specs.map(({ key }) => key).filter(key => !heads.get(key));
  const copies = predictions.keyHeads;
  if (isWhole ? 'keyHeads' in predictions : isRecord(copies)) {
    wrong.push(
      ...[...heads.keys()].filter(
        key => !isRecord(copies) || (has(copies, key) && !isSame(copies[key], stored[key]))
      )
    );
  }
  // An earlier result can lack an output, but not one that its summary or its text calls abnormal.
  const isRead = (key: string, claim: unknown) =>
    isWhole || heads.has(key) || isAbnormalClaim(claim);
  if (isWhole ? 'summary' in predictions : isRecord(predictions.summary)) {
    for (const [path, key, field] of SUMMARY_COPIES) {
      const claim = at(predictions.summary, path);
      if (
        isRead(key, claim) &&
        claim !== ABSENT &&
        (!heads.get(key) || !isSame(claim, at(heads.get(key), field)))
      ) {
        wrong.push(key);
      }
    }
  }
  const text = typeof result.diagnosis === 'string' ? ECHOALIGN_TEXT.exec(result.diagnosis) : null;
  if (isWhole ? 'diagnosis' in result : text) {
    TEXT_COPIES.forEach(([key, field, digits], index) => {
      const value = at(heads.get(key), field);
      const said = isNumber(value) && digits !== null ? toFixedPy(value, digits) : value;
      const claim = text?.[index + 1];
      if (isRead(key, claim) && (!text || !heads.get(key) || claim !== said)) {
        wrong.push(key);
      }
    });
  }
  unread.push(...new Set(wrong));
  const read = [...heads].filter(([key]) => !wrong.includes(key));
  return { predictions: { allHeads: Object.fromEntries(read) } };
}

/** Whether the summary of EchoAlign has a key that repeats none of its outputs, in it or in one of its parts. */
function hasForeignSummary(summary: unknown): boolean {
  const known = new Set(SUMMARY_COPIES.flatMap(([path]) => [path[0], path.join('.')]));
  return (
    isRecord(summary) &&
    Object.entries(summary).some(([key, part]) =>
      isRecord(part) && Object.keys(part).length
        ? Object.keys(part).some(name => !known.has(`${key}.${name}`))
        : !known.has(key)
    )
  );
}

/** Whether a result has an output that this model does not have (`foreign_outputs`). */
export function hasForeignOutputs(family: Family, result: Rec, cfg: EchoReportConfig): boolean {
  const { predictions } = result;
  let parts: unknown[];
  let known: Set<unknown>;
  if (family === MODEL_ECHOALIGN) {
    parts = isRecord(predictions) ? [predictions.allHeads, predictions.keyHeads] : [predictions];
    known = new Set([...headSpecs(cfg).map(({ key }) => key), ...NOT_USED]);
    if (isRecord(predictions) && hasForeignSummary(predictions.summary)) {
      return true;
    }
  } else {
    parts = [predictions, result.binaryProbabilities, readLabels(result.diagnosis)];
    known = new Set([
      ...[...cfg.aiRules[family], ...cfg.aiDisplay[family]].map(({ key }: Rec) => key),
      ...Object.keys(cfg.plausibleRanges.ai[family]),
    ]);
  }
  // A part that is no list of outputs says nothing that can be checked.
  return parts.some(
    part => !isAbsent(part) && !(isRecord(part) && Object.keys(part).every(key => known.has(key)))
  );
}

/** Whether EchoAlign stored neither an output nor a known reason for which it did not run. */
export function hasNoHeads(result: Rec, cfg: EchoReportConfig): boolean {
  const predictions = isRecord(result.predictions) ? result.predictions : {};
  return (
    isEmpty(predictions.allHeads) &&
    isEmpty(predictions.keyHeads) &&
    !readSkip(MODEL_ECHOALIGN, result, cfg).skip
  );
}

const isEmpty = (value: unknown): boolean =>
  !value || (typeof value === 'object' && Object.keys(value).length === 0);

/** Why the model did not run, or null; and whether the result says in one way only if it did. */
export function readSkip(family: Family, result: Rec, cfg: EchoReportConfig) {
  const predictions = isRecord(result.predictions) ? result.predictions : {};
  const selection = result.viewSelection ?? null;
  if (selection !== null && !isRecord(selection)) {
    return { skip: null, isAgreed: false };
  }
  const chosen: Rec = isRecord(selection) ? selection : {};
  const reasons = [predictions, result, chosen]
    .map(holder => holder.skipReason)
    .filter(reason => !isAbsent(reason));
  const clips = [predictions, chosen].filter(h => 'clipsUsed' in h).map(h => h.clipsUsed);
  if (clips.some(count => !Number.isInteger(count) || (count as number) < 0)) {
    return { skip: null, isAgreed: false };
  }
  if (!reasons.length) {
    const hasRun =
      (selection === null || ['used', 'unfiltered'].includes(chosen.status as string)) &&
      !predictions.skipMessage &&
      !clips.includes(0);
    return { skip: null, isAgreed: hasRun };
  }
  const { diagnosis } = result;
  let outputs: boolean[];
  if (family === MODEL_ECHOALIGN) {
    const said =
      typeof diagnosis === 'string' && diagnosis.startsWith(RESEARCH_PREFIX)
        ? diagnosis.slice(RESEARCH_PREFIX.length)
        : diagnosis;
    outputs = [
      ...['allHeads', 'keyHeads', 'summary', 'zeroShotScores', 'perClip'].map(
        key => !isEmpty(predictions[key])
      ),
      !isAbsent(diagnosis) && said !== (predictions.skipMessage || 'Not run'),
    ];
  } else {
    outputs = [
      Object.keys(predictions).some(key => key !== 'skipReason'),
      !isEmpty(result.binaryProbabilities),
      !isEmpty(result.asScreening),
      !isAbsent(diagnosis) && diagnosis !== '{}' && !(isRecord(diagnosis) && isEmpty(diagnosis)),
    ];
  }
  const isKnown = reasons.every(
    code => typeof code === 'string' && has(cfg.strings.skipReasons, code) && code === reasons[0]
  );
  const isAgreed =
    isKnown &&
    !outputs.includes(true) &&
    !clips.some(count => count !== 0) &&
    (isAbsent(chosen.status) || chosen.status === 'skipped');
  return { skip: isAgreed ? aiSkip({ skipReason: reasons[0] }, cfg) : null, isAgreed };
}

export function readAi(
  family: Family,
  result: Rec,
  cfg: EchoReportConfig,
  isWhole: boolean
): AiReading {
  const reader: Reader = { cfg, isWhole, unread: [], impossible: [] };
  const { skip, isAgreed } = readSkip(family, result, cfg);
  if (skip || !isAgreed) {
    return { result: {}, skip, unread: isAgreed ? [] : ['skipReason'], impossible: [] };
  }
  if (hasForeignOutputs(family, result, cfg)) {
    // Nobody knows what it says, or of which model the others are.
    return { result: {}, skip: null, unread: ['foreign'], impossible: [] };
  }
  const read =
    family === MODEL_PANECHO ? readPanEcho(result, reader) : readEchoAlign(result, reader);
  return { result: read, skip: null, unread: reader.unread, impossible: reader.impossible };
}

// ---------------------------------------------------------------------------------------------
// The measured values
// ---------------------------------------------------------------------------------------------

type Source = 'stored' | 'drawer' | 'earlier';

export interface MeasuredReading {
  /** The measurements, the summary and the grade that they give; null without any. */
  measured: Rec | null;
  unread: string[];
  impossible: ImpossibleValue[];
}

const unitName = (unit: unknown): string => unitDisplay(unit).toLowerCase().replace(/m2/g, 'm²');
const folded = (entry: Rec, key: string): string => String(entry[key] ?? '').toLowerCase();
const isRegurgitant = (entry: Rec): boolean => folded(entry, 'flowDirection').includes('regurg');

interface SummarySource {
  site?: string[];
  measurement: string[];
  codes: string[];
  antegrade?: boolean;
  regurgitantJet?: boolean;
}
interface SummarySpec {
  from: SummarySource[];
  continuousFirst?: boolean;
  methods?: string[][];
  onlyMethods?: boolean;
  max?: boolean;
}

function fromSource(source: SummarySource, entries: Rec[]): Rec[] {
  let found = entries.filter(
    entry =>
      (!source.site || source.site.includes(folded(entry, 'site'))) &&
      (source.measurement.includes(folded(entry, 'measurement')) ||
        source.codes.includes(entry.code as string))
  );
  if (source.antegrade) {
    found = found.filter(entry => !isRegurgitant(entry));
  }
  if (source.regurgitantJet) {
    found = found.filter(entry => !folded(entry, 'method').includes('proximal isovelocity'));
    const jets = found.filter(
      entry => isRegurgitant(entry) && !folded(entry, 'mode').includes('pulsed')
    );
    found = jets.length
      ? jets
      : found.filter(entry => !entry.flowDirection && folded(entry, 'mode').includes('continuous'));
  }
  return found;
}

const firstOf = (groups: Rec[][], otherwise: Rec[] = []): Rec[] =>
  groups.find(group => group.length) ?? otherwise;

/** The measurements that a summary value can be, of all those it is chosen from. */
export function summaryCandidates(
  spec: SummarySpec,
  entries: Rec[]
): { found: Rec[]; pool: Rec[] } {
  const pool = firstOf(spec.from.map(source => fromSource(source, entries)));
  let found = pool;
  if (spec.continuousFirst) {
    found = firstOf(
      [
        pool.filter(entry => folded(entry, 'mode').includes('continuous')),
        pool.filter(entry => !folded(entry, 'mode').includes('pulsed')),
      ],
      pool
    );
  }
  if (spec.methods) {
    const groups = spec.methods.map(words =>
      found.filter(entry => words.some(word => folded(entry, 'method').includes(word)))
    );
    found = firstOf(groups, spec.onlyMethods ? [] : found);
  }
  if (spec.max && found.length) {
    found = [found.reduce((best, e) => (Number(e.value) > Number(best.value) ? e : best))];
  }
  return { found, pool };
}

/** Whether a summary value is this measurement. The drawer reads one that does not repeat every text of it. */
function isSummaryOf(item: unknown, chosen: Rec, pool: Rec[], isStored: boolean): boolean {
  if (!isRecord(item) || item.value !== chosen.value) {
    return false;
  }
  const texts = ['unit', 'method', 'mode', 'site', 'rule'].filter(key => isStored || item[key]);
  if (!texts.every(key => (item[key] || '') === (chosen[key] || ''))) {
    return false;
  }
  if (!isStored || !('otherMethods' in item)) {
    return true;
  }
  const methods = new Set(pool.map(e => e.method).filter(m => m && m !== chosen.method));
  const others = [...methods].sort().map(method => ({
    method,
    value: pool.find(e => e.method === method)?.value,
  }));
  return isSame(item.otherMethods, others);
}

function summaryText(item: Rec, digits: number, withMethod = false): string {
  let text = toFixedPy(item.value as number, digits);
  if (text.includes('.')) {
    text = text.replace(/\.?0+$/, '');
  }
  text = `${text} ${item.unit ?? ''}`.trim();
  return withMethod && item.method ? `${text} (${item.method})` : text;
}

/** The measurements that a value of the report can come from, in the unit of its range or in a wrong one. */
export function entriesOf(quantity: string, entries: Rec[], cfg: EchoReportConfig): Rec[] {
  const spec = cfg.summarySources[quantity] as SummarySpec | undefined;
  return entries.filter(entry =>
    spec
      ? spec.from.some(source => fromSource(source, [entry]).length) &&
        (!spec.onlyMethods || summaryCandidates(spec, [entry]).found.length > 0)
      : !!metricFromMeasurements(cfg.metrics[quantity], [entry])
  );
}

const isKnownWithoutUnit = (entry: Rec, { plausibleRanges }: EchoReportConfig): boolean =>
  new RegExp(plausibleRanges.withoutUnit.names).test(folded(entry, 'measurement'));

/**
 * The largest magnitude of a measurement that is only shown, or null when its unit is not known. Without a unit, only a
 * ratio or a score is known; a row up to 0.1.12, which was shown whatever it is, has the same limit.
 */
function unitLimit(entry: Rec, cfg: EchoReportConfig): number | null {
  const { withoutUnit, units, earlierUnits } = cfg.plausibleRanges;
  const unit = unitName(entry.unit);
  if (!unit) {
    return entry.sourceNotStored || isKnownWithoutUnit(entry, cfg) ? withoutUnit.max : null;
  }
  const limits = { ...units, ...(entry.sourceNotStored ? earlierUnits : {}) };
  const known = Object.entries<number>(limits).find(([name]) => unitName(name) === unit);
  return known ? known[1] : null;
}

type Kind = 'signed' | 'change' | 'absent' | 'present' | 'positive';

const hasUnit = (units: string[], unit: unknown): boolean =>
  units.some(name => unitName(name) === unitName(unit));

/** What a measurement is (`plausibleRanges.sign`): by its code, else by its unit, else by its name. */
function kindOf(entry: Rec, unit: string, sign: EchoReportConfig): Kind | undefined {
  const name = folded(entry, 'measurement');
  const byCode = Object.entries<string[]>(sign.codes).find(([, codes]) =>
    codes.includes(entry.code as string)
  );
  const byUnit = Object.entries<string[]>(sign.units).find(([, units]) => hasUnit(units, unit));
  const byName = (words: [string, string][]) => words.find(([, w]) => new RegExp(w).test(name));
  const kind = byCode ?? byName(sign.first) ?? byUnit ?? byName(sign.names);
  return kind?.[0] as Kind | undefined;
}

/**
 * Of a measurement that is only shown (`verdict`): "impossible" when no patient can have it with this sign or as 0,
 * "uncertain" when nothing says whether one can, else null. A value that is printed as 0 counts as 0 (in s and m: below
 * 0.0005, since 0.04 s is a time that is printed as 0.0).
 * `sourceNotStored`: a row of a report up to 0.1.12, which has no code and no direction of the flow. They are not guessed:
 * a 0 that a regurgitation could have is "uncertain".
 */
function verdictOf(entry: Rec, cfg: EchoReportConfig): 'impossible' | 'uncertain' | null {
  const { sign } = cfg.plausibleRanges;
  const value = entry.value as number;
  const unit = unitDisplay(entry.unit);
  const digits = ['s', 'm'].includes(unit) ? 3 : digitsFor(unit);
  if (value > 0 && roundPy(value, digits) !== 0) {
    return null;
  }
  const kind = kindOf(entry, unit, sign);
  if (kind === 'signed') {
    return null;
  }
  if (kind === 'change') {
    return 'uncertain';
  }
  if (value < 0) {
    const isUnknown = !unit && entry.sourceNotStored && !isKnownWithoutUnit(entry, cfg);
    return kind && !isUnknown ? 'impossible' : 'uncertain';
  }
  if (kind === 'absent') {
    return null;
  }
  // Not the label: it has the method and the view too, and a measurement of the SR has none.
  const flow = ['flowDirection', 'measurement'].map(key => folded(entry, key)).join(' ');
  if (!hasUnit(sign.alwaysPresent, unit)) {
    const canBeAbsent =
      !hasUnit(sign.onlyRegurgitant, unit) &&
      ['measurement', 'site'].some(key => new RegExp(sign.canBeZero).test(folded(entry, key)));
    if (/regurg|retrograd/.test(flow) || canBeAbsent) {
      return null;
    }
    if (entry.sourceNotStored) {
      return 'uncertain';
    }
  }
  return kind === 'present' || flow.includes('antegrad') ? 'impossible' : 'uncertain';
}

/** The sign rules of 2026-12-25.12 (`beforeConfig`), which look at the name only. */
function hadWrongSign(entry: Rec, { sign }: EchoReportConfig): boolean {
  const isNamed = (names: string) => new RegExp(names).test(folded(entry, 'measurement'));
  const value = entry.value as number;
  if (value) {
    return value < 0 && !isNamed(sign.canBeNegative);
  }
  return isNamed(sign.neverZero) && !isNamed(sign.canBeZero) && !isRegurgitant(entry);
}

/**
 * Whether no patient can have a measurement (`cannot_be_true`): beyond the limit of its unit, or with a sign that it
 * cannot have. `isGraded`: it has a range of its own, which says what its sign can be.
 */
function cannotBeTrue(entry: Rec, cfg: EchoReportConfig, isGraded = false): boolean {
  const limit = unitLimit(entry, cfg);
  const { sign } = cfg.plausibleRanges;
  if (limit !== null && Math.abs(entry.value as number) > limit) {
    return true;
  }
  if (isGraded || !sign) {
    return false;
  }
  return 'canBeNegative' in sign
    ? hadWrongSign(entry, cfg.plausibleRanges)
    : verdictOf(entry, cfg) === 'impossible';
}

/** Whether a value of the report can come from this row. Not known of a row without its source: it is only shown. */
const isGradedRow = (row: Rec, cfg: EchoReportConfig): boolean =>
  !row.sourceNotStored &&
  Object.keys(cfg.plausibleRanges.quantities).some(
    quantity =>
      (cfg.summarySources[quantity] || cfg.metrics[quantity]) &&
      entriesOf(quantity, [row], cfg).length > 0
  );

/** Whether no patient can have the value of a row that the report only shows. */
export const isShownImpossible = (row: Rec, cfg: EchoReportConfig): boolean =>
  cannotBeTrue(row, cfg) && cannotBeTrue(row, cfg, isGradedRow(row, cfg));

/** Whether nothing says if a patient can have the value of a row that the report only shows. */
export const isUncertain = (row: Rec, cfg: EchoReportConfig): boolean =>
  verdictOf(row, cfg) === 'uncertain' && !isGradedRow(row, cfg);

type Rows = Record<string, MeasuredRow[]>;

const namedRow = (row: Rec, cfg: EchoReportConfig): ImpossibleValue =>
  impossibleValue(
    'measured',
    null,
    row.value as number,
    row.unit,
    cfg,
    String(row.measurement ?? ''),
    row
  );

/** The values of the rows that are shown although nothing says whether a patient can have them. */
export const uncertainValues = (rows: Rows, cfg: EchoReportConfig): ImpossibleValue[] =>
  (cfg.sections as { id: string }[])
    .flatMap(({ id }) => (rows[id] ?? []) as unknown as Rec[])
    .filter(row => !row.derived && isUncertain(row, cfg))
    .map(row => namedRow(row, cfg));

/** Whether a report shows a value that is impossible, or an uncertain one that it does not name as such. */
export function unnamedValue(report: Rec, cfg: EchoReportConfig): boolean {
  const named = (report.uncertainValues ?? []) as ImpossibleValue[];
  return (report.sections as { measured: unknown[] }[])
    .flatMap(({ measured }) => measured as Rec[])
    .some(
      row =>
        !row.derived &&
        (isShownImpossible(row, cfg) ||
          (verdictOf(row, cfg) !== null &&
            !isGradedRow(row, cfg) &&
            !named.some(item => isSame(item, namedRow(row, cfg)))))
    );
}

/** The rows without the values that no patient can have, and these values (`without_impossible`). */
export function withoutImpossible(rows: Rows, cfg: EchoReportConfig) {
  const wrong: ImpossibleValue[] = [];
  const kept: Rows = {};
  for (const [section, some] of Object.entries(rows)) {
    const left = some.filter(row => {
      const entry = row as unknown as Rec;
      const isWrong = !row.derived && isShownImpossible(entry, cfg);
      if (isWrong) {
        wrong.push(namedRow(entry, cfg));
      }
      return !isWrong;
    });
    if (left.length) {
      kept[section] = left;
    }
  }
  return { rows: kept, wrong };
}

/** The thresholds file with the ranges of 2026-12-25.12 (`before_config`). */
export function beforeConfig(cfg: EchoReportConfig): EchoReportConfig {
  const { aiMax: _aiMax, ...ranges } = cfg.plausibleRanges;
  const quantities = { ...ranges.quantities };
  for (const [key, limits] of Object.entries<Rec>(ranges.before.quantities)) {
    quantities[key] = { ...quantities[key], ...limits };
  }
  return { ...cfg, plausibleRanges: { ...ranges, sign: ranges.before.sign, quantities } };
}

/** Whether a value of the report is in its unit, and then whether a patient can have it. */
export function isRightUnit(quantity: string, unit: unknown, cfg: EchoReportConfig): boolean {
  const right = cfg.metrics[quantity]?.srUnit ?? cfg.plausibleRanges.quantities[quantity].unit;
  return unitName(unit) === unitName(right);
}
const isPossibleMeasured = (quantity: string, value: number, cfg: EchoReportConfig): boolean =>
  isPossible(quantity, value * Number(cfg.metrics[quantity]?.scale ?? 1), cfg);

/**
 * The measurements without those that cannot be true or are in another unit, each taken out by itself, and the values of
 * the report that these were for. The other measurements of such a value go too: they do not grade what was not read.
 */
function sortOut(entries: Rec[], cfg: EchoReportConfig, reading: MeasuredReading, from: Source) {
  const { unread, impossible } = reading;
  const lost = new Set<string>();
  const [dropped, named, graded] = [new Set<Rec>(), new Set<Rec>(), new Set<Rec>()];
  const { sign } = cfg.plausibleRanges;
  const hasKinds = !!sign && !('canBeNegative' in sign);
  for (const quantity of Object.keys(cfg.plausibleRanges.quantities)) {
    if (!cfg.summarySources[quantity] && !cfg.metrics[quantity]) {
      continue;
    }
    const found = entriesOf(quantity, entries, cfg);
    found.forEach(entry => graded.add(entry));
    const isRight = (entry: Rec) => isRightUnit(quantity, entry.unit, cfg);
    const wrong = found.filter(
      entry => isRight(entry) && !isPossibleMeasured(quantity, entry.value as number, cfg)
    );
    for (const entry of wrong.filter(e => !named.has(e))) {
      named.add(entry);
      impossible.push(
        impossibleValue('measured', quantity, entry.value as number, entry.unit, cfg)
      );
    }
    const isForeign = !found.every(isRight);
    if (isForeign) {
      unread.push(`measurements.${quantity}.unit`);
    }
    if (wrong.length || isForeign) {
      lost.add(quantity);
      found.forEach(entry => dropped.add(entry));
    }
  }
  for (const entry of entries) {
    const value = entry.value as number;
    // Since 2026-12-25.13, one that no page shows says nothing.
    const counts = graded.has(entry) || !hasKinds || routeSrMeasurement(entry, cfg);
    if (!named.has(entry) && counts && cannotBeTrue(entry, cfg, graded.has(entry))) {
      const name = String(entry.measurement);
      impossible.push(impossibleValue('measured', null, value, entry.unit, cfg, name, entry));
      dropped.add(entry);
    } else if (
      unitLimit(entry, cfg) === null &&
      from !== 'earlier' &&
      !graded.has(entry) &&
      routeSrMeasurement(entry, cfg)
    ) {
      unread.push('measurements.unit');
      dropped.add(entry);
    }
  }
  return { entries: entries.filter(entry => !dropped.has(entry)), lost };
}

/** The grade that echo-sr-measurements gives to these values, with its texts. */
export function gradeStenosis(
  vmax: number | null,
  gradient: number | null,
  area: number | null,
  cfg: EchoReportConfig
): Rec | null {
  if (vmax === null && gradient === null) {
    return null;
  }
  const reaches = (velocity: number, pressure: number) =>
    (vmax !== null && vmax >= velocity) || (gradient !== null && gradient >= pressure);
  let grade = vmax === null ? 'none_or_mild' : vmax >= 2.6 ? 'mild' : 'none';
  if (reaches(4, 40)) {
    grade = 'severe';
  } else if (reaches(3, 20)) {
    grade = 'moderate';
  }
  const isSmall = area !== null && area < 1;
  const discordant = isSmall && grade !== 'severe';
  const rule = cfg.measuredRules.find((item: Rec) => item.metric === 'asGrading');
  let label = rule.gradeLabels[grade] as Bilingual;
  let note = isSmall ? `AVA ${toFixedPy(area, 2)} cm2 < 1.0 cm2` : null;
  if (discordant) {
    const said = (lang: Lang) =>
      label[lang].slice(0, label[lang].lastIndexOf(' (')) + rule.discordantGradeLabel[lang];
    label = { en: said('en'), fr: said('fr') };
    note +=
      ' with non-severe Vmax and mean gradient: discordant grading, consider low-flow, low-gradient AS';
  }
  return {
    grade,
    label: label.en,
    labelFr: label.fr,
    basis: [
      ...(vmax !== null ? [`AV Vmax ${toFixedPy(vmax, 2)} m/s`] : []),
      ...(gradient !== null ? [`AV mean gradient ${toFixedPy(gradient, 0)} mmHg`] : []),
    ],
    discordant,
    avaNote: note,
    ava: area === null ? null : { value: area, unit: 'cm2' },
  };
}

function isGrading(claim: unknown, derived: Rec | null, isStored: boolean): boolean {
  if (derived === null || isAbsent(claim)) {
    return derived === null && isAbsent(claim);
  }
  if (!isRecord(claim) || (claim.discordant ?? false) !== derived.discordant) {
    return false;
  }
  return ['grade', 'label', 'labelFr', 'basis', 'avaNote', 'ava'].every(key => {
    const isLeftOut = !isStored && isAbsent(claim[key]) && key !== 'grade' && key !== 'avaNote';
    return isLeftOut || isSame(claim[key] ?? null, derived[key]);
  });
}

const STENOSIS_VALUES = ['avVmax', 'avMeanGradient', 'ava'];
const ENTRY_TEXTS = [
  'unit',
  'method',
  'flowDirection',
  'cardiacPhase',
  'mode',
  'view',
  'code',
  'rule',
];

/**
 * The echo-sr-measurements/1 result, with the values whose copies agree and that can be true. `from`: the rows of a
 * stored report, which have every field; or the SR result of the drawer, which may have a value without a measurement or a
 * measurement without a site. Beside an `earlier` report, a measurement that is only shown may be in an unknown unit.
 */
export function readMeasurements(
  value: unknown,
  cfg: EchoReportConfig,
  from: Source = 'drawer'
): MeasuredReading {
  const isStored = from === 'stored';
  const reading: MeasuredReading = { measured: null, unread: [], impossible: [] };
  const { unread, impossible } = reading;
  if (isAbsent(value)) {
    return reading;
  }
  if (
    !isRecord(value) ||
    value.notRead === true ||
    !(isText(value.schema) && value.schema.startsWith('echo-sr-measurements/'))
  ) {
    unread.push('measured');
    return reading;
  }
  if (value.damaged === true) {
    unread.push('measured');
  }
  if (!Array.isArray(value.measurements)) {
    unread.push('measurements');
  }
  let entries: Rec[] = [];
  const origin = new Map<Rec, unknown>();
  for (const entry of Array.isArray(value.measurements) ? value.measurements : []) {
    const isRead =
      isRecord(entry) &&
      isText(entry.measurement) &&
      (isText(entry.site) || (!isStored && !entry.site)) &&
      isNumber(entry.value) &&
      ENTRY_TEXTS.every(key => isAbsent(entry[key]) || typeof entry[key] === 'string') &&
      !reassures(entry, cfg);
    if (isRead) {
      const { summaryKeys: _keys, ...rest } = entry;
      entries.push(rest);
      origin.set(rest, entry);
    } else {
      unread.push('measurements');
    }
  }
  const claims: Rec = isRecord(value.summary) ? value.summary : {};
  if (!isRecord(value.summary)) {
    unread.push('summary');
  }
  const texts: Rec = isRecord(value.diagnosis) ? value.diagnosis : {};
  const sorted = sortOut(entries, cfg, reading, from);
  const { lost } = sorted;
  entries = sorted.entries;
  const summary: Record<string, Rec> = {};
  const sources = Object.entries<SummarySpec>(cfg.summarySources).filter(([k]) => k !== 'comment');
  const wrong = sources.map(([key]) => key).filter(key => lost.has(key));
  const gradedKeys = [
    ...STENOSIS_VALUES,
    ...Object.values<Rec>(cfg.metrics).map(metric => metric.summary),
  ];
  for (const [key, spec] of sources.filter(([name]) => !lost.has(name))) {
    const { found, pool } = summaryCandidates(spec, entries);
    const claim = claims[key];
    // A stored summary value is one of the rows. Two rows can say the same: the texts do not tell which.
    const item = found.find(
      entry =>
        (!isStored || origin.get(entry) === claim) && isSummaryOf(claim, entry, pool, isStored)
    );
    if (item) {
      item.summaryKeys = [...((item.summaryKeys as string[]) ?? []), key];
      summary[key] = Object.fromEntries(
        ['value', 'unit', 'method'].filter(k => !isAbsent(item[k])).map(k => [k, item[k]])
      );
    } else if (!isStored && isAbsent(claim) && !gradedKeys.includes(key)) {
      // Shown in its row, and compared with no cut-off.
    } else if (found.length || (isStored && key in claims)) {
      wrong.push(key);
    } else if (isRecord(claim) && isNumber(claim.value)) {
      // Without a measurement: the value is all that is known of it.
      if (!cfg.plausibleRanges.quantities[key]) {
        summary[key] = claim;
      } else if (!isRightUnit(key, claim.unit, cfg)) {
        wrong.push(key);
      } else if (!isPossibleMeasured(key, claim.value, cfg)) {
        impossible.push(impossibleValue('measured', key, claim.value, claim.unit, cfg));
        lost.add(key);
        wrong.push(key);
      } else {
        summary[key] = claim;
      }
    }
  }
  for (const [text, row] of Object.entries<[string, number, boolean?]>(cfg.summaryTexts)) {
    if (text === 'comment' || !(text in texts)) {
      continue;
    }
    const item = summary[row[0]];
    if (!item || texts[text] !== summaryText(item, row[1], row[2])) {
      wrong.push(row[0]);
    }
  }
  const [vmax, gradient, area] = STENOSIS_VALUES.map(
    key => (summary[key]?.value as number) ?? null
  );
  let derived = gradeStenosis(vmax, gradient, area, cfg);
  const said = texts['Aortic stenosis (derived from measurements)'];
  if (
    !isGrading(value.asGrading, derived, isStored) ||
    (said !== undefined && said !== derived?.label)
  ) {
    wrong.push('asGrading');
  }
  if (wrong.some(key => key === 'asGrading' || STENOSIS_VALUES.includes(key))) {
    // One fact: the grade and the values it rests on.
    wrong.push(...STENOSIS_VALUES);
    derived = null;
  }
  for (const key of new Set(wrong)) {
    // What was lost is named by its impossible value or its unit.
    if (!lost.has(key)) {
      unread.push(`summary.${key}`);
    }
    delete summary[key];
    const spec = cfg.summarySources[key] as SummarySpec | undefined;
    const left: Rec[] = entries;
    const gone = new Set((spec?.from ?? []).flatMap(source => fromSource(source, left)));
    entries = left.filter(entry => !gone.has(entry));
  }
  for (const entry of entries.filter(e => e.summaryKeys)) {
    entry.summaryKeys = (entry.summaryKeys as string[]).filter(key => key in summary);
  }
  reading.measured = {
    schema: value.schema,
    measurements: entries,
    summary,
    asGrading: derived,
  };
  return reading;
}

/** Whether a stored measured value that was called impossible is so. */
export function isImpossible(item: unknown, cfg: EchoReportConfig): boolean {
  if (!isRecord(item) || !isNumber(item.value) || !isRecord(item.name) || !isText(item.name.en)) {
    return false;
  }
  const { quantity, value } = item;
  if (quantity === null) {
    const source = VALUE_SOURCE.filter(key => has(item, key));
    const entry: Rec = {
      measurement: item.name.en,
      value,
      unit: item.unit,
      ...Object.fromEntries(source.map(key => [key, item[key]])),
    };
    const { sign } = cfg.plausibleRanges;
    // Until 2026-12-25.12 the site was not stored.
    const hasSite = !!sign && !('canBeNegative' in sign);
    return (
      typeof item.unit === 'string' &&
      source.every(key => isText(item[key])) &&
      cannotBeTrue(entry, cfg) &&
      (!hasSite ||
        (source.includes('site') && (!!routeSrMeasurement(entry, cfg) || isGradedRow(entry, cfg))))
    );
  }
  return (
    isText(quantity) &&
    has(cfg.plausibleRanges.quantities, quantity) &&
    !isPossibleMeasured(quantity, value, cfg)
  );
}
