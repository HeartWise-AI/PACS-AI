// Results of PanEcho 1.3.3 / EchoAlign 0.1.13 and later. The viewer builds their report again from the model outputs and
// the measured rows stored beside it, with the rules of the engine (readResult.ts, assembleReport.ts), and shows it only
// when it is equal to the stored one: every row, flag, number, unit, text and sentence. If not, or if the thresholds
// version is unknown, the drawer reads "Not assessed", never "no abnormality".
//
// The viewer adds only the SR values of the study, when the report has none. The sex of the open study is for their
// cut-offs: no AI finding depends on it.
//
// Earlier results go through storedReport.ts.
import {
  ECHO_REPORT_CONFIG,
  ECHO_REPORT_SCHEMA,
  MODEL_ECHOALIGN,
  MODEL_PANECHO,
  ROW_SOURCE,
  aiFindings,
  aiSkip,
  buildConclusion,
  gradedBySex,
  measuredFindings,
  measuredMetrics,
  measuredRows,
  normalizeSex,
  readMeasured,
  sexCutOffsText,
  sexFindingText,
  sexNeededValues,
  type AiSkip,
  type Bilingual,
  type EchoReportConfig,
  type EchoStructuredReport,
} from './echoReport';
import { assemble, fill, type AssembledReport, type Reading } from './assembleReport';
import {
  beforeConfig,
  impossibleValue,
  isFindingLine,
  isImpossible,
  isSame,
  readAi,
  readMeasurements,
  readSkip,
  reassures as reassuresWith,
  gradeStenosis,
  hasForeignOutputs,
  hasNoHeads,
  uncertainValues,
  unnamedValue,
  withoutImpossible,
  type Family,
  type ImpossibleValue,
} from './readResult';

type Rec = Record<string, unknown>;

const LAST_EARLIER_THRESHOLDS = '2026-12-25.1';
const FIRST_VERSION: Record<Family, number[]> = { PanEcho: [1, 3, 3], EchoAlign: [0, 1, 13] };

// The colon of the French texts is the one of the reports of these versions.
const CONFIG: EchoReportConfig = {
  ...ECHO_REPORT_CONFIG,
  valueColon: ECHO_REPORT_CONFIG.strings.valueColon,
};
const BEFORE = beforeConfig(CONFIG);
// The engine did not look at the sign of a measurement that is only shown.
const WITHOUT_SIGN = '2026-12-25.11';
/**
 * The thresholds files whose reports this reader knows, each with the ranges that its reports were made with. For a new
 * version whose rules are the same, copy its file and add the one it replaces here.
 */
const CONFIG_OF: Record<string, EchoReportConfig> = {
  [WITHOUT_SIGN]: { ...BEFORE, plausibleRanges: { ...BEFORE.plausibleRanges, sign: undefined } },
  '2026-12-25.12': BEFORE,
  '2026-12-25.13': CONFIG,
};
export const READABLE_THRESHOLDS = Object.keys(CONFIG_OF);
// Only these have the item `NOT_LISTED` and `uncertainValues`.
const isWithPointer = (version: string): boolean => CONFIG_OF[version] === CONFIG;
const STRINGS = CONFIG.strings as Record<string, Bilingual>;

const NOT_RUN: Bilingual = {
  en: 'Not assessed: the AI model did not run ({reason})',
  fr: "Non évalué : le modèle IA n'a pas été exécuté ({reason})",
};

const UNKNOWN_VERSION: Bilingual = {
  en: 'Not assessed: this version is not known to the viewer',
  fr: "Non évalué : cette version n'est pas connue du visualiseur",
};

const isRecord = (value: unknown): value is Rec =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
const isBilingual = (value: unknown): value is Bilingual =>
  isRecord(value) && isText(value.en) && isText(value.fr);
const isAbsent = (value: unknown): value is null | undefined =>
  value === null || value === undefined;

/** -1, 0 or 1; null when one of them is not a thresholds version. */
function compareThresholds(a: string, b: string): number | null {
  const [x, y] = [a, b].map(text => /^(\d{4}-\d{2}-\d{2})\.(\d+)$/.exec(text));
  if (!x || !y) {
    return null;
  }
  return x[1] === y[1] ? Math.sign(Number(x[2]) - Number(y[2])) : x[1] < y[1] ? -1 : 1;
}

function isSinceVersion(version: string | null | undefined, first: number[]): boolean {
  const parts = /^(\d+)\.(\d+)\.(\d+)/.exec((version ?? '').trim());
  if (!parts) {
    return false;
  }
  const at = first.findIndex((number, index) => Number(parts[index + 1]) !== number);
  return at < 0 || Number(parts[at + 1]) > first[at];
}

/** Whether this reader decides what the drawer says, and not the one of the earlier results. */
export function isCurrentResult(
  family: Family,
  result: Rec,
  modelVersion: string | null | undefined
): boolean {
  // The PanEcho of the worklist has this number and the outputs of 1.0.0, which has no report.
  const isWorklist =
    family === MODEL_PANECHO &&
    modelVersion?.trim() === '1.4.0' &&
    !['structuredReport', 'reportNotAssessed', 'viewSelection'].some(key => key in result);
  if (isWorklist) {
    return false;
  }
  if (isSinceVersion(modelVersion, FIRST_VERSION[family])) {
    return true;
  }
  const stored = result.structuredReport;
  const version = isRecord(stored) ? (stored.thresholdsVersion ?? null) : null;
  return (
    version !== null && !((compareThresholds(String(version), LAST_EARLIER_THRESHOLDS) ?? 1) <= 0)
  );
}

export const reassures = (value: unknown): boolean => reassuresWith(value, CONFIG);

// ---------------------------------------------------------------------------------------------
// Reading the stored report
// ---------------------------------------------------------------------------------------------

class Unreadable extends Error {}

function need(condition: unknown, what: string): asserts condition {
  if (!condition) {
    throw new Unreadable(what);
  }
}

/** What the stored text says was not read of the measured values. */
const lostMeasured = (stored: Rec): string[] => {
  const text = isRecord(stored.incompleteText) ? String(stored.incompleteText.en) : '';
  return ['measuredNotRead', 'measuredPartlyNotRead'].filter(key => text.includes(STRINGS[key].en));
};

/** The measurements of the stored rows, which have the source of each since thresholds 2026-12-25.11. */
function storedMeasurements(stored: Rec, cfg: EchoReportConfig): Rec | null {
  need(Array.isArray(stored.sections), 'the sections');
  const rows = stored.sections.flatMap(section => {
    need(isRecord(section) && Array.isArray(section.measured), 'a section');
    return section.measured as unknown[];
  });
  need(rows.every(isRecord), 'a measured row');
  const plain = rows.filter(row => !row.derived);
  const summary: Rec = {};
  const measurements = plain.map(row => {
    const entry = Object.fromEntries(
      ['site', 'measurement', 'value', 'unit', ...ROW_SOURCE]
        .filter(key => key in row && key !== 'summaryKeys')
        .map(key => [key, row[key]])
    );
    const keys = row.summaryKeys ?? [];
    need(Array.isArray(keys), 'the values of a measured row');
    for (const key of keys) {
      need(!(key in summary), 'two rows for one value');
      summary[key] = entry;
    }
    return entry;
  });
  const areas = rows.filter(row => row.derived).map(row => row.bodySurfaceArea);
  if (areas.length) {
    need(isRecord(areas[0]), 'the body surface area');
    // The rows of the two computed values have to be of one area: they are compared with the report below.
    const { value, unit } = areas[0];
    measurements.push({ site: 'Patient', measurement: 'Body Surface Area', value, unit });
  }
  if (!measurements.length) {
    return null;
  }
  const [vmax, gradient, area] = ['avVmax', 'avMeanGradient', 'ava'].map(key => {
    const value = isRecord(summary[key]) ? summary[key].value : null;
    return typeof value === 'number' ? value : null;
  });
  const asGrading = gradeStenosis(vmax, gradient, area, cfg);
  const { measured, unread, impossible } = readMeasurements(
    { schema: 'echo-sr-measurements/1', measurements, summary, asGrading },
    cfg,
    'stored'
  );
  need(!unread.length && !impossible.length, 'the measured rows');
  return measured;
}

/** A report that is read: what it was made of, and the report made of it again. */
interface ReadReport {
  report: AssembledReport;
  reading: Reading;
}

function readStoredReport(family: Family, result: Rec): ReadReport {
  const stored = result.structuredReport;
  need(isRecord(stored) && isAbsent(result.reportNotAssessed), 'the report');
  const version = stored.thresholdsVersion as string;
  need(READABLE_THRESHOLDS.includes(version), 'the thresholds version');
  need(!hasForeignOutputs(family, result, CONFIG), 'an output that is not of the model');
  const cfg: EchoReportConfig = { ...CONFIG_OF[version], version };
  const points = isWithPointer(version);
  const sex = normalizeSex(stored.sex);
  need(sex === stored.sex, 'the sex');
  const measured = storedMeasurements(stored, cfg);
  const { result: outputs, skip, unread, impossible } = readAi(family, result, cfg, true);
  const leftOut = storedImpossible(stored, cfg);
  const reading: Reading = {
    result: outputs,
    skip,
    aiUnread: unread,
    measured,
    measuredUnread: lostMeasured(stored),
    impossible: [...leftOut, ...impossible],
  };
  const findings = measuredFindings(measured, sex, cfg);
  const report = assemble(family, reading, findings, sex, cfg, { points });
  need(
    isSame(JSON.parse(JSON.stringify(report)), stored),
    'a report that differs from its numbers'
  );
  const { measured: fromMeasured, ai } = report.conclusionSources;
  need(report.aiSkipped || fromMeasured || ai, 'a report of nothing');
  need(!reassures({ ...report, noAbnormalityText: null }), 'words of a normal exam elsewhere');
  const read = { report, reading };
  const shown = points ? read : withTodaysRules(family, result, version, findings, read);
  need(
    !shown || !unnamedValue(shown.report as unknown as Rec, CONFIG),
    'a shown value that is neither possible nor named'
  );
  return shown ?? read;
}

/** The measured values that a stored report left out, when no patient can have the numbers stored for them. */
function storedImpossible(stored: Rec, cfg: EchoReportConfig): ImpossibleValue[] {
  const listed = Array.isArray(stored.impossibleValues) ? stored.impossibleValues : [];
  // Those of the model are read from its outputs again.
  const measured = listed.filter(item => isRecord(item) && item.source === 'measured') as Rec[];
  return measured.map(item => {
    need(isImpossible(item, cfg), 'a value that it calls impossible');
    const { quantity, value, unit, name } = item as unknown as ImpossibleValue;
    return impossibleValue('measured', quantity, value, unit, cfg, name.en, quantity ? {} : item);
  });
}

/**
 * An earlier report that is right for its time, but shows a value that no patient can have, or does not say that nothing
 * explains one: made again with the rules of today and their version, as the engine does. Null for any other.
 */
function withTodaysRules(
  family: Family,
  result: Rec,
  version: string,
  findings: ReturnType<typeof measuredFindings>,
  { report, reading }: ReadReport
): ReadReport | null {
  const now = readAi(family, result, CONFIG, true);
  const { rows, wrong } = withoutImpossible(measuredRows(reading.measured, CONFIG, true), CONFIG);
  const ofModel = reading.impossible.filter(item => item.source === 'ai');
  if (
    !wrong.length &&
    !uncertainValues(rows, CONFIG).length &&
    now.impossible.length <= ofModel.length
  ) {
    return null;
  }
  // The viewer has always named the value alone in a report of the first of these files.
  const isPartly = wrong.length > 0 && !reading.measuredUnread.length && version !== WITHOUT_SIGN;
  const kept: Reading = {
    result: now.result,
    skip: now.skip,
    aiUnread: now.unread,
    measured: reading.measured,
    measuredUnread: isPartly ? ['measurements'] : reading.measuredUnread,
    impossible: [
      ...reading.impossible.filter(item => item.source === 'measured'),
      ...wrong,
      ...now.impossible,
    ],
  };
  return {
    report: assemble(family, kept, findings, report.sex, CONFIG, { rows }),
    reading: kept,
  };
}

// ---------------------------------------------------------------------------------------------
// What takes the place of a report
// ---------------------------------------------------------------------------------------------

const emptyReport = (family: Family): EchoStructuredReport => ({
  schema: ECHO_REPORT_SCHEMA,
  thresholdsVersion: CONFIG.version,
  model: family,
  sex: null,
  sexUnknown: true,
  hasMeasured: false,
  sections: [],
  conclusion: [],
  noAbnormality: false,
  noAbnormalityText: null,
  conclusionSources: { measured: false, ai: false },
  aiSkipped: null,
});

/** "Not assessed", with what the AI flagged: as the model listed it, else read from its outputs. */
function notAssessed(family: Family, result: Rec): EchoStructuredReport {
  const failed = isRecord(result.reportNotAssessed) ? result.reportNotAssessed : null;
  // What it lists cannot be of a result without outputs, or with those of another model.
  const isForeign = hasForeignOutputs(family, result, CONFIG);
  const isRefused = isForeign || (family === MODEL_ECHOALIGN && hasNoHeads(result, CONFIG));
  const listed = !isRefused && Array.isArray(failed?.aiFlagged) ? failed.aiFlagged : null;
  // None of the outputs beside one of another model is read.
  const findings = isForeign ? [] : aiFindings(family, result, null, CONFIG);
  const own = buildConclusion([], findings, CONFIG).items.map(item => item.line);
  const isRead = (line: unknown): line is Bilingual =>
    isBilingual(line) && isFindingLine(line, CONFIG);
  const aiFlagged = listed ? listed.filter(isRead) : own;
  // "Left ventricle — Mild LV dilation" of "Left ventricle — Mild LV dilation (AI estimate, 80 %)".
  const isListed = (line: Bilingual) =>
    aiFlagged.some(item => item.en.startsWith(line.en.split(' (AI estimate')[0]));
  return {
    ...emptyReport(family),
    notAssessed: {
      text: STRINGS.notAssessed,
      aiFlagged,
      complete:
        failed?.complete === true && !!listed && listed.every(isRead) && own.every(isListed),
    },
  };
}

const isEmpty = (value: unknown): boolean =>
  isAbsent(value) || (typeof value === 'object' && Object.keys(value as object).length === 0);

/** Why the model has no output, when the result says it in one way only and has none. */
function readNotRun(family: Family, result: Rec, cfg: EchoReportConfig): AiSkip | null {
  const { diagnosis, predictions, binaryProbabilities, asScreening } = result;
  const hasFailed =
    family === MODEL_PANECHO &&
    typeof diagnosis === 'string' &&
    diagnosis.startsWith('Error in ') &&
    [predictions, binaryProbabilities, asScreening].every(isEmpty);
  // The code of a failure is the one of PanEchoResult.tsx.
  return hasFailed
    ? aiSkip({ skipReason: 'MODEL_ERROR' }, cfg)
    : readSkip(family, result, cfg).skip;
}

function readResult(
  family: Family,
  result: Rec,
  cfg: EchoReportConfig
): { report: EchoStructuredReport; reading: Reading | null } {
  // PanEcho has no report for a study without a standard view, nor when it failed.
  const hasNoReport = isAbsent(result.structuredReport) && isAbsent(result.reportNotAssessed);
  const skip = hasNoReport ? readNotRun(family, result, cfg) : null;
  if (skip) {
    const report = {
      ...emptyReport(family),
      aiSkipped: skip,
      noAbnormalityText: fill(NOT_RUN, '{reason}', skip.reason),
    };
    return { report, reading: { ...NOTHING_READ, skip } };
  }
  if (isAbsent(result.structuredReport)) {
    return { report: notAssessed(family, result), reading: null };
  }
  try {
    return readStoredReport(family, result);
  } catch (error) {
    if (!(error instanceof Unreadable)) {
      console.warn('Echo report not read', (error as Error).name);
    }
    return { report: notAssessed(family, { ...result, reportNotAssessed: null }), reading: null };
  }
}

const NOTHING_READ: Reading = {
  result: {},
  skip: null,
  aiUnread: [],
  measured: null,
  measuredUnread: [],
  impossible: [],
};

/**
 * The report with the SR values of the drawer. One that has measured values is shown as it is, with the sex of its
 * cut-offs.
 */
function withDrawerValues(
  family: Family,
  { report, reading }: ReturnType<typeof readResult>,
  drawerValues: unknown,
  sex: 'male' | 'female' | null
): EchoStructuredReport {
  if (isAbsent(drawerValues) || report.hasMeasured) {
    return report;
  }
  const { measured, unread, impossible } = readMeasurements(drawerValues, CONFIG);
  const { findings, sexNeeded } = readMeasured(measured, sex, CONFIG);
  const known = reading ?? NOTHING_READ;
  const made = assemble(
    reading ? family : null,
    {
      ...known,
      measured,
      measuredUnread: [...known.measuredUnread, ...unread],
      impossible: [...impossible, ...known.impossible],
    },
    findings,
    sex,
    CONFIG
  );
  const merged: EchoStructuredReport = {
    ...made,
    model: family,
    ...(sexNeeded.length ? { sexNeeded } : {}),
  };
  if (report.notAssessed) {
    return {
      ...merged,
      notAssessed: report.notAssessed,
      noAbnormality: false,
      noAbnormalityText: null,
    };
  }
  if (merged.aiSkipped && !merged.conclusion.length && !merged.incompleteText) {
    // Its measured values were not graded with it: normal ones do not make the exam normal.
    const { reason } = merged.aiSkipped;
    return { ...merged, noAbnormalityText: fill(NOT_RUN, '{reason}', reason) };
  }
  return merged.noAbnormality && sexNeeded.length
    ? { ...merged, noAbnormality: false, noAbnormalityText: null }
    : merged;
}

/**
 * Whose cut-offs the model used for the values it read. It takes the male ones when it does not know the sex, and says so
 * in the footnote; its report is not graded again. A value that is abnormal for this patient, a woman, is a line of the
 * conclusion (`sexFinding`); for any other difference the conclusion only says whose cut-offs were used.
 */
function withSexCutOffs(
  report: EchoStructuredReport,
  { report: stored, reading }: ReturnType<typeof readResult>,
  patient: 'male' | 'female' | null
): EchoStructuredReport {
  const used = stored.sex ?? 'male';
  if (!stored.hasMeasured || !reading || patient === used) {
    return report;
  }
  const abnormal =
    used === 'male' ? sexNeededValues(measuredMetrics(reading.measured, CONFIG), CONFIG) : [];
  if (!patient) {
    // Without the sex of the patient, only a value that these cut-offs call normal needs more than the footnote.
    return stored.sex || !abnormal.length
      ? report
      : { ...report, sexCutOffs: sexCutOffsText(used, null, abnormal) };
  }
  const others = gradedBySex(reading.measured, CONFIG).filter(
    value => !abnormal.some(({ concept }) => concept === value.concept)
  );
  // The footnote is enough when the sex was not known and changes nothing.
  const isSaid = others.length > 0 || (!!stored.sex && !abnormal.length);
  const { noAbnormalityText: silent, aiSkipped } = report;
  const notRun = aiSkipped ? fill(NOT_RUN, '{reason}', aiSkipped.reason) : null;
  return {
    ...report,
    ...(isSaid ? { sexCutOffs: sexCutOffsText(used, patient, others) } : {}),
    ...(abnormal.length
      ? {
          sexFinding: sexFindingText(abnormal),
          noAbnormality: false,
          noAbnormalityText: silent && reassures(silent) ? notRun : silent,
        }
      : {}),
  };
}

/** What takes the place of a result whose version the viewer does not know: only the SR values of the study. */
export function buildUnknownVersionReport(
  family: Family,
  measured: unknown = null,
  patientSex: unknown = null
): EchoStructuredReport {
  const report = buildCurrentReport(family, {}, measured, patientSex);
  return { ...report, notAssessed: { text: UNKNOWN_VERSION, aiFlagged: [], complete: true } };
}

/**
 * The report that the drawer shows for a result of these versions. `cfg` words the reasons for which a study was not run
 * when the result has no report.
 */
export function buildCurrentReport(
  family: Family,
  result: Rec,
  measured: unknown = null,
  patientSex: unknown = null,
  cfg: EchoReportConfig = CONFIG
): EchoStructuredReport {
  const read = readResult(family, result, cfg);
  const patient = normalizeSex(patientSex);
  const report = withDrawerValues(family, read, measured, patient ?? read.report.sex);
  return withSexCutOffs(report, read, patient);
}
